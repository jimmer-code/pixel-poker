import { expect, test } from "@playwright/test";

type Box = { x: number; y: number; width: number; height: number };
type TableDebug = {
  canvas: Box;
  board: Box[];
  pot: Box;
  seats: { plate: Box; cards: Box | null }[];
};

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 884, height: 1000 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];

test("Pixi 牌桌回归：牌角有墨色、底池不压牌、座位不出画布", async ({ page }) => {
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
    await page.waitForFunction(() => {
      const panel = document.querySelector('[data-testid="result-panel"]');
      return panel !== null && Number(panel.getAttribute("data-showdown")) > 0;
    }, undefined, { timeout: 60_000 });
    const expectedBaseWidth = viewport.width === 390 ? 270 : viewport.width === 884 ? 425 : 480;
    await page.waitForFunction((width) => {
      const debug = (window as Window & { __PP_TABLE_DEBUG__?: TableDebug }).__PP_TABLE_DEBUG__;
      return debug?.canvas.width === width;
    }, expectedBaseWidth);

    const audit = await page.locator("canvas").evaluate(async (canvas) => {
      const debug = (window as Window & { __PP_TABLE_DEBUG__?: TableDebug }).__PP_TABLE_DEBUG__;
      if (!debug) throw new Error("missing table debug geometry");
      const url = (canvas as HTMLCanvasElement).toDataURL("image/png");
      const image = new Image();
      image.src = url;
      await image.decode();
      const copy = document.createElement("canvas");
      copy.width = image.width;
      copy.height = image.height;
      const context = copy.getContext("2d");
      if (!context) throw new Error("missing 2d context");
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, copy.width, copy.height).data;
      const sx = copy.width / debug.canvas.width;
      const sy = copy.height / debug.canvas.height;
      const contrastFor = (box: Box): number => {
        const x0 = Math.max(0, Math.floor(box.x * sx));
        const y0 = Math.max(0, Math.floor(box.y * sy));
        const x1 = Math.min(copy.width, Math.ceil((box.x + box.width * 0.46) * sx));
        const y1 = Math.min(copy.height, Math.ceil((box.y + box.height * 0.46) * sy));
        let dark = 0;
        let total = 0;
        for (let y = y0; y < y1; y += 2) {
          for (let x = x0; x < x1; x += 2) {
            const i = (y * copy.width + x) * 4;
            const luminance = 0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!;
            if (luminance < 175) dark++;
            total++;
          }
        }
        return total === 0 ? 0 : dark / total;
      };
      const intersects = (a: Box, b: Box): boolean =>
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      const cards = [...debug.board, ...debug.seats.flatMap((seat) => seat.cards ? [seat.cards] : [])];
      return {
        cardContrast: cards.map(contrastFor),
        potOverlapsBoard: debug.board.some((card) => intersects(debug.pot, card)),
        boxesInside: debug.seats.every(({ plate, cards: seatCards }) =>
          plate.x >= 0 && plate.y >= 0 && plate.x + plate.width <= debug.canvas.width && plate.y + plate.height <= debug.canvas.height &&
          (!seatCards || (seatCards.x >= 0 && seatCards.y >= 0 && seatCards.x + seatCards.width <= debug.canvas.width && seatCards.y + seatCards.height <= debug.canvas.height))),
      };
    });

    expect(audit.cardContrast.every((value) => value > 0.01), `${viewport.width}x${viewport.height} cards have readable corner ink`).toBe(true);
    expect(audit.potOverlapsBoard, `${viewport.width}x${viewport.height} pot overlaps board`).toBe(false);
    expect(audit.boxesInside, `${viewport.width}x${viewport.height} seat/card box clipped`).toBe(true);
  }
});
