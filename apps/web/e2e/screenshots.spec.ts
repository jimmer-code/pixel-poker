import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS = path.resolve("e2e/screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
const CASES = [
  { name: "pc-1280x800", width: 1280, height: 800, layout: "pc" },
  { name: "mobile-375x812", width: 375, height: 812, layout: "mobile" },
  { name: "fold-open-884x1000", width: 884, height: 1000, layout: "tablet" },
  { name: "fold-closed-412x915", width: 412, height: 915, layout: "mobile" },
];

async function checkFits(page: Page): Promise<void> {
  const size = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }));
  expect(size.width).toBeLessThanOrEqual(size.innerWidth);
  expect(size.height).toBeLessThanOrEqual(size.innerHeight);
}

for (const item of CASES) {
  test(`${item.name}：轮到玩家行动与摊牌截图`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width: item.width, height: item.height } });

    // 1) 轮到玩家行动（固定 seed，Bot 在极速下瞬间行动，画面停在玩家决策点）
    await page.goto("/?seed=3&speed=max");
    await page.getByTestId("start-game").click();
    await page.getByTestId("roster-start").click();
    await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
    await expect(page.locator("[data-layout]")).toHaveAttribute("data-layout", item.layout);
    await page.waitForTimeout(800);
    await checkFits(page);
    await page.screenshot({ path: path.join(SHOTS, `${item.name}-player-turn.png`) });

    // 2) 摊牌：自动打到出现 showdown 后停留，便于截图
    await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
    await page.waitForFunction(
      () => {
        const cards = document.querySelector("[data-testid=board]")?.getAttribute("data-cards") ?? "";
        return cards.split(",").filter(Boolean).length >= 5;
      },
      undefined,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(700);
    await checkFits(page);
    await page.screenshot({ path: path.join(SHOTS, `${item.name}-showdown.png`) });
    await page.close();
  });
}
