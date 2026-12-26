// 2026-12-26 试玩 P0-1：英文站（?lang=en）里教练、复盘、训练营不能再出现中文。
// 断言的是这三块区域的可见文字；复盘 fixture 里存的旧昵称（「新手·A」「你」）是用户数据，只查教练栏和决策列表。
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

const CJK = /[\u3400-\u9fff]/;

async function expectNoCjk(region: Locator, what: string): Promise<void> {
  await expect(region.first()).toBeVisible();
  const text = (await region.allInnerTexts()).join("\n");
  const hits = text.split("\n").filter((line) => CJK.test(line));
  expect(hits, `${what} 里有中文`).toEqual([]);
}

async function freshEn(page: Page, query = ""): Promise<void> {
  await page.goto(`/?lang=en${query}`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/?lang=en${query}`);
}

test("英文：牌桌教练栏（行动前 + 行动后点评）没有中文", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshEn(page, "&seed=3&speed=max");
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  const prompt = page.getByTestId("coach-familiarity");
  if (await prompt.isVisible().catch(() => false)) await prompt.getByRole("button").first().click();

  const hud = page.getByTestId("hud");
  await expect(hud.getByTestId("hud-headline")).toBeVisible({ timeout: 30_000 });
  await expectNoCjk(hud, "行动前教练栏");
  await expectNoCjk(page.getByTestId("action-bar"), "按钮区");

  await page.getByTestId("btn-call").click();
  await expect(hud.getByTestId("review-card")).toBeVisible({ timeout: 30_000 });
  await expectNoCjk(hud, "行动后点评");
});

test("英文：复盘页教练栏和决策列表没有中文", async ({ page }) => {
  const records = JSON.parse(readFileSync(path.resolve("e2e/fixtures/hand-records.json"), "utf8")) as unknown[];
  await page.addInitScript((data) => {
    localStorage.setItem("pp.handRecords.v1", JSON.stringify(data));
    localStorage.setItem("pp.viz.guide.heatmap.v1", "1");
  }, records);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?lang=en");
  await page.getByTestId("open-review").click();
  await page.getByTestId("review-row-1").click();
  await expect(page.getByTestId("review-screen")).toHaveAttribute("data-view", "hand");
  await page.getByTestId("review-decision-1").click();
  await expectNoCjk(page.locator("[data-testid^=review-decision-]"), "决策列表");
  await expectNoCjk(page.getByTestId("review-coach"), "复盘教练栏");
});

const KINDS = ["preflop", "outs", "equity", "pot-odds", "mdf-bluff", "texture", "blockers"] as const;

test("英文：训练营七种题型的题面和讲解没有中文", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const kind of KINDS) {
    await page.goto("/?lang=en&seed=20240607");
    await page.getByTestId("open-learn").click();
    await page.getByTestId("learn-screen").waitFor();
    await expectNoCjk(page.getByTestId("learn-screen"), "训练营首页");
    await page.getByTestId(`kind-${kind}`).click();
    await page.getByTestId("drill-config").waitFor();
    await page.getByTestId("start-group").click();
    const runner = page.getByTestId("drill-runner");
    await runner.waitFor();
    await expectNoCjk(runner, `${kind} 题面`);

    const answer = (await runner.getAttribute("data-answer")) ?? "0";
    if (kind === "preflop" || kind === "blockers") {
      await page.getByTestId(`option-${answer.split(",")[0]}`).click();
    } else if (kind === "texture") {
      await page.getByTestId("texture-range-BTN").click();
      await page.getByTestId("texture-nut-BTN").click();
    } else {
      await page.getByTestId("answer-input").fill(answer);
    }
    await page.getByTestId("answer-submit").click();
    await expect(page.getByTestId("grade-result")).toBeVisible();
    await expectNoCjk(runner, `${kind} 讲解`);
  }
});
