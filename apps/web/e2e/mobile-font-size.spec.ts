import { expect, test, type Page } from "@playwright/test";

async function assertPixelFontGrid(page: Page, screen: string): Promise<void> {
  const failures = await page.evaluate(() => {
    const bad: { selector: string; text: string; size: string }[] = [];
    for (const element of document.querySelectorAll<HTMLElement>("*")) {
      const style = getComputedStyle(element);
      const text = element.textContent?.replace(/\s+/g, " ").trim() ?? "";
      const rect = element.getBoundingClientRect();
      if (!text || style.display === "none" || style.visibility === "hidden" || rect.width === 0 || rect.height === 0) continue;
      if (!style.fontFamily.includes("Fusion Pixel")) continue;
      const size = Number.parseFloat(style.fontSize);
      if (!Number.isFinite(size) || Math.abs(size / 12 - Math.round(size / 12)) > 0.001) {
        bad.push({
          selector: `${element.tagName.toLowerCase()}${element.className && typeof element.className === "string" ? `.${element.className.split(/\s+/).filter(Boolean).join(".")}` : ""}`,
          text: text.slice(0, 80),
          size: style.fontSize,
        });
      }
    }
    return bad;
  });
  expect(failures, `${screen} has non-grid pixel font sizes`).toEqual([]);
}

test("像素字体字号守门：首页、每日训练、牌桌、学习页、复盘", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 860 });
  await page.goto("/?seed=37&speed=max");
  await assertPixelFontGrid(page, "home");

  await page.goto("/trainer.html");
  await page.getByTestId("spot-trainer").waitFor();
  await assertPixelFontGrid(page, "trainer");

  await page.evaluate(() => localStorage.clear());
  await page.goto("/?seed=37&speed=max");
  await page.getByTestId("open-daily").click();
  await assertPixelFontGrid(page, "daily");
  await page.getByTestId("daily-exit").click();

  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  await assertPixelFontGrid(page, "table");
  await page.getByTestId("back-menu").click();

  await page.getByTestId("open-ability").click();
  await page.getByTestId("ability").waitFor();
  await assertPixelFontGrid(page, "ability");
  await page.getByTestId("tab-wrongbook").click();
  await assertPixelFontGrid(page, "wrongbook");
  await page.getByTestId("learn-exit").click();

  await page.getByTestId("open-handbook").click();
  await page.getByTestId("tab-handbook").waitFor();
  await assertPixelFontGrid(page, "handbook");
  await page.getByTestId("learn-exit").click();

  await page.getByTestId("open-review").click();
  await page.getByTestId("review-screen").waitFor();
  await assertPixelFontGrid(page, "review");
});
