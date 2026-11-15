import { expect, test, type Page } from "@playwright/test";
import { installHudStub } from "./hud-stub";

type Box = { x: number; y: number; width: number; height: number };
type Debug = {
  board: Box[];
  texts: (Box & { id: string; group: string })[];
  seats: { isHero: boolean; cards: Box | null }[];
  rendererResolution: number;
};

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 884, height: 1000 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

function separated(a: Box, b: Box, gap = 4): boolean {
  return a.x + a.width + gap <= b.x || b.x + b.width + gap <= a.x || a.y + a.height + gap <= b.y || b.y + b.height + gap <= a.y;
}

async function startTable(page: Page): Promise<void> {
  await page.goto("/?seed=3&speed=max");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  const prompt = page.getByTestId("coach-familiarity");
  if (await prompt.count()) await prompt.getByRole("button", { name: "知道一些" }).click();
}

async function waitForFlop(page: Page): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const board = await page.evaluate(() => ((window as Window & { __PP_TABLE_DEBUG__?: { board?: unknown[] } }).__PP_TABLE_DEBUG__?.board?.length) ?? 0);
    const waiting = await page.getByTestId("action-bar").getAttribute("data-waiting") === "true";
    if (board >= 3 && waiting) return;
    if (waiting && await page.getByTestId("btn-call").isEnabled().catch(() => false)) await page.getByTestId("btn-call").click().catch(() => undefined);
    await page.waitForTimeout(60);
  }
  throw new Error("等待翻牌决策超时");
}

async function audit(page: Page): Promise<{ heroBoardGap: number; heroPlateGap: number; resolution: number }> {
  return page.locator("canvas").evaluate((canvas) => {
    const debug = (window as Window & { __PP_TABLE_DEBUG__?: Debug }).__PP_TABLE_DEBUG__;
    if (!debug) throw new Error("missing table debug geometry");
    const separated = (a: Box, b: Box, gap = 4): boolean => a.x + a.width + gap <= b.x || b.x + b.width + gap <= a.x || a.y + a.height + gap <= b.y || b.y + b.height + gap <= a.y;
    const cards = [...debug.board, ...debug.seats.flatMap((seat) => seat.cards ? [seat.cards] : [])];
    const texts = debug.texts;
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) if (!separated(cards[i]!, cards[j]!)) throw new Error(`card collision ${i}/${j}`);
      for (const text of texts) if (!separated(cards[i]!, text)) throw new Error(`card/text collision ${i}/${text.id}`);
    }
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i]!;
        const b = texts[j]!;
        if (a.group === b.group && a.group.startsWith("plate-")) continue;
        if (!separated(a, b)) throw new Error(`text collision ${a.id}/${b.id}`);
      }
    }
    const hero = debug.seats.find((seat) => seat.isHero)?.cards;
    const plate = debug.texts.find((text) => text.id === "plate-0");
    const boardBottom = debug.board.length ? Math.max(...debug.board.map((box) => box.y + box.height)) : 0;
    const boardGap = hero ? hero.y - boardBottom : 0;
    const plateGap = hero && plate ? plate.y - (hero.y + hero.height) : 0;
    return { heroBoardGap: boardGap, heroPlateGap: plateGap, resolution: debug.rendererResolution };
  });
}

test("review6 牌桌文字与牌面通用间距回归", async ({ page }) => {
  await installHudStub(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await startTable(page);
    const pre = await audit(page);
    await waitForFlop(page);
    const flop = await audit(page);
    await page.goto("/?autoplay=5&speed=max&seed=5&hold=showdown");
    await page.waitForFunction(() => {
      const debug = (window as Window & { __PP_TABLE_DEBUG__?: { board?: unknown[] } }).__PP_TABLE_DEBUG__;
      return (debug?.board?.length ?? 0) >= 5;
    }, undefined, { timeout: 60_000 });
    const showdown = await audit(page);
    for (const [label, value] of [["preflop", pre], ["flop", flop], ["showdown", showdown]] as const) {
      expect(value.resolution, `${viewport.width} ${label} renderer resolution`).toBeGreaterThanOrEqual(1);
      expect(value.heroBoardGap, `${viewport.width} ${label} hero/board gap`).toBeGreaterThanOrEqual(6);
      expect(value.heroPlateGap, `${viewport.width} ${label} hero/plate gap`).toBeGreaterThanOrEqual(6);
    }
  }
});

test("review6 884×1000 deviceScaleFactor=2 保持锐利", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 884, height: 1000 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await installHudStub(page);
  await page.goto("/?seed=3&speed=max");
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  const metrics = await page.locator("canvas").evaluate((canvas) => {
    const debug = (window as Window & { __PP_TABLE_DEBUG__?: Debug }).__PP_TABLE_DEBUG__;
    const rect = canvas.getBoundingClientRect();
    return { canvasWidth: (canvas as HTMLCanvasElement).width, canvasHeight: (canvas as HTMLCanvasElement).height, clientWidth: rect.width, clientHeight: rect.height, devicePixelRatio: window.devicePixelRatio, rendererResolution: debug?.rendererResolution ?? 0 };
  });
  console.log("review6 884 dSF2 canvas", metrics);
  expect(metrics.rendererResolution).toBe(2);
  expect(Math.abs(metrics.canvasWidth / metrics.devicePixelRatio - metrics.clientWidth)).toBeLessThan(1);
  expect(Math.abs(metrics.canvasHeight / metrics.devicePixelRatio - metrics.clientHeight)).toBeLessThan(1);
  await page.screenshot({ path: "/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/logs/T-39-shots/review6-geometry-884x1000-dsf2.png" });
  await context.close();
});
