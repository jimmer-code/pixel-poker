import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const OUT = path.resolve("/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/logs/T-39-shots");
fs.mkdirSync(OUT, { recursive: true });

const KINDS = ["preflop", "outs", "equity", "pot-odds", "mdf-bluff", "texture", "blockers"] as const;
type Kind = (typeof KINDS)[number];

async function seedLearnState(page: Page): Promise<void> {
  const now = Date.now();
  await page.evaluate(async ({ now }) => {
    const progress = {
      schema: 1,
      mastery: { events: [{ seq: 1, at: now - 86_400_000, s: 0.82, w: 1, kind: "drill", conceptIds: ["preflop.rfi.BTN", "odds.pot-odds"] }], nextSeq: 2 },
      assist: { auto: {}, manual: {} },
      wrongbook: {
        items: [{ id: "w1", key: "drill:d:pot-odds:easy:12345", kind: "drill", ref: "d:pot-odds:easy:12345", conceptIds: ["odds", "odds.pot-odds"], addedAt: now - 86_400_000, reps: 0, ef: 2.5, intervalDays: 0, dueAt: now - 60_000, lastReviewAt: null, lastQuality: null }],
        nextSeq: 2,
      },
      chapters: {},
      graduation: { hands: 8, decisions: 22, evLossSumPotPct: 10.2, blunders: 1 },
    };
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("pixel-poker-learn", 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains("kv")) request.result.createObjectStore("kv"); };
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

async function openLearn(page: Page): Promise<void> {
  await page.goto("/?seed=20240607");
  await seedLearnState(page);
  await page.reload();
  await page.getByTestId("open-learn").click();
  await expect(page.getByTestId("arena-list")).toBeVisible({ timeout: 30_000 });
}

async function fillAnswer(page: Page, kind: Kind, answer: string, correct: boolean): Promise<void> {
  if (kind === "preflop" || kind === "blockers") {
    const accepted = answer.split(",").map(Number);
    const count = await page.locator('[data-testid^="option-"]').count();
    let index = accepted[0] ?? 0;
    if (!correct) {
      index = 0;
      while (accepted.includes(index)) index += 1;
      if (index >= count) index = (accepted[0]! + 1) % count;
    }
    await page.getByTestId(`option-${index}`).click();
    return;
  }
  if (kind === "texture") {
    const right = Number(answer.split(",")[0]);
    const pick = correct ? right : right === 0 ? 2 : 0;
    await page.getByTestId(`texture-range-${pick === 0 || pick === 1 ? "BTN" : "BB"}`).click();
    await page.getByTestId(`texture-nut-${pick === 0 || pick === 3 ? "BTN" : "BB"}`).click();
    return;
  }
  if (kind === "outs" && correct) {
    const outCards = (await page.getByTestId("drill-runner").getAttribute("data-out-cards"))?.split(",").filter(Boolean) ?? [];
    if (outCards[0]) await page.getByTestId(`outs-card-${outCards[0]}`).click();
  }
  await page.getByTestId("answer-input").fill(correct ? answer : String(Number(answer) + 10));
}

async function answerCurrent(page: Page, correct: boolean): Promise<void> {
  const runner = page.getByTestId("drill-runner");
  const kind = (await runner.getAttribute("data-kind")) as Kind;
  const answer = await runner.getAttribute("data-answer");
  if (!answer) throw new Error("missing data-answer");
  await fillAnswer(page, kind, answer, correct);
  await page.getByTestId("answer-submit").click();
  await expect(page.getByTestId("grade-result")).toBeVisible();
}

async function exitGroup(page: Page): Promise<void> {
  await page.getByTestId("exit-group").click();
  await expect(page.getByTestId("drill-config")).toBeVisible();
  await page.locator(".learn-back").click();
  await expect(page.getByTestId("arena-list")).toBeVisible();
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }] as const) {
  test(`review7 学习屏逐题与页签截图 ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openLearn(page);
    const suffix = `${viewport.width}x${viewport.height}`;
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(OUT, `review7-learn-arena-${suffix}.png`) });

    for (const kind of KINDS) {
      await page.getByTestId(`kind-${kind}`).click();
      await page.getByTestId("start-group").click();
      await page.getByTestId("drill-runner").waitFor();
      await answerCurrent(page, true);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: path.join(OUT, `review7-learn-${kind}-${suffix}.png`) });
      await page.getByTestId("next-drill").click();
      await answerCurrent(page, false);
      await exitGroup(page);
    }

    await page.getByTestId("tab-wrongbook").click();
    await expect(page.locator('[data-testid^="wrong-item-"]').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(OUT, `review7-learn-wrongbook-${suffix}.png`) });
    await page.getByTestId("review-start").click();
    await expect(page.getByTestId("review-session")).toBeVisible();
    await answerCurrent(page, true);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(OUT, `review7-learn-review-${suffix}.png`) });
    await page.getByTestId("review-exit").click();

    await page.getByTestId("tab-handbook").click();
    await page.getByTestId("handbook-vol-1").click();
    await expect(page.getByTestId("handbook-reader")).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(OUT, `review7-learn-handbook-${suffix}.png`) });

    await page.getByTestId("tab-ability").click();
    await expect(page.getByTestId("ability-radar")).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(OUT, `review7-learn-ability-${suffix}.png`) });
  });
}

test("review7 快练结果手机截图", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?seed=37");
  await page.getByTestId("open-practice").click();
  await expect(page.getByTestId("spot-trainer")).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i < 20; i++) {
    await page.locator("[data-testid=spot-actions] .ap-row button").first().click();
    await page.getByTestId("spot-next").click();
  }
  await expect(page.getByTestId("spot-summary")).toBeVisible();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(OUT, "review7-practice-result-390x844.png") });
});
