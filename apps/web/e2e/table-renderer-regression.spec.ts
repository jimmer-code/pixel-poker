import { expect, test } from "@playwright/test";

declare global {
  interface Window {
    __PP_TABLE_DEBUG__?: { canvas: Box } & Record<string, unknown>;
  }
}

type Box = { x: number; y: number; width: number; height: number };
type TableDebug = {
  canvas: Box;
  board: Box[];
  pot: Box;
  seats: Array<{ plate: Box; cards: Box | null }>;
};

async function sampleCardCorners(page: import("@playwright/test").Page, boxes: Box[]): Promise<number[]> {
  return page.evaluate(async (cardBoxes) => {
    const canvas = document.querySelector(".poker-canvas canvas") as HTMLCanvasElement | null;
    if (!canvas) return [];
    const src = canvas.toDataURL("image/png");
    const image = new Image();
    image.src = src;
    await image.decode();
    const sample = document.createElement("canvas");
    sample.width = image.naturalWidth;
    sample.height = image.naturalHeight;
    const context = sample.getContext("2d");
    if (!context) return [];
    context.drawImage(image, 0, 0);
    const scaleX = image.naturalWidth / (window.__PP_TABLE_DEBUG__?.canvas.width ?? 1);
    const scaleY = image.naturalHeight / (window.__PP_TABLE_DEBUG__?.canvas.height ?? 1);
    return cardBoxes.map((box) => {
      const x = Math.max(0, Math.floor(box.x * scaleX));
      const y = Math.max(0, Math.floor(box.y * scaleY));
      const w = Math.max(1, Math.floor(Math.min(box.width * 0.44, 18) * scaleX));
      const h = Math.max(1, Math.floor(Math.min(box.height * 0.48, 24) * scaleY));
      const pixels = context.getImageData(x, y, Math.min(w, sample.width - x), Math.min(h, sample.height - y)).data;
      let dark = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const luminance = pixels[i]! * 0.2126 + pixels[i + 1]! * 0.7152 + pixels[i + 2]! * 0.0722;
        if (luminance < 180 && pixels[i + 3]! > 100) dark += 1;
      }
      return dark;
    });
  }, boxes);
}

function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

test("Pixi 牌桌几何回归：牌角有墨色、底池不压牌、座位和手牌不出界", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
  await page.waitForFunction(() => {
    const result = document.querySelector('[data-testid="result-panel"]');
    return result !== null && Number(result.getAttribute("data-showdown")) > 0 && Boolean(window.__PP_TABLE_DEBUG__);
  }, undefined, { timeout: 60_000 });

  const debug = await page.evaluate(() => window.__PP_TABLE_DEBUG__ as TableDebug);
  expect(debug.board.length).toBeGreaterThan(0);
  const cardBoxes = [
    ...debug.board,
    ...debug.seats.flatMap((seat) => seat.cards ? [seat.cards] : []),
  ];
  const cornerInk = await sampleCardCorners(page, cardBoxes);
  expect(cornerInk.length).toBe(cardBoxes.length);
  expect(cornerInk.every((count) => count >= 4)).toBe(true);

  expect(debug.board.some((card) => intersects(card, debug.pot))).toBe(false);
  for (const seat of debug.seats) {
    expect(seat.plate.x).toBeGreaterThanOrEqual(0);
    expect(seat.plate.y).toBeGreaterThanOrEqual(0);
    expect(seat.plate.x + seat.plate.width).toBeLessThanOrEqual(debug.canvas.width);
    expect(seat.plate.y + seat.plate.height).toBeLessThanOrEqual(debug.canvas.height);
    if (seat.cards) {
      expect(seat.cards.x).toBeGreaterThanOrEqual(0);
      expect(seat.cards.y).toBeGreaterThanOrEqual(0);
      expect(seat.cards.x + seat.cards.width).toBeLessThanOrEqual(debug.canvas.width);
      expect(seat.cards.y + seat.cards.height).toBeLessThanOrEqual(debug.canvas.height);
    }
  }
});
