import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { installHudStub } from "./hud-stub";
const OUT = path.resolve("/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/logs/T-39-shots");
fs.mkdirSync(OUT, { recursive: true });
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
async function seedLogs(page: import("@playwright/test").Page) {
  await page.evaluate(async (data) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pixel-poker-training", 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv"); };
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
async function clearLogs(page: import("@playwright/test").Page) {
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => {
      const request = indexedDB.open("pixel-poker-training", 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv"); };
      request.onsuccess = () => { const tx = request.result.transaction("kv", "readwrite"); tx.objectStore("kv").put({ logs: [], spots: {} }, "training-data"); tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); };
      request.onerror = () => resolve();
    });
    localStorage.removeItem("pixel-poker.daily-training");
  });
}
test("review5 home data, daily, practice, review shots", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?seed=37"); await seedLogs(page); await page.reload();
  await expect(page.getByTestId("leak-report")).toContainText("BTN 开池");
  await expect(page.locator(".inlay-wrap")).toHaveCount(1);
  await expect(page.locator(".menu-curve-bars i")).toHaveCount(7);
  await page.screenshot({ path: path.join(OUT, "review5-home-data-1440x900.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload(); await expect(page.getByTestId("leak-report")).toContainText("BTN 开池");
  await expect(page.locator(".inlay-wrap")).toHaveCount(1);
  await page.screenshot({ path: path.join(OUT, "review5-home-data-390x844.png") });

  await clearLogs(page); await page.reload(); await page.getByTestId("open-daily").click(); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, "review5-daily-390x844.png") });

  await page.goto("/"); await page.getByTestId("open-practice").click(); await expect(page.getByTestId("spot-trainer")).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 20; i++) {
    const action = page.locator("[data-testid^='spot-action-']").first();
    await action.click();
    await page.getByTestId("spot-next").click();
  }
  await expect(page.getByTestId("spot-summary")).toBeVisible();
  await page.screenshot({ path: path.join(OUT, "review5-practice-result-390x844.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: path.join(OUT, "review5-practice-result-1440x900.png") });

  await page.setViewportSize({ width: 1440, height: 900 });
  const records = JSON.parse(fs.readFileSync(path.resolve("e2e/fixtures/hand-records.json"), "utf8"));
  await page.addInitScript((data) => localStorage.setItem("pp.handRecords.v1", JSON.stringify(data)), records);
  await page.goto("/"); await page.getByTestId("open-review").click(); await expect(page.getByTestId("review-list")).toBeVisible();
  await page.screenshot({ path: path.join(OUT, "review5-review-data-1440x900.png") });
});

const TABLE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 884, height: 1000 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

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

async function waitForFlopDecision(page: Page): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => ({
      board: ((window as Window & { __PP_TABLE_DEBUG__?: { board?: unknown[] } }).__PP_TABLE_DEBUG__?.board?.length) ?? 0,
      waiting: document.querySelector('[data-testid="action-bar"]')?.getAttribute("data-waiting") === "true",
    }));
    if (state.board >= 3 && state.waiting) return;
    const call = page.getByTestId("btn-call");
    if (state.waiting && await call.isEnabled().catch(() => false)) {
      await call.click().catch(() => undefined);
    }
    await page.waitForTimeout(60);
  }
  throw new Error("等待翻牌决策超时");
}

test("review5 牌桌四视口：翻前、翻牌下注、摊牌截图", async ({ page }) => {
  await installHudStub(page);
  for (const viewport of TABLE_VIEWPORTS) {
    await page.setViewportSize(viewport);
    await startTable(page);
    await page.screenshot({ path: path.join(OUT, `review5-table-preflop-${viewport.width}x${viewport.height}.png`) });

    await waitForFlopDecision(page);
    await page.screenshot({ path: path.join(OUT, `review5-table-flop-${viewport.width}x${viewport.height}.png`) });

    await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
    await page.waitForFunction(() => {
      const debug = (window as Window & { __PP_TABLE_DEBUG__?: { board?: unknown[] } }).__PP_TABLE_DEBUG__;
      return (debug?.board?.length ?? 0) >= 5;
    }, undefined, { timeout: 60_000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, `review5-table-showdown-${viewport.width}x${viewport.height}.png`) });
  }
});
