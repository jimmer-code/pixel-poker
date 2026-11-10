// T-12：HUD / 热力图 / 复盘 可交互原型的 Playwright 验收。
// 1) 1280×800 与 375×812 下，5 个组件 × 简明/专业 各一张截图；
// 2) 点击流程：模式切换、展开推理链、点数字看算式、拖反事实滑条、手机抽屉。
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS = path.resolve("e2e/screenshots/prototypes");
fs.mkdirSync(SHOTS, { recursive: true });

const COMPONENTS = ["hud", "review", "heatmap", "compare", "replay"] as const;
const MODES = ["simple", "pro"] as const;
const DEVICES = [
  { key: "pc", width: 1280, height: 800 },
  { key: "mobile", width: 375, height: 812 },
] as const;

async function open(page: Page, device: "pc" | "mobile", component: string, mode: "simple" | "pro"): Promise<void> {
  await page.goto("/prototypes.html");
  await page.evaluate(() => document.fonts.ready);
  await page.getByTestId(`device-${device}`).click();
  await page.getByTestId(`mode-${mode}`).click();
  await page.getByTestId(`tab-${component}`).click();
  if (device === "mobile") {
    if ((await page.getByTestId("drawer").getAttribute("data-expanded")) !== "true") {
      await page.getByTestId("drawer-grip").click();
    }
    await expect(page.getByTestId("drawer")).toHaveAttribute("data-expanded", "true");
  }
  await page.waitForTimeout(250);
}

for (const device of DEVICES) {
  for (const mode of MODES) {
    for (const component of COMPONENTS) {
      test(`${device.key}-${device.width}x${device.height}-${component}-${mode}`, async ({ page }) => {
        await page.setViewportSize({ width: device.width, height: device.height });
        await open(page, device.key, component, mode);
        const overflow = await page.evaluate(() => ({
          width: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          height: document.documentElement.scrollHeight,
          innerHeight: window.innerHeight,
        }));
        expect(overflow.width).toBeLessThanOrEqual(overflow.innerWidth);
        expect(overflow.height).toBeLessThanOrEqual(overflow.innerHeight);
        await page.screenshot({ path: path.join(SHOTS, `${device.key}-${device.width}x${device.height}-${component}-${mode}.png`) });
      });
    }
  }
}

test("点击流程：模式 / 推理链 / 算式 / 反事实滑条 / 手机抽屉", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/prototypes.html");
  await expect(page.getByTestId("prototypes-page")).toBeVisible();
  await expect(page.getByTestId("hud")).toBeVisible();

  // 专业模式：EV 列表 / 52 格 outs 网格 / 账本
  await page.getByTestId("mode-pro").click();
  await expect(page.getByTestId("ev-list")).toBeVisible();
  await page.getByTestId("chain-toggle-outs").click();
  await expect(page.getByTestId("outs-grid")).toBeVisible();
  await expect(page.getByTestId("ledger")).toHaveCount(0);
  await page.getByTestId("ledger-toggle").click();
  await expect(page.getByTestId("ledger")).toBeVisible();
  await expect(page.getByTestId("ledger")).toContainText("跟注 10 次");
  await page.getByTestId("ledger-toggle").click();
  await expect(page.getByTestId("ledger")).toHaveCount(0);
  await page.getByTestId("mode-simple").click();
  await expect(page.getByTestId("freq-legend")).toBeVisible();

  // 每个数字都能点开看公式
  await page.getByTestId("num-pot-odds").click();
  await expect(page.getByTestId("how-modal")).toBeVisible();
  await expect(page.getByTestId("how-modal")).toContainText("150 ÷ (200 + 2×150)");
  await page.getByTestId("how-close").click();
  await expect(page.getByTestId("how-modal")).toHaveCount(0);

  // 行动 → 点评卡（弃牌 = 大错）
  await page.getByTestId("action-fold").click();
  await expect(page.getByTestId("review-card")).toBeVisible();
  await expect(page.getByTestId("rating-badge")).toHaveAttribute("data-rating", "大错");
  await expect(page.getByTestId("rating-badge")).toHaveText("大错");
  await page.getByTestId("why-button").click();
  await expect(page.getByTestId("llm-placeholder")).toBeVisible();
  await page.getByTestId("try-call").click();
  await expect(page.getByTestId("rating-badge")).toHaveAttribute("data-rating", "最佳");

  // 热力图：169 格 + 点击看详情 + 首次引导
  await page.getByTestId("mode-pro").click();
  await page.getByTestId("tab-heatmap").click();
  await expect(page.getByTestId("heatmap-guide")).toBeVisible();
  await page.getByTestId("guide-close").click();
  await expect(page.getByTestId("heatmap-guide")).toHaveCount(0);
  await expect(page.locator("[data-testid^=grid-cell-]")).toHaveCount(169);
  await page.getByTestId("grid-cell-AKs").click();
  await expect(page.getByTestId("grid-detail")).toHaveAttribute("data-class", "AKs");
  await expect(page.getByTestId("grid-detail")).toContainText("AKs");

  // 范围对比：简明 ↔ 专业
  await page.getByTestId("mode-pro").click();
  await page.getByTestId("tab-compare").click();
  await expect(page.getByTestId("compare-pro")).toBeVisible();
  await expect(page.getByTestId("equity-chart")).toBeVisible();
  await page.getByTestId("mode-simple").click();
  await expect(page.getByTestId("compare-simple")).toBeVisible();

  // 复盘：反事实滑条在 188 附近翻转
  await page.getByTestId("tab-replay").click();
  await expect(page.getByTestId("replay")).toBeVisible();
  const slider = page.getByTestId("bet-slider");
  await slider.evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, "300");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(page.getByTestId("slider-bet")).toHaveText("300");
  await expect(page.getByTestId("counterfactual-verdict")).toContainText("弃牌");
  await slider.evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(el, "100");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(page.getByTestId("counterfactual-verdict")).toContainText("跟注");
  await expect(page.getByTestId("cf-critical")).toContainText("188");
  await expect(page.getByTestId("replay-range-toggle")).toBeVisible();
  await page.getByTestId("range-side-1").click();
  await expect(page.getByTestId("range-side-1")).toHaveAttribute("aria-pressed", "true");

  // L2：先估再揭晓
  await page.getByTestId("tab-hud").click();
  await page.getByTestId("assist-L2").click();
  await expect(page.getByTestId("l2-panel")).toBeVisible();
  await expect(page.getByTestId("freq-bar")).toHaveCount(0);
  await page.getByTestId("equity-guess").fill("30");
  await page.getByTestId("reveal-equity").click();
  await expect(page.getByTestId("guess-result")).toContainText("实际");
  await expect(page.getByTestId("guess-result")).toContainText("32.6%");

  // L1：什么都不显示
  await page.getByTestId("assist-L1").click();
  await expect(page.getByTestId("l1-placeholder")).toBeVisible();
  await expect(page.getByTestId("freq-bar")).toHaveCount(0);

  // 手机：抽屉上拉、热力图全屏
  await page.getByTestId("assist-L3").click();
  await page.getByTestId("device-mobile").click();
  await page.getByTestId("mode-pro").click();
  await page.getByTestId("tab-heatmap").click();
  await expect(page.getByTestId("drawer")).toHaveAttribute("data-expanded", "true");
  await expect(page.getByTestId("grid-13")).toBeVisible();
  await page.getByTestId("drawer-close").click();
  await expect(page.getByTestId("drawer")).toHaveAttribute("data-expanded", "false");
  await expect(page.getByTestId("drawer-summary")).toBeVisible();
  await page.getByTestId("drawer-grip").click();
  await expect(page.getByTestId("drawer")).toHaveAttribute("data-expanded", "true");

  // 局面 B / C 的真实数据
  await page.getByTestId("scenario-B").click();
  await page.getByTestId("tab-hud").click();
  await expect(page.getByTestId("hud")).toContainText("100% 跟注");
  await page.getByTestId("scenario-C").click();
  await expect(page.getByTestId("hud")).toContainText("100% 下注");
});
