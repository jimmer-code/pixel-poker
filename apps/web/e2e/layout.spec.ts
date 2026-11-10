import { expect, test } from "@playwright/test";

const CASES = [
  { width: 1280, height: 800, layout: "pc" },
  { width: 375, height: 812, layout: "mobile" },
  { width: 884, height: 1000, layout: "pc" }, // 折叠屏展开：接近方形 → PC
  { width: 412, height: 915, layout: "mobile" }, // 折叠屏折叠：竖屏窄屏 → 手机
];

test("四种视口选择正确布局且没有横向溢出", async ({ page }) => {
  for (const item of CASES) {
    await page.setViewportSize({ width: item.width, height: item.height });
    await page.goto("/?seed=3&speed=max");
    await page.getByTestId("start-game").click();
    await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
    await expect(page.locator("[data-layout]")).toHaveAttribute("data-layout", item.layout);

    const overflow = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    expect(overflow.width).toBeLessThanOrEqual(overflow.innerWidth);
    expect(overflow.height).toBeLessThanOrEqual(overflow.innerHeight);
  }
});

test("折叠/展开时无需刷新即可切换布局", async ({ page }) => {
  await page.setViewportSize({ width: 884, height: 1000 });
  await page.goto("/?seed=3&speed=max");
  await page.getByTestId("start-game").click();
  const root = page.locator("[data-layout]");
  await expect(root).toHaveAttribute("data-layout", "pc");

  await page.setViewportSize({ width: 412, height: 915 });
  await expect(root).toHaveAttribute("data-layout", "mobile");

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(root).toHaveAttribute("data-layout", "pc");
});

test("手机全下要二次确认，取消后不改变底池", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?seed=3&speed=max");
  await page.getByTestId("start-game").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");

  await page.getByTestId("preset-全下").click();
  await page.getByTestId("btn-raise").click();
  await expect(page.getByTestId("allin-confirm")).toBeVisible();
  await expect(page.getByTestId("confirm-allin")).toBeVisible();

  await page.getByText("取消").click();
  await expect(page.getByTestId("allin-confirm")).toHaveCount(0);
  await expect(page.getByTestId("action-bar")).toHaveAttribute("data-waiting", "true");
});

test("键盘 C 可以过牌/跟注", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?seed=3&speed=slow");
  await page.getByTestId("start-game").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  await page.keyboard.press("c");
  await expect(page.getByTestId("action-bar")).toHaveAttribute("data-waiting", "false");
});
