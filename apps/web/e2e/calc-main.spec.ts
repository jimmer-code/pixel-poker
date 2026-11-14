// calc.html 三个标签：切换 / 计算器算例 / 速练做完一组 20 题。手机和 PC 视口各跑一遍。
import { expect, test } from "@playwright/test";

const VIEWPORTS = [
  { name: "mobile", width: 390, height: 860 },
  { name: "pc", width: 1440, height: 900 },
] as const;

for (const v of VIEWPORTS) {
  test.describe(`calc.html · ${v.name} ${v.width}x${v.height}`, () => {
    test.use({ viewport: { width: v.width, height: v.height } });

    test("三个标签可切换", async ({ page }) => {
      await page.goto("/calc.html?seed=7");
      await expect(page.getByTestId("card-picker")).toBeVisible();
      await page.getByTestId("tab-drill").click();
      await expect(page.getByTestId("drill-menu")).toBeVisible();
      await page.getByTestId("tab-sheet").click();
      await expect(page.getByTestId("sheet-need")).toBeVisible();
      await expect(page.getByTestId("sheet-outs")).toBeVisible();
      await page.getByTestId("tab-calc").click();
      await expect(page.getByTestId("card-picker")).toBeVisible();
      // 无横向滚动
      const ok = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(ok).toBe(true);
    });

    test("计算器：AhAs vs KdKc 翻前 = 81.3%，结论跟注", async ({ page }) => {
      await page.goto("/calc.html?seed=7");
      // 默认激活 hero-0，点牌自动补位到下一个空槽
      await page.getByTestId("pick-As").click();
      await page.getByTestId("pick-Ah").click();
      await page.getByTestId("slot-villain-0").click();
      await page.getByTestId("pick-Kd").click();
      await page.getByTestId("pick-Kc").click();
      await expect(page.getByTestId("out-equity")).toContainText("81.3%");
      await expect(page.getByTestId("equity-note")).toContainText("精确枚举");
      // 底池 10 / 下注 5 → 需要 25% → 跟注
      await expect(page.getByTestId("out-need")).toContainText("25.0%");
      await expect(page.getByTestId("verdict")).toContainText("跟注");
      await expect(page.getByTestId("out-ev")).toContainText("bb");
    });

    test("计算器：范围输入显示抽样标注", async ({ page }) => {
      await page.goto("/calc.html?seed=7");
      await page.getByTestId("pick-As").click();
      await page.getByTestId("pick-Ah").click();
      await page.getByTestId("opp-mode").getByText("范围").click();
      await page.getByTestId("preset-tight").click();
      await expect(page.getByTestId("out-equity")).toBeVisible();
      await expect(page.getByTestId("equity-note")).toContainText("抽样");
      await expect(page.getByTestId("outs-na")).toBeVisible();
    });

    test("心算速练：答完一组 20 题出小结", async ({ page }) => {
      await page.goto("/calc.html?seed=7");
      await page.getByTestId("tab-drill").click();
      await page.getByTestId("drill-start").click();
      for (let i = 0; i < 20; i++) {
        await expect(page.getByTestId("drill-question")).toBeVisible();
        const choice = page.getByTestId("choice-0");
        if ((await choice.count()) > 0) {
          await choice.click();
        } else {
          await page.getByTestId("num-5").click();
          await page.getByTestId("num-ok").click();
        }
        await expect(page.getByTestId("reveal")).toBeVisible();
        await page.getByTestId("next-btn").click();
      }
      await expect(page.getByTestId("drill-summary")).toBeVisible();
      await expect(page.getByTestId("drill-summary")).toContainText("正确率");
      await expect(page.getByTestId("per-kind-stats")).toBeVisible();
      const ok = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(ok).toBe(true);
    });
  });
}
