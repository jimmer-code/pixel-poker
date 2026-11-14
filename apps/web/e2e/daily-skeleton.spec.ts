import { expect, test } from "@playwright/test";

test.describe("每日训练骨架", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/?seed=37");
    await page.evaluate(() => localStorage.removeItem("pixel-poker.daily-training"));
    await page.reload();
    await page.getByTestId("open-daily").click();
    await expect(page.getByTestId("daily-screen")).toBeVisible();
  });

  test("两个可跳过步骤可跳过，并在当天保存实战进度", async ({ page }) => {
    await expect(page.getByTestId("daily-wrongbook")).toContainText("没有到期错题");
    await page.getByTestId("daily-skip").click();
    await expect(page.getByTestId("daily-leaks")).toContainText("摸底题");
    await page.getByTestId("daily-skip").click();
    await expect(page.getByTestId("daily-hands")).toBeVisible();
    await expect(page.getByTestId("daily-screen")).toHaveAttribute("data-step", "hands");
    await page.getByTestId("daily-exit").click();
    await page.getByTestId("open-daily").click();
    await expect(page.getByTestId("daily-hands")).toBeVisible();
  });

  test("实战 30 手完成后进入小结", async ({ page }) => {
    test.setTimeout(120_000);
    await page.getByTestId("daily-skip").click();
    await page.getByTestId("daily-skip").click();
    await page.getByTestId("daily-start-hands").click();
    for (let i = 0; i < 240; i += 1) {
      const actionBar = page.getByTestId("action-bar");
      if (await page.getByTestId("daily-summary").count()) break;
      await expect.poll(async () => {
        if (await page.getByTestId("daily-summary").count()) return true;
        return (await actionBar.getAttribute("data-waiting")) === "true";
      }, { timeout: 15_000 }).toBe(true);
      if (await page.getByTestId("daily-summary").count()) break;
      // 只弃牌，避免随机局面在 30 手内触发补码弹窗；流程验证关注手数推进。
      await page.getByTestId("btn-fold").click();
    }
    await expect(page.getByTestId("daily-summary")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("daily-biggest-leak")).not.toContainText("T-35");
  });
});
