import { expect, test } from "@playwright/test";

test("调试参数自动打 200 手：全部完成、0 错误、控制台无报错", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));

  await page.goto("/?autoplay=200&speed=max&seed=2026");

  const status = page.getByTestId("autoplay-status");
  await expect(status).toBeVisible();
  await expect(status).toHaveAttribute("data-done", "true", { timeout: 150_000 });
  await expect(status).toHaveAttribute("data-target", "200");
  await expect(status).toHaveAttribute("data-hands", "200");
  await expect(status).toHaveAttribute("data-errors", "0");
  await expect(page.getByTestId("error-banner")).toHaveCount(0);
  await expect(page.getByTestId("done-banner")).toBeVisible();
  expect(consoleErrors).toEqual([]);
});
