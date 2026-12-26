// 2026-12-26 试玩修复后的视觉验收：桌面 1440×900 和手机 390×844 各一组关键页面（英文）。
// 只截图、不比对；人工逐张看有没有重叠、截断和残留中文。设置 PP_AUDIT=1 才跑，平时 e2e 跳过。
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const OUT = path.resolve(process.env.PP_AUDIT_DIR ?? "e2e/screenshots/audit");
const VIEWPORTS = [
  { name: "desk", width: 1440, height: 900, mobile: false },
  { name: "mob", width: 390, height: 844, mobile: true },
] as const;

test.skip(!process.env.PP_AUDIT, "visual audit runs only with PP_AUDIT=1");

async function shot(page: Page, vp: string, name: string): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(OUT, `${vp}-${name}.png`) });
}

for (const vp of VIEWPORTS) {
  test(`audit ${vp.name}`, async ({ browser }) => {
    test.setTimeout(300_000);
    mkdirSync(OUT, { recursive: true });
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      ...(vp.mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
    });
    const page = await context.newPage();

    // 首页（首次访问：引导）
    await page.goto("/?lang=en&seed=7");
    await expect(page.getByTestId("open-daily")).toBeVisible();
    await shot(page, vp.name, "01-home");

    // 自由桌：行动前、行动后
    await page.goto("/?lang=en&seed=7&speed=fast");
    await page.getByTestId("start-game").click();
    await page.getByTestId("roster-start").click();
    await page.waitForSelector("[data-testid=action-bar][data-waiting=true]", { timeout: 60_000 });
    const prompt = page.getByTestId("coach-familiarity");
    if (await prompt.isVisible().catch(() => false)) await prompt.getByRole("button").first().click();
    await page.waitForTimeout(1200);
    await shot(page, vp.name, "02-table-decide");
    const raise = page.getByTestId("btn-raise");
    if (await raise.isEnabled().catch(() => false)) await raise.click();
    else await page.getByTestId("btn-call").click();
    await page.waitForTimeout(900);
    await shot(page, vp.name, "03-table-graded");
    if (vp.mobile) {
      const grip = page.getByTestId("hud-grip");
      if (await grip.isVisible().catch(() => false)) {
        await grip.click();
        await page.waitForTimeout(400);
        await shot(page, vp.name, "04-coach-sheet");
      }
    }

    // 自定义尺度芯片
    await page.goto("/?lang=en&seed=11&speed=max");
    await page.getByTestId("start-game").click();
    await page.getByTestId("roster-start").click();
    await page.waitForSelector("[data-testid=action-bar][data-waiting=true]", { timeout: 60_000 });
    const customBtn = page.locator("[data-testid=action-bar] .ap-foot button").filter({ hasText: /Custom|Size/i }).first();
    if (await customBtn.isVisible().catch(() => false)) {
      await customBtn.click();
      await shot(page, vp.name, "05-table-sizer");
    }

    // 复盘
    const records = JSON.parse(readFileSync(path.resolve("e2e/fixtures/hand-records.json"), "utf8")) as unknown[];
    await page.evaluate((data) => {
      localStorage.setItem("pp.handRecords.v1", JSON.stringify(data));
      localStorage.setItem("pp.viz.guide.heatmap.v1", "1");
    }, records);
    await page.goto("/?lang=en");
    await page.getByTestId("open-review").click();
    await shot(page, vp.name, "06-review-list");
    await page.getByTestId("review-row-1").click();
    await page.getByTestId("review-decision-1").click().catch(() => {});
    await shot(page, vp.name, "07-review-hand");

    // 快练：做一题看小结前的点评
    await page.goto("/?lang=en&seed=5");
    await page.getByTestId("open-practice").click();
    await shot(page, vp.name, "08-practice");
    const startPractice = page.locator("[data-testid=practice-screen] button").filter({ hasText: /Start|Go|Practice/i }).first();
    if (await startPractice.isVisible().catch(() => false)) {
      await startPractice.click();
      await page.getByTestId("spot-trainer").waitFor({ timeout: 60_000 }).catch(() => {});
      await page.waitForTimeout(1500);
      await shot(page, vp.name, "09-spot");
      await page.getByTestId("btn-fold").click().catch(() => {});
      await page.waitForTimeout(1200);
      await shot(page, vp.name, "10-spot-graded");
    }

    // 训练营
    await page.goto("/?lang=en&seed=20240607");
    await page.getByTestId("open-learn").click();
    await page.getByTestId("learn-screen").waitFor();
    await shot(page, vp.name, "11-learn");
    await page.getByTestId("kind-pot-odds").click();
    await page.getByTestId("start-group").click();
    const runner = page.getByTestId("drill-runner");
    await runner.waitFor();
    await page.getByTestId("answer-input").fill((await runner.getAttribute("data-answer")) ?? "0");
    await page.getByTestId("answer-submit").click();
    await shot(page, vp.name, "12-drill-graded");

    // 每日挑战、Pro、About、法律页、算牌器
    await page.goto("/?lang=en");
    await page.getByTestId("open-daily").click();
    await page.waitForTimeout(1500);
    await shot(page, vp.name, "13-daily");
    await page.goto("/?lang=en");
    await page.getByTestId("open-upgrade").click();
    await page.getByTestId("upgrade-screen").waitFor();
    await shot(page, vp.name, "14-pro");
    await page.goto("/?lang=en");
    await page.getByTestId("open-about").click();
    await shot(page, vp.name, "15-about");
    await page.goto("/refund.html");
    await shot(page, vp.name, "16-refund");
    await page.goto("/calc.html?lang=en");
    for (const c of ["Ah", "Kh"]) await page.getByTestId(`pick-${c}`).click();
    for (const c of ["Qs", "Qd"]) await page.getByTestId(`pick-${c}`).click();
    await page.waitForTimeout(1500);
    await shot(page, vp.name, "17-calc");

    await context.close();
  });
}
