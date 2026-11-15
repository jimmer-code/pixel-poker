import { expect, test } from "@playwright/test";
import { installHudStub } from "./hud-stub";

type Box = { x: number; y: number; width: number; height: number };
type TableDebug = {
  canvas: Box;
  board: Box[];
  pot: Box;
  seats: { seat: number; isHero: boolean; plate: Box; cards: Box | null; button: Box | null; bet: Box | null }[];
};

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 884, height: 1000 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];

test("Pixi 牌桌回归：牌角有墨色、底池不压牌、座位不出画布", async ({ page }) => {
  await installHudStub(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
    await page.waitForFunction(() => {
      const debug = (window as Window & { __PP_TABLE_DEBUG__?: { board?: unknown[] } }).__PP_TABLE_DEBUG__;
      return (debug?.board?.length ?? 0) >= 5;
    }, undefined, { timeout: 60_000 });
    await page.waitForTimeout(400);
    const expectedBaseWidth = viewport.width === 390 ? 270 : viewport.width === 884 ? 425 : 480;
    await page.waitForFunction((width) => {
      const debug = (window as Window & { __PP_TABLE_DEBUG__?: TableDebug }).__PP_TABLE_DEBUG__;
      return debug?.canvas.width === width;
    }, expectedBaseWidth);

    const audit = await page.locator("canvas").evaluate(async (canvas) => {
      const debug = (window as Window & { __PP_TABLE_DEBUG__?: TableDebug }).__PP_TABLE_DEBUG__;
      if (!debug) throw new Error("missing table debug geometry");
      const canvasRect = canvas.getBoundingClientRect();
      const canvasStyle = getComputedStyle(canvas);
      const dpr = window.devicePixelRatio || 1;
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
      const seatCards = debug.seats.flatMap((seat) => seat.cards ? [{ seat: seat.seat, isHero: seat.isHero, box: seat.cards }] : []);
      const cards = [...debug.board, ...seatCards.map(({ box }) => box)];
      const overlapPairs = cards.flatMap((card, index) => cards.slice(index + 1).map((other, offset) => intersects(card, other) ? [index, index + offset + 1] : null).filter((pair): pair is number[] => pair !== null));
      const heroCards = seatCards.find(({ isHero }) => isHero)?.box ?? null;
      const otherSeatCards = seatCards.filter(({ isHero }) => !isHero).map(({ box }) => box);
      const cardChromeCollisions = seatCards.flatMap(({ box }) => debug.seats.flatMap((seat) => [
        intersects(box, seat.plate),
        seat.button ? intersects(box, seat.button) : false,
        seat.bet ? intersects(box, seat.bet) : false,
      ]));
      return {
        cardContrast: cards.map(contrastFor),
        potOverlapsBoard: debug.board.some((card) => intersects(debug.pot, card)),
        cardPairOverlaps: overlapPairs.length > 0,
        overlapPairs,
        heroCardsOverlapBoard: heroCards ? debug.board.some((card) => intersects(heroCards, card)) : false,
        heroCardsOverlapOtherSeatCards: heroCards ? otherSeatCards.some((card) => intersects(heroCards, card)) : false,
        cardsOverlapSeatChrome: cardChromeCollisions.some(Boolean),
        canvasIsUndistorted:
          Math.abs(canvasRect.width - Number.parseFloat(canvasStyle.width)) < 1 &&
          Math.abs(canvasRect.height - Number.parseFloat(canvasStyle.height)) < 1 &&
          Math.abs((canvas as HTMLCanvasElement).width / dpr - canvasRect.width) < 1 &&
          Math.abs((canvas as HTMLCanvasElement).height / dpr - canvasRect.height) < 1,
        boxesInside: debug.seats.every(({ plate, cards: seatCards }) =>
          plate.x >= 0 && plate.y >= 0 && plate.x + plate.width <= debug.canvas.width && plate.y + plate.height <= debug.canvas.height &&
          (!seatCards || (seatCards.x >= 0 && seatCards.y >= 0 && seatCards.x + seatCards.width <= debug.canvas.width && seatCards.y + seatCards.height <= debug.canvas.height))),
      };
    });

    expect(audit.cardContrast.every((value) => value > 0.01), `${viewport.width}x${viewport.height} cards have readable corner ink`).toBe(true);
    expect(audit.potOverlapsBoard, `${viewport.width}x${viewport.height} pot overlaps board`).toBe(false);
    expect(audit.cardPairOverlaps, `${viewport.width}x${viewport.height} cards overlap each other: ${JSON.stringify(audit.overlapPairs)}`).toBe(false);
    expect(audit.heroCardsOverlapBoard, `${viewport.width}x${viewport.height} hero cards overlap the board`).toBe(false);
    expect(audit.heroCardsOverlapOtherSeatCards, `${viewport.width}x${viewport.height} hero cards overlap another seat's cards`).toBe(false);
    expect(audit.cardsOverlapSeatChrome, `${viewport.width}x${viewport.height} cards overlap nameplate/bet/button`).toBe(false);
    expect(audit.canvasIsUndistorted, `${viewport.width}x${viewport.height} canvas CSS/backing dimensions are stretched`).toBe(true);
    expect(audit.boxesInside, `${viewport.width}x${viewport.height} seat/card box clipped`).toBe(true);

    await page.goto("/?seed=3&speed=max");
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.getByTestId("start-game").click();
    await page.getByTestId("roster-start").click();
    await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
    const bars = await page.locator(".inlay-wrap").evaluateAll((nodes) => nodes.map((node) => {
      const wrap = node.getBoundingClientRect();
      const track = node.querySelector(".inlay-track")?.getBoundingClientRect();
      return track ? track.width / Math.max(1, wrap.width) : 0;
    }));
    if (bars.length > 0) expect(bars.every((ratio) => ratio >= 0.9), `${viewport.width}x${viewport.height} inlay should fill its container`).toBe(true);
  }
});
