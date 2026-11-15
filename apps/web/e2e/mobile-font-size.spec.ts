import { expect, test, type Page } from "@playwright/test";

async function assertSalonTypeScale(page: Page, screen: string): Promise<void> {
  const failures = await page.evaluate(() => {
    const bad: { selector: string; text: string; size: string }[] = [];
    for (const element of document.querySelectorAll<HTMLElement>("*")) {
      const style = getComputedStyle(element);
      const text = element.textContent?.replace(/\s+/g, " ").trim() ?? "";
      const rect = element.getBoundingClientRect();
      if (!text || style.display === "none" || style.visibility === "hidden" || rect.width === 0 || rect.height === 0) continue;
      const size = Number.parseFloat(style.fontSize);
      const isTextControl = ["INPUT", "SELECT", "TEXTAREA"].includes(element.tagName);
      if (!Number.isFinite(size) || (isTextControl && size < 16) || (!isTextControl && size < 12)) {
        bad.push({
          selector: `${element.tagName.toLowerCase()}${element.className && typeof element.className === "string" ? `.${element.className.split(/\s+/).filter(Boolean).join(".")}` : ""}`,
          text: text.slice(0, 80),
          size: style.fontSize,
        });
      }
    }
    return bad;
  });
  expect(failures, `${screen} has unreadably small text`).toEqual([]);
}

test("Art Deco 字阶与移动端可读字号守门：首页、每日训练、牌桌、学习页、复盘", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 860 });
  await page.goto("/?seed=37&speed=max");
  await assertSalonTypeScale(page, "home");

  await page.goto("/trainer.html");
  await page.getByTestId("spot-trainer").waitFor();
  await assertSalonTypeScale(page, "trainer");

  await page.evaluate(() => localStorage.clear());
  await page.goto("/?seed=37&speed=max");
  await page.getByTestId("open-daily").click();
  await assertSalonTypeScale(page, "daily");
  await page.getByTestId("daily-exit").click();

  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  await assertSalonTypeScale(page, "table");
  await page.getByTestId("back-menu").click();

  await page.getByTestId("open-wrongbook").click();
  await page.getByTestId("wrongbook").waitFor();
  await assertSalonTypeScale(page, "wrongbook");
  await page.getByTestId("tab-ability").click();
  await page.getByTestId("ability").waitFor();
  await assertSalonTypeScale(page, "ability");
  await page.getByTestId("learn-exit").click();

  await page.getByTestId("open-handbook").click();
  await page.getByTestId("tab-handbook").waitFor();
  await assertSalonTypeScale(page, "handbook");
  await page.getByTestId("learn-exit").click();

  await page.getByTestId("open-review").click();
  await page.getByTestId("review-screen").waitFor();
  await assertSalonTypeScale(page, "review");
});
