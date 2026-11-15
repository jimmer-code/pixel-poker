import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { installHudStub } from "./hud-stub";

const OUT = path.resolve("/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/logs/T-39-shots");
fs.mkdirSync(OUT, { recursive: true });

const TABLE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 884, height: 1000 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

const logs = Array.from({ length: 14 }, (_, i) => ({
  at: Date.now() - i * 86_400_000,
  kind: "table",
  spotId: `seed-${i}`,
  street: "preflop",
  conceptIds: ["preflop.rfi", "preflop.rfi.BTN"],
  source: "L1",
  grade: i % 3 === 0 ? "blunder" : "mistake",
  evLossPotPct: null,
  evLossBb: i % 3 === 0 ? 1.5 : 0.7,
}));

async function seedHomeLogs(page: Page): Promise<void> {
  await page.evaluate(async (data) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pixel-poker-training", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction("kv", "readwrite");
        tx.objectStore("kv").put({ logs: data, spots: {} }, "training-data");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, logs);
}

async function seedLearnState(page: Page): Promise<void> {
  const now = Date.now();
  await page.evaluate(async ({ now }) => {
    const progress = {
      schema: 1,
      mastery: {
        events: [
          { seq: 1, at: now - 86_400_000, s: 0.82, w: 1, kind: "drill", conceptIds: ["preflop.rfi.BTN", "odds.pot-odds"] },
          { seq: 2, at: now - 2 * 86_400_000, s: 0.68, w: 1, kind: "hand", conceptIds: ["texture", "range.advantage"] },
        ],
        nextSeq: 3,
      },
      assist: { auto: {}, manual: {} },
      wrongbook: {
        items: [{
          id: "w1",
          key: "drill:d:pot-odds:easy:12345",
          kind: "drill",
          ref: "d:pot-odds:easy:12345",
          conceptIds: ["odds", "odds.pot-odds"],
          addedAt: now - 2 * 86_400_000,
          reps: 1,
          ef: 2.36,
          intervalDays: 1,
          dueAt: now - 60_000,
          lastReviewAt: now - 86_400_000,
          lastQuality: 2,
        }],
        nextSeq: 2,
      },
      chapters: {},
      graduation: { hands: 12, decisions: 31, evLossSumPotPct: 18.2, blunders: 2 },
    };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pixel-poker-learn", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction("kv", "readwrite");
        const store = tx.objectStore("kv");
        store.put(progress, "progress");
        store.put({ mode: "simple", handbook: {} }, "meta");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      };
    });
  }, { now });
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
    const board = await page.evaluate(() => (document.querySelector("[data-testid=board]")?.getAttribute("data-cards") ?? "").split(",").filter(Boolean).length);
    const waiting = await page.getByTestId("action-bar").getAttribute("data-waiting") === "true";
    if (board >= 3 && waiting) return;
    if (waiting && await page.getByTestId("btn-call").isEnabled().catch(() => false)) await page.getByTestId("btn-call").click().catch(() => undefined);
    await page.waitForTimeout(60);
  }
  throw new Error("等待翻牌决策超时");
}

async function waitForShowdown(page: Page): Promise<void> {
  await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
  await page.waitForFunction(() => {
    return (document.querySelector("[data-testid=board]")?.getAttribute("data-cards") ?? "").split(",").filter(Boolean).length >= 5;
  }, undefined, { timeout: 60_000 });
  await page.waitForTimeout(400);
}

test("review6 牌桌翻前翻牌摊牌四视口与 dSF2", async ({ browser, page }) => {
  await installHudStub(page);
  for (const viewport of TABLE_VIEWPORTS) {
    await page.setViewportSize(viewport);
    await startTable(page);
    await page.screenshot({ path: path.join(OUT, `review6-table-preflop-${viewport.width}x${viewport.height}.png`) });
    await waitForFlop(page);
    await page.screenshot({ path: path.join(OUT, `review6-table-flop-${viewport.width}x${viewport.height}.png`) });
    await waitForShowdown(page);
    await page.screenshot({ path: path.join(OUT, `review6-table-showdown-${viewport.width}x${viewport.height}.png`) });
  }

  const context = await browser.newContext({ viewport: { width: 884, height: 1000 }, deviceScaleFactor: 2 });
  const sharpPage = await context.newPage();
  await installHudStub(sharpPage);
  await waitForShowdown(sharpPage);
  await sharpPage.screenshot({ path: path.join(OUT, "review6-table-showdown-884x1000-dsf2.png") });
  await context.close();
});

test("review6 首页快练与学习页有数据截图", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?seed=37");
  await seedHomeLogs(page);
  await page.reload();
  await expect(page.getByTestId("leak-report")).toContainText("BTN 开池");
  await page.screenshot({ path: path.join(OUT, "review6-home-data-1440x900.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId("leak-report")).toContainText("BTN 开池");
  await page.screenshot({ path: path.join(OUT, "review6-home-data-390x844.png") });

  await page.getByTestId("open-practice").click();
  await expect(page.getByTestId("spot-trainer")).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 20; i++) {
    await page.locator("[data-testid=spot-actions] .ap-row button").first().click();
    await page.getByTestId("spot-next").click();
  }
  await expect(page.getByTestId("spot-summary")).toBeVisible();
  await page.screenshot({ path: path.join(OUT, "review6-practice-result-390x844.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: path.join(OUT, "review6-practice-result-1440x900.png") });

  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }] as const) {
    await page.setViewportSize(viewport);
    await page.goto("/?seed=20240607");
    await seedLearnState(page);
    await page.reload();
    await page.getByTestId("open-learn").click();
    await expect(page.getByTestId("arena-list")).toBeVisible({ timeout: 30_000 });
    const suffix = `${viewport.width}x${viewport.height}`;
    await page.screenshot({ path: path.join(OUT, `review6-learn-arena-${suffix}.png`) });
    await page.getByTestId("tab-wrongbook").click();
    await expect(page.getByTestId("wrong-item-w1")).toBeVisible();
    await page.screenshot({ path: path.join(OUT, `review6-learn-wrongbook-${suffix}.png`) });
    await page.getByTestId("tab-handbook").click();
    await page.getByTestId("handbook-vol-1").click();
    await expect(page.getByTestId("handbook-reader")).toBeVisible();
    await page.screenshot({ path: path.join(OUT, `review6-learn-handbook-${suffix}.png`) });
    await page.getByTestId("tab-ability").click();
    await expect(page.getByTestId("ability-radar")).toBeVisible();
    await page.screenshot({ path: path.join(OUT, `review6-learn-ability-${suffix}.png`) });
  }
});

test("review6 关于页 1440", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByTestId("open-about").click();
  await expect(page.getByTestId("about-screen")).toBeVisible();
  await page.screenshot({ path: path.join(OUT, "review6-about-1440x900.png") });
});
