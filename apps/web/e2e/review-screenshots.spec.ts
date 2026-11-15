// T-30 截图：PC 1280×800 与手机 375×812 的热力图 / 范围对比 / 复盘，简明与专业各一套。
// 截图落在 e2e/screenshots/review/。
import fs from "node:fs";
import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const SHOTS = path.resolve("e2e/screenshots/review");
fs.mkdirSync(SHOTS, { recursive: true });
const RECORDS = JSON.parse(
  readFileSync(path.resolve("e2e/fixtures/hand-records.json"), "utf8"),
) as unknown[];

const DEVICES = [
  { key: "pc", width: 1280, height: 800 },
  { key: "mobile", width: 375, height: 812 },
] as const;

async function seed(page: Page): Promise<void> {
  await page.addInitScript((data) => {
    try {
      localStorage.setItem("pp.handRecords.v1", JSON.stringify(data));
      localStorage.setItem("pp.viz.guide.heatmap.v1", "1");
    } catch {
      // ignore
    }
  }, RECORDS);
}

/** 手机上点评在底部抽屉里，先拉开。 */
async function openPanel(page: Page): Promise<void> {
  const open = page.getByTestId("review-sheet-open");
  if (!(await open.isVisible().catch(() => false))) return;
  if ((await page.locator(".sheet").getAttribute("data-expanded")) === "true") return;
  await open.click();
}

async function openOverlay(page: Page, mode: "simple" | "pro"): Promise<void> {
  await page.goto("/");
  await page.getByTestId("open-review").click();
  // 最新一手 = 「转牌面对下注」，决策点最全
  await page.getByTestId("review-row-0").click();
  await openPanel(page);
  await page.getByTestId("review-decision-1").click();
  await page.getByTestId("review-coach").getByTestId("pro-view-button").click();
  await expect(page.getByTestId("pro-overlay")).toBeVisible();
  if (mode === "pro") await page.getByTestId("viz-mode-pro").click();
  await page.waitForTimeout(400);
}

function noOverflow(page: Page): Promise<{ width: number; height: number; innerWidth: number; innerHeight: number }> {
  return page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }));
}

for (const device of DEVICES) {
  for (const mode of ["simple", "pro"] as const) {
    test(`${device.key}-${device.width}x${device.height}-${mode}-热力图`, async ({ page }) => {
      await page.setViewportSize({ width: device.width, height: device.height });
      await seed(page);
      await openOverlay(page, mode);
      await page.screenshot({
        path: path.join(SHOTS, `${device.key}-${mode}-heatmap.png`),
      });
      // 点 AKs 看组合详情，再截一张
      if (mode === "pro") {
        await page.getByTestId("viz-cell-AKs").click();
        await page.waitForTimeout(200);
        await page.screenshot({
          path: path.join(SHOTS, `${device.key}-${mode}-heatmap-combos.png`),
        });
      }
    });

    test(`${device.key}-${device.width}x${device.height}-${mode}-范围对比`, async ({ page }) => {
      await page.setViewportSize({ width: device.width, height: device.height });
      await seed(page);
      await openOverlay(page, mode);
      await page.getByTestId("pro-tab-compare").click();
      if (mode === "pro") {
        await expect(page.getByTestId("viz-equity")).toHaveAttribute("data-loading", "false", {
          timeout: 60_000,
        });
      }
      await page.waitForTimeout(300);
      await page.screenshot({
        path: path.join(SHOTS, `${device.key}-${mode}-compare.png`),
      });
    });

    test(`${device.key}-${device.width}x${device.height}-${mode}-复盘`, async ({ page }) => {
      await page.setViewportSize({ width: device.width, height: device.height });
      await seed(page);
      await page.goto("/");
      await page.getByTestId("open-review").click();
      await expect(page.getByTestId("review-list")).toBeVisible();
      await page.screenshot({ path: path.join(SHOTS, `${device.key}-${mode}-list.png`) });
      await page.getByTestId("review-row-0").click();
      await page.getByTestId("review-street-turn").click();
      if (mode === "pro") {
        // 讲解深度开关在点评里（手机上在抽屉里）
        await openPanel(page);
        await page.getByTestId("review-coach").getByTestId("coach-mode-pro").click();
      }
      // 等权益曲线与反事实的胜率算完
      await page.waitForTimeout(2500);
      await page.screenshot({
        path: path.join(SHOTS, `${device.key}-${mode}-replay.png`),
      });
      const size = await noOverflow(page);
      expect(size.width).toBeLessThanOrEqual(size.innerWidth);
    });
  }
}
