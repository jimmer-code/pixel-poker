import { expect, test } from "@playwright/test";
import { previewBaseUrl } from "./preview-url";

test("生产构建里调试参数（autoplay/seed/hold/speed）完全无效", async ({ page }) => {
  await page.goto(`${previewBaseUrl()}/?autoplay=5&speed=max&seed=42&hold=showdown`);

  // 不会自动开局，仍是菜单；速度参数也被忽略，回到本地设置的默认值。
  await expect(page.getByTestId("start-game")).toBeVisible();
  await expect(page.getByTestId("autoplay-status")).toHaveCount(0);

  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await expect(page.locator("[data-layout]")).toBeVisible();
  await expect(page.getByTestId("speed-chip")).toHaveText("正常");
  await expect(page.getByTestId("autoplay-status")).toHaveCount(0);
  await expect(page.getByTestId("result-panel")).toHaveCount(0);
});
