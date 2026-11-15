import { expect, test } from "@playwright/test";

// 快练（PLAN 10.1）：答题前按钮上不画频率、不出评级；答完频率填到按钮上、桌上出评级筹码；
// 能过牌的局面不给「弃牌」按钮；小结里点缩略图能回到那一题。
const BUTTONS = "[data-testid=spot-actions] .ap-row button";

test("trainer 作答前不展示答案，答题后显示揭晓并可从小结重看", async ({ page }) => {
  await page.goto("/trainer.html");
  await expect(page.getByTestId("spot-trainer")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(BUTTONS).first()).toBeVisible({ timeout: 30_000 });

  await expect(page.getByTestId("spot-actions")).toHaveAttribute("data-reveal", "false");
  await expect(page.locator(`${BUTTONS} .ap-freq`)).toHaveCount(0);
  await expect(page.getByTestId("spot-table").getByTestId("table-grade")).toHaveCount(0);
  const before = await page.getByTestId("spot-trainer").innerText();
  expect(before).not.toMatch(/EV 损失|EV 最高|少赚|最佳|可接受|失误|大错/);

  const kinds = await page.locator(BUTTONS).evaluateAll((els) => els.map((el) => el.getAttribute("data-kind") ?? ""));
  const rank = (kind: string): number => (kind === "fold" ? 0 : kind === "check" || kind === "call" ? 1 : kind === "allin" ? 3 : 2);
  expect(kinds.map(rank)).toEqual([...kinds.map(rank)].sort((a, b) => a - b));

  await page.locator(BUTTONS).first().click();
  await expect(page.getByTestId("spot-reveal")).toHaveCount(1);
  await expect(page.getByTestId("spot-actions")).toHaveAttribute("data-reveal", "true");
  await expect(page.locator(`${BUTTONS} .ap-freq`).first()).toContainText("%");
  await expect(page.getByTestId("spot-table").getByTestId("table-grade")).toBeVisible();

  let freeCheckSeen = false;
  for (let i = 1; i < 20; i++) {
    await page.getByTestId("spot-next").click();
    await expect(page.locator(BUTTONS).first()).toBeEnabled({ timeout: 30_000 });
    const currentKinds = await page.locator(BUTTONS).evaluateAll((els) => els.map((el) => el.getAttribute("data-kind") ?? ""));
    if (currentKinds.includes("check")) {
      expect(currentKinds.includes("fold")).toBe(false);
      freeCheckSeen = true;
    }
    await page.locator(BUTTONS).first().click();
  }
  expect(freeCheckSeen).toBe(true);
  await page.getByTestId("spot-next").click();
  await expect(page.getByTestId("spot-summary")).toBeVisible();
  const worst = page.locator(".st-sum-worst .thumb");
  if ((await worst.count()) > 0) {
    await worst.first().click();
    await expect(page.getByTestId("spot-reveal")).toHaveCount(1);
  }
});
