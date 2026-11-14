import { expect, test } from "@playwright/test";

test("trainer 作答前不展示答案，答题后显示揭晓并可从小结重看", async ({ page }) => {
  await page.goto("/trainer.html");
  await expect(page.getByTestId("spot-trainer")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-testid^="spot-action-"]').first()).toBeVisible({ timeout: 30_000 });

  const before = await page.getByTestId("spot-trainer").innerText();
  expect(before).not.toMatch(/\d+(?:\.\d+)?%|EV 损失|最佳|可接受|失误|大错/);

  await page.locator('[data-testid^="spot-action-"]').first().click();
  await expect(page.getByTestId("spot-reveal")).toBeVisible();
  await expect(page.getByTestId("spot-reveal")).toContainText("%");

  for (let i = 1; i < 20; i++) {
    await page.getByTestId("spot-next").click();
    await page.locator('[data-testid^="spot-action-"]').first().click();
  }
  await page.getByTestId("spot-next").click();
  await expect(page.getByTestId("spot-summary")).toBeVisible();
  await page.locator(".st-worst button").first().click();
  await expect(page.getByTestId("spot-reveal")).toBeVisible();
});
