// T-16 学习模式端到端测试：七种题型各答对 / 答错一次、错题本复习、
// 手册阅读器（check 注释隐藏、目录跳转、阅读位置）、能力雷达、刷新持久化。
// 只在 VITE_E2E=1 的开发服务器上认 ?seed=，用 data-answer 等测试钩子作答。
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { previewBaseUrl } from "./preview-url";

const SHOTS = path.resolve("e2e/screenshots/learn");
fs.mkdirSync(SHOTS, { recursive: true });

const SEED = 20240607;
const KINDS = [
  "preflop",
  "outs",
  "equity",
  "pot-odds",
  "mdf-bluff",
  "texture",
  "blockers",
] as const;
type Kind = (typeof KINDS)[number];

const VIEWPORTS = [
  { name: "pc-1280x800", width: 1280, height: 800, mobile: false },
  { name: "mobile-375x812", width: 375, height: 812, mobile: true },
] as const;

/** 页面错误收集：测试结束时必须为空。 */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`);
  });
  return errors;
}

async function openLearn(page: Page): Promise<void> {
  await page.goto(`/?seed=${SEED}`);
  await page.getByTestId("open-learn").click();
  await page.getByTestId("learn-screen").waitFor();
  await expect(page.getByTestId("learn-screen")).toHaveAttribute("data-seed-applied", "true");
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await expect(page.getByTestId("arena-list")).toBeVisible();
}

/** 按题型填入正确答案并提交。返回题型。 */
async function answerCorrect(page: Page): Promise<Kind> {
  const runner = page.getByTestId("drill-runner");
  const kind = (await runner.getAttribute("data-kind")) as Kind;
  const answer = await runner.getAttribute("data-answer");
  if (answer === null) throw new Error("missing data-answer");
  await fillAnswer(page, kind, answer, true);
  await page.getByTestId("answer-submit").click();
  await expect(page.getByTestId("grade-result")).toBeVisible();
  await expect(page.getByTestId("grade-result")).toHaveAttribute("data-correct", "true");
  return kind;
}

/** 按题型故意答错并提交。 */
async function answerWrong(page: Page): Promise<Kind> {
  const runner = page.getByTestId("drill-runner");
  const kind = (await runner.getAttribute("data-kind")) as Kind;
  const answer = await runner.getAttribute("data-answer");
  if (answer === null) throw new Error("missing data-answer");
  await fillAnswer(page, kind, answer, false);
  await page.getByTestId("answer-submit").click();
  await expect(page.getByTestId("grade-result")).toBeVisible();
  await expect(page.getByTestId("grade-result")).toHaveAttribute("data-correct", "false");
  return kind;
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
    const range = pick === 0 || pick === 1 ? "BTN" : "BB";
    const nut = pick === 0 || pick === 3 ? "BTN" : "BB";
    await page.getByTestId(`texture-range-${range}`).click();
    await page.getByTestId(`texture-nut-${nut}`).click();
    return;
  }
  if (kind === "outs") {
    if (correct) {
      const outCards = (await page.getByTestId("drill-runner").getAttribute("data-out-cards"))
        ?.split(",")
        .filter(Boolean) ?? [];
      if (outCards[0]) await page.getByTestId(`outs-card-${outCards[0]}`).click();
      await page.getByTestId("answer-input").fill(answer);
    } else {
      await page.getByTestId("answer-input").fill(String(Number(answer) + 1));
    }
    return;
  }
  await page.getByTestId("answer-input").fill(
    correct ? answer : String(Number(answer) + 10),
  );
}

async function exitGroup(page: Page): Promise<void> {
  await page.getByTestId("exit-group").click();
  await expect(page.getByTestId("drill-config")).toBeVisible();
  await page.locator(".learn-back").click();
  await expect(page.getByTestId("arena-list")).toBeVisible();
}

for (const vp of VIEWPORTS) {
  test(`${vp.name}：七种题型作答 / 错题本 / 手册 / 能力雷达`, async ({ browser }) => {
    test.setTimeout(300_000);
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      ...(vp.mobile ? { isMobile: true, hasTouch: true } : {}),
    });
    const page = await context.newPage();
    // 错题本是 Pro 功能：用例模拟一张有效的 Pro 授权（只写本地存储，不联网）。
    await page.addInitScript(() => {
      localStorage.setItem("pixel-poker.license", JSON.stringify({ key: "e2e", active: true, tier: "pro", planCode: "lifetime", expiresAt: null, emailMasked: null, checkedAt: Date.now() }));
    });
    const errors = watchErrors(page);
    await openLearn(page);
    await expect(page.getByTestId("learn-screen")).toHaveAttribute("data-layout", vp.mobile ? "mobile" : "pc");
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-kinds.png`) });

    // 简明 / 专业开关
    await page.getByTestId("mode-pro").click();
    await expect(page.getByTestId("learn-screen")).toHaveAttribute("data-mode", "pro");
    await page.getByTestId("mode-simple").click();
    await expect(page.getByTestId("learn-screen")).toHaveAttribute("data-mode", "simple");

    // ── 七种题型：每题作答后截图；再答错一题让错题本有内容 ──
    for (const kind of KINDS) {
      await openLearn(page);
      await page.getByTestId(`kind-${kind}`).click();
      await page.getByTestId("drill-config").waitFor();
      await page.getByTestId("start-group").click();
      await page.getByTestId("drill-runner").waitFor();

      await answerCorrect(page);
      await expect(page.getByTestId("grade-explanation")).not.toBeEmpty();
      if (vp.mobile) await page.getByTestId("grade-result").scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS, `${vp.name}-${kind}.png`) });

      // 数字可点开看算式；简明模式用自然频数
      if (kind === "pot-odds") {
        await expect(page.getByTestId("grade-explanation")).toContainText("10 次里约");
        await page.getByTestId("num-po-need").click();
        await expect(page.getByTestId("how-modal")).toBeVisible();
        await page.getByTestId("how-close").click();
      }

      await page.getByTestId("next-drill").click();
      await expect(page.getByTestId("drill-runner")).toHaveAttribute("data-index", "1");
      await answerWrong(page);
      await expect(page.getByTestId("grade-explanation")).not.toBeEmpty();
      await exitGroup(page);
      await page.waitForTimeout(120);
    }

    // ── 错题本 ──
    await openLearn(page);
    await expect(page.getByTestId("wrong-badge")).toHaveText("7");
    await page.getByTestId("tab-wrongbook").click();
    await expect(page.getByTestId("wrong-due")).toHaveText("7");
    await expect(page.locator('[data-testid^="wrong-item-"]')).toHaveCount(7);
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-wrongbook.png`) });

    await page.getByTestId("review-start").click();
    await expect(page.getByTestId("review-session")).toBeVisible();
    await answerCorrect(page);
    await expect(page.getByTestId("review-schedule")).toContainText("下次复习");
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-review.png`) });
    await page.getByTestId("review-exit").click();
    await expect(page.getByTestId("wrong-due")).toHaveText("6");
    await page.waitForTimeout(220);

    // ── 手册阅读器 ──
    await page.getByTestId("tab-handbook").click();
    await page.getByTestId("handbook-vol-1").click();
    await page.getByTestId("handbook-reader").waitFor();
    await expect(page.locator(".hb-article")).toContainText("底池赔率");
    await expect(page.locator(".hb-article")).not.toContainText("check:");
    await expect(page.locator(".hb-article")).not.toContainText("<!--");
    await page.getByTestId("handbook-toc-sec-3").click();
    await expect(page.getByTestId("handbook-scroll")).toHaveAttribute("data-current-section", "sec-3");
    const headingTop = await page.locator("#sec-3").evaluate((el) => el.getBoundingClientRect().top);
    expect(headingTop).toBeGreaterThanOrEqual(0);
    expect(headingTop).toBeLessThan(300);
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-handbook.png`) });

    // ── 能力雷达 ──
    await page.getByTestId("tab-ability").click();
    await expect(page.getByTestId("ability-radar")).toBeVisible();
    await expect(page.locator('[data-testid^="ability-group-"]')).toHaveCount(8);
    // 手动调辅助档位（setAssistOverride）
    await page.getByTestId("assist-L2").click();
    await expect(page.getByTestId("assist-L2")).toHaveClass(/on/);
    await page.getByTestId("ability-group-odds").getByText("赔率与听牌").click();
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-ability.png`) });

    // ── 刷新后进度还在（错题本 + 手册阅读位置） ──
    await openLearn(page);
    await expect(page.getByTestId("wrong-badge")).toHaveText("6");
    // 手动档位刷新后还在（存在 ProgressState 里）
    await page.getByTestId("tab-ability").click();
    await expect(page.getByTestId("assist-L2")).toHaveClass(/on/);
    await page.getByTestId("assist-auto").click();
    await expect(page.getByTestId("assist-auto")).toHaveClass(/on/);
    await page.getByTestId("tab-wrongbook").click();
    await expect(page.getByTestId("wrong-due")).toHaveText("6");
    await page.getByTestId("tab-handbook").click();
    await page.getByTestId("handbook-vol-1").click();
    await page.getByTestId("handbook-reader").waitFor();
    await expect(page.getByTestId("handbook-scroll")).toHaveAttribute("data-current-section", "sec-3");
    const restoredTop = await page.locator("#sec-3").evaluate((el) => el.getBoundingClientRect().top);
    expect(restoredTop).toBeGreaterThanOrEqual(0);
    expect(restoredTop).toBeLessThan(300);

    // 刷新后题型列表也能看到熟练度不再是 0。
    await page.getByTestId("tab-arena").click();
    await expect(page.getByTestId("arena-list")).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `${vp.name}-kinds-progress.png`) });

    expect(errors).toEqual([]);
    await context.close();
  });
}

test("一组 10 题结束显示正确率", async ({ page }) => {
  await openLearn(page);
  await page.getByTestId("kind-pot-odds").click();
  await page.getByTestId("start-group").click();
  for (let i = 0; i < 10; i++) {
    await expect(page.getByTestId("drill-runner")).toHaveAttribute("data-index", String(i));
    await answerCorrect(page);
    await page.getByTestId("next-drill").click();
  }
  await expect(page.getByTestId("group-summary")).toBeVisible();
  await expect(page.getByTestId("group-accuracy")).toHaveAttribute("data-value", "100");
  await expect(page.getByTestId("group-accuracy")).toContainText("10 次里答对 10 次");
});

test("手册：openHandbook(term) 跳到对应册的对应节", async ({ page }) => {
  await openLearn(page);
  await page.getByTestId("tab-handbook").click();
  await page.getByTestId("handbook-list").waitFor();

  const loc = await page.evaluate(() => {
    const w = window as unknown as {
      __ppOpenHandbook?: (term: string) => { volume: number; sectionId: string } | null;
    };
    return w.__ppOpenHandbook?.("MDF") ?? null;
  });
  expect(loc).toMatchObject({ volume: 5, sectionId: "sec-1" });
  await expect(page.getByTestId("learn-screen")).toHaveAttribute("data-tab", "handbook");
  await expect(page.getByTestId("handbook-reader")).toBeVisible();
  await expect(page.getByTestId("handbook-current")).toContainText("MDF");
  await expect(page.getByTestId("handbook-scroll")).toHaveAttribute("data-current-section", "sec-1");

  // 术语跳转后仍可回到目录，并进入第 7 册（标题带冒号）
  await page.getByTestId("handbook-back").click();
  await page.getByTestId("handbook-vol-7").click();
  await expect(page.getByTestId("handbook-reader")).toContainText("剥削：什么时候偏离 GTO");
});

test("三档布局：884×1000 tablet，折叠到 412×915 mobile", async ({ page }) => {
  await page.setViewportSize({ width: 884, height: 1000 });
  await openLearn(page);
  const root = page.getByTestId("learn-screen");
  await expect(root).toHaveAttribute("data-layout", "tablet");

  await page.setViewportSize({ width: 412, height: 915 });
  await expect(root).toHaveAttribute("data-layout", "mobile");
  await page.setViewportSize({ width: 884, height: 1000 });
  await expect(root).toHaveAttribute("data-layout", "tablet");

  const overflow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
  }));
  expect(overflow.sw).toBeLessThanOrEqual(overflow.iw);
});

test("生产构建忽略 ?seed= 和答案测试钩子", async ({ page }) => {
  await page.goto(`${previewBaseUrl()}/?seed=42`);
  await page.getByTestId("open-learn").click();
  await page.getByTestId("learn-screen").waitFor();
  await expect(page.getByTestId("learn-screen")).toHaveAttribute("data-seed-applied", "false");
  await page.getByTestId("kind-pot-odds").click();
  await page.getByTestId("start-group").click();
  await page.getByTestId("drill-runner").waitFor();
  expect(await page.getByTestId("drill-runner").getAttribute("data-answer")).toBeNull();
  expect(
    await page.evaluate(() => "__ppOpenHandbook" in window),
  ).toBe(false);

  // 生产构建里手册同样能读到（Markdown 已打进 bundle）
  await page.getByTestId("tab-handbook").click();
  await page.getByTestId("handbook-vol-1").click();
  await expect(page.locator(".hb-article")).toContainText("底池赔率");
});
