import { expect, test } from "@playwright/test";
import { installHudStub } from "./hud-stub";

async function startTable(page: Parameters<typeof installHudStub>[0]): Promise<void> {
  await page.goto("/?seed=3&speed=max");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  const prompt = page.getByTestId("coach-familiarity");
  if (await prompt.isVisible().catch(() => false)) await prompt.getByRole("button", { name: "知道一些" }).click();
}

async function finishUntilNextHand(page: Parameters<typeof installHudStub>[0], firstHand: number): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const hand = Number((await page.getByTestId("hand-count").innerText()).replace(/\D/g, ""));
    if (hand > firstHand) return;
    if (await page.getByTestId("action-bar").getAttribute("data-waiting") === "true") {
      const call = page.getByTestId("btn-call");
      if (await call.isEnabled().catch(() => false)) await call.click();
    }
    await page.waitForTimeout(80);
  }
  throw new Error("等待下一手超时");
}

test("简明 HUD 展开推理链、数字公式、专业浮层和行动后点评", async ({ page }) => {
  await installHudStub(page);
  // 专业模式是 Pro 功能：注入一个模拟授权（不走真实付费）。
  await page.addInitScript(() => {
    localStorage.setItem("pixel-poker.license", JSON.stringify({ key: "e2e", active: true, tier: "pro", planCode: "lifetime", expiresAt: null, emailMasked: null, checkedAt: Date.now() }));
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await startTable(page);

  await expect(page.getByTestId("hud-source").first()).toHaveAttribute("data-layer", "L2");
  await expect(page.getByTestId("hud-headline")).toContainText("跟注为主");
  await page.screenshot({ path: "e2e/screenshots/hud/pc-simple.png" });

  await page.getByTestId("why-toggle").click();
  await expect(page.getByTestId("hud-chain")).toBeVisible();
  await page.getByTestId("number-pot").click();
  await expect(page.getByTestId("formula-modal")).toBeVisible();
  await page.getByTestId("formula-modal").getByRole("button", { name: "关闭" }).click();

  await page.getByTestId("coach-mode-pro").click();
  await expect(page.getByTestId("hud-frequency")).toBeVisible();
  // 专业模式显示一位小数频率；翻前图表没有 EV（P1-7），不再断言 EV 符号。
  await expect(page.getByTestId("hud-frequency")).toContainText(/\d+\.\d%/);
  // 频率画在动作按钮上（L3 行动前就填色）。
  await expect(page.getByTestId("action-bar").locator(".ap.is-reveal")).toBeVisible();
  await page.screenshot({ path: "e2e/screenshots/hud/pc-pro.png" });
  await page.getByTestId("pro-view-button").click();
  await expect(page.getByRole("dialog", { name: "专业视图" })).toBeVisible();
  await page.getByRole("dialog", { name: "专业视图" }).getByRole("button", { name: "关闭" }).click();

  const hand = Number((await page.getByTestId("hand-count").innerText()).replace(/\D/g, ""));
  await page.getByTestId("btn-call").click();
  await expect(page.getByTestId("review-card")).toBeVisible();
  await page.screenshot({ path: "e2e/screenshots/hud/pc-review.png" });
  await finishUntilNextHand(page, hand);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("pp.handRecords.v1") ?? "[]").length)).toBeGreaterThan(0);
});

test("L1 行动前隐藏 HUD，行动后仍显示点评卡", async ({ page }) => {
  await installHudStub(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await startTable(page);
  await page.getByTestId("assist-L1").click();
  await expect(page.getByTestId("hud-hidden")).toBeVisible();
  await page.getByTestId("btn-call").click();
  await expect(page.getByTestId("review-card")).toBeVisible();
});

test("熟悉度提示只在首次选择出现，下一手与刷新后保持隐藏", async ({ page }) => {
  await installHudStub(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await startTable(page);
  await expect(page.getByTestId("coach-familiarity")).toHaveCount(0);
  const firstHand = Number((await page.getByTestId("hand-count").innerText()).replace(/\D/g, ""));
  await finishUntilNextHand(page, firstHand);
  await expect(page.getByTestId("coach-familiarity")).toHaveCount(0);
  await page.reload();
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  await expect(page.getByTestId("coach-familiarity")).toHaveCount(0);
});

test("手机抽屉半展开、上拉全屏、下拉回半展开，牌桌和手牌区域保持可见", async ({ page }) => {
  await installHudStub(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await startTable(page);
  const drawer = page.getByTestId("coach-drawer");
  await expect(drawer).toHaveAttribute("data-expanded", "false");
  const canvas = page.getByTestId("poker-table");
  const before = await canvas.boundingBox();
  expect(before?.y ?? 0).toBeGreaterThanOrEqual(0);
  expect((before?.y ?? 0) + (before?.height ?? 0)).toBeLessThanOrEqual(812);
  await page.screenshot({ path: "e2e/screenshots/hud/mobile-half.png" });
  await page.getByTestId("hud-grip").click();
  await expect(drawer).toHaveAttribute("data-expanded", "true");
  await page.screenshot({ path: "e2e/screenshots/hud/mobile-full.png" });
  await page.locator(".sheet-grab").click();
  await expect(drawer).toHaveAttribute("data-expanded", "false");
  await page.setViewportSize({ width: 884, height: 1000 });
  await expect(page.getByTestId("game-screen")).toHaveAttribute("data-layout", "tablet");
  await page.screenshot({ path: "e2e/screenshots/hud/foldable-884x1000-simple.png" });
});
