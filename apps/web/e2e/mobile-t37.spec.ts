import { expect, test } from "@playwright/test";
import { previewBaseUrl } from "./preview-url";

const VIEWPORTS = [
  { width: 390, height: 860 },
  { width: 880, height: 990 },
  { width: 1440, height: 900 },
];

async function assertFits(page: import("@playwright/test").Page): Promise<void> {
  const size = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    height: document.documentElement.scrollHeight,
    innerHeight: window.innerHeight,
  }));
  expect(size.width).toBeLessThanOrEqual(size.innerWidth);
  expect(size.height).toBeLessThanOrEqual(size.innerHeight);
}

for (const viewport of VIEWPORTS) {
  test(`首页 ${viewport.width}×${viewport.height} 无横向溢出`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?seed=37");
    await expect(page.getByTestId("open-daily")).toBeVisible();
    await expect(page.getByTestId("open-learn")).toBeVisible();
    await expect(page.getByTestId("start-game")).toBeVisible();
    await assertFits(page);
    const tooSmall = await page.locator("button:visible").evaluateAll((buttons) =>
      buttons.filter((button) => {
        const rect = button.getBoundingClientRect();
        return rect.width > 0 && rect.height < 44;
      }).map((button) => button.textContent?.trim()),
    );
    expect(tooSmall).toEqual([]);
  });
}

test("静态预览提供数据文件和联机提示", async ({ page, request }) => {
  const base = previewBaseUrl();
  await page.goto(`${base}/`);
  await expect(page.getByTestId("open-daily")).toBeVisible();
  for (const path of [
    "/data/coach/grading.yaml",
    "/data/preflop/6max-100bb/rfi-BTN.json",
    "/data/solves/lib/manifest.jsonl",
  ]) {
    expect((await request.get(`${base}${path}`)).status(), path).toBe(200);
  }
  await page.getByTestId("open-online").click();
  await expect(page.getByTestId("online-static-notice")).toContainText("联机需要服务器");
});

test("首页算牌器入口和算牌器返回链接可用", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("open-calc").click();
  await expect(page).toHaveURL(/\/calc\.html$/);
  await expect(page.getByText("像素扑克 · 算牌器")).toBeVisible();
  await page.getByText("← 回首页").click();
  await expect(page.getByTestId("open-daily")).toBeVisible();
});
