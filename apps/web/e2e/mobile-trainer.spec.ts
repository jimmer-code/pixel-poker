import { expect, test } from "@playwright/test";

test("trainer 作答前不展示答案，答题后显示揭晓并可从小结重看", async ({ page }) => {
  await page.goto("/trainer.html");
  await expect(page.getByTestId("spot-trainer")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-testid^="spot-action-"]').first()).toBeVisible({ timeout: 30_000 });

  const before = await page.getByTestId("spot-trainer").innerText();
  expect(before).not.toMatch(/\d+(?:\.\d+)?%|EV 损失|最佳|可接受|失误|大错/);

  const orderLabels = await page.locator('[data-testid^="spot-action-"]').allTextContents();
  const orderRank = (label: string): number => label.includes("弃牌") ? 0 : label.includes("过牌") || label.includes("跟注") ? 1 : label.includes("全下") ? 3 : 2;
  expect(orderLabels.map(orderRank)).toEqual([...orderLabels.map(orderRank)].sort((a, b) => a - b));

  await page.locator('[data-testid^="spot-action-"]').first().click();
  await expect(page.getByTestId("spot-reveal")).toBeVisible();
  const revealText = await page.getByTestId("spot-reveal").innerText();
  expect(revealText).toContain("%");
  expect(revealText).not.toMatch(/[{}]|evLossPotPct|evLossBb100/);

  let freeCheckSeen = false;
  for (let i = 1; i < 20; i++) {
    await page.getByTestId("spot-next").click();
    await page.locator('[data-testid^="spot-action-"]').first().click();
    const currentText = await page.getByTestId("spot-trainer").innerText();
    if (currentText.includes("OOP 先行动") && currentText.includes("过牌")) {
      const currentLabels = await page.locator('[data-testid^="spot-action-"]').allTextContents();
      expect(currentLabels.some((label) => label.includes("弃牌"))).toBe(false);
      freeCheckSeen = true;
    }
  }
  expect(freeCheckSeen).toBe(true);
  await page.getByTestId("spot-next").click();
  await expect(page.getByTestId("spot-summary")).toBeVisible();
  await page.locator(".st-worst button").first().click();
  await expect(page.getByTestId("spot-reveal")).toBeVisible();
});
