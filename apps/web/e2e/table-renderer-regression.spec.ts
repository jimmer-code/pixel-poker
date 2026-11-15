// DOM 牌桌回归（PLAN 10.1）：摊牌那一帧在四种视口下，底池不压公共牌、牌不互相重叠、
// 你的手牌不压公共牌、座位不出牌桌区域、页面没有横向溢出。
import { expect, test, type Page } from "@playwright/test";
import { installHudStub } from "./hud-stub";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 884, height: 1000 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
];

async function waitForShowdownBoard(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const board = document.querySelector("[data-testid=board]");
    return (board?.getAttribute("data-cards") ?? "").split(",").filter(Boolean).length >= 5;
  }, undefined, { timeout: 60_000 });
  await page.waitForTimeout(400);
}

test("DOM 牌桌回归：底池不压牌、牌不重叠、座位不出桌", async ({ page }) => {
  await installHudStub(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
    await waitForShowdownBoard(page);

    const audit = await page.evaluate(() => {
      type Box = { x: number; y: number; width: number; height: number };
      const box = (el: Element): Box => {
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      };
      const hit = (a: Box, b: Box): boolean => a.x < b.x + b.width - 1 && a.x + a.width > b.x + 1 && a.y < b.y + b.height - 1 && a.y + a.height > b.y + 1;
      const stage = document.querySelector("[data-testid=poker-table]")!;
      const stageBox = box(stage);
      const board = [...document.querySelectorAll("[data-testid=board] .pt-card:not(.is-slot)")].map(box);
      const pot = document.querySelector("[data-testid=pot]");
      const heroCards = [...document.querySelectorAll("[data-testid=hero-seat] .pt-hole .pt-card")].map(box);
      const seatCards = [...document.querySelectorAll(".pt-seat:not([data-testid=hero-seat]) .pt-hole .pt-card")].map(box);
      const plates = [...document.querySelectorAll(".pt-seat .pt-plate")].map(box);
      const boardPairs = board.some((a, i) => board.slice(i + 1).some((b) => hit(a, b)));
      return {
        boardCount: board.length,
        potOverlapsBoard: pot ? board.some((c) => hit(box(pot), c)) : false,
        boardOverlaps: boardPairs,
        heroOverlapsBoard: heroCards.some((h) => board.some((c) => hit(h, c))),
        heroOverlapsOthers: heroCards.some((h) => seatCards.some((c) => hit(h, c))),
        platesInside: plates.every((p) => p.x >= stageBox.x - 1 && p.y >= stageBox.y - 1 && p.x + p.width <= stageBox.x + stageBox.width + 1 && p.y + p.height <= stageBox.y + stageBox.height + 1),
        noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth,
      };
    });

    const tag = `${viewport.width}x${viewport.height}`;
    expect(audit.boardCount, `${tag} board shows 5 cards`).toBe(5);
    expect(audit.potOverlapsBoard, `${tag} pot overlaps board`).toBe(false);
    expect(audit.boardOverlaps, `${tag} board cards overlap`).toBe(false);
    expect(audit.heroOverlapsBoard, `${tag} hero cards overlap board`).toBe(false);
    expect(audit.heroOverlapsOthers, `${tag} hero cards overlap another seat`).toBe(false);
    expect(audit.platesInside, `${tag} seat plate outside the table stage`).toBe(true);
    expect(audit.noHorizontalScroll, `${tag} horizontal overflow`).toBe(true);
  }
});
