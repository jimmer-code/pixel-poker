// T-30 e2e：专业视图（热力图 / 档位条 / 范围对比）+ 整手复盘。
//
// fixture 用 apps/web/scripts/gen-review-fixtures.mts 生成（真实 createNodeAdvisor +
// data/solves/lib 解库 + 引擎打出来的 3 手牌），e2e 通过写 localStorage 注入。
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const FIXTURES = path.resolve("e2e/fixtures/hand-records.json");
const RECORDS = JSON.parse(readFileSync(FIXTURES, "utf8")) as unknown[];

/** 把 fixture 写进 localStorage，并把首次引导标成已读。 */
async function seed(page: Page, records: unknown[] = RECORDS): Promise<void> {
  await page.addInitScript((data) => {
    try {
      localStorage.setItem("pp.handRecords.v1", JSON.stringify(data));
      localStorage.setItem("pp.viz.guide.heatmap.v1", "1");
    } catch {
      // 隐私模式忽略
    }
  }, records);
}

async function openReview(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByTestId("open-review").click();
}

test.describe("复盘页", () => {
  test("主菜单复盘 → 列表 → 打开一手 → 切街 → 点决策点看评级 → 切范围", async ({ page }) => {
    await seed(page);
    await openReview(page);

    // 列表：3 手 fixture，按时间从新到旧
    await expect(page.getByTestId("review-list")).toBeVisible();
    await expect(page.locator(".rv-row")).toHaveCount(3);

    // 打开「打到河牌」那手（fixture 第 2 条，列表下标 1）
    await page.getByTestId("review-row-1").click();
    await expect(page.getByTestId("review-screen")).toHaveAttribute("data-view", "hand");
    await expect(page.getByTestId("review-streets")).toBeVisible();
    await expect(page.getByTestId("review-board")).toContainText("A");

    // 切街：翻牌 → 转牌 → 河牌
    await page.getByTestId("review-street-flop").click();
    await page.waitForTimeout(300);
    await expect(page.locator("[data-testid=review-board] .mini-card")).toHaveCount(3);
    await page.getByTestId("review-street-turn").click();
    await page.waitForTimeout(300);
    await expect(page.locator("[data-testid=review-board] .mini-card")).toHaveCount(4);
    await page.getByTestId("review-street-river").click();
    await page.waitForTimeout(300);
    await expect(page.locator("[data-testid=review-board] .mini-card")).toHaveCount(5);

    // 点决策点看评级
    await page.getByTestId("review-street-turn").click();
    await page.waitForTimeout(300);
    const decisions = page.locator("[data-testid^=review-decision-]");
    await expect(decisions.first()).toBeVisible();
    const firstGrade = page.locator("[data-testid^=review-grade-]").first();
    await expect(firstGrade).toBeVisible();
    await expect(page.locator("[data-testid^=review-gto-]").first()).toBeVisible();

    // 切范围：hero / 对手（对手范围在单挑底池里总是有的）
    await expect(page.getByTestId("review-range-hero")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("review-range-villain").click();
    await expect(page.getByTestId("review-range-villain")).toHaveAttribute("aria-pressed", "true");

    // 专业视图：从决策卡打开浮层
    await page.getByTestId("review-street-flop").click();
    await page.waitForTimeout(300);
    await page.getByTestId("review-pro-1").click();
    await expect(page.getByTestId("pro-overlay")).toBeVisible();
    await page.getByTestId("pro-overlay-close").click();
    await expect(page.getByTestId("pro-overlay")).toHaveCount(0);
  });

  test("反事实滑条：拖动对手下注额，结论在临界点翻转", async ({ page }) => {
    await seed(page);
    await openReview(page);
    // 最新一条 fixture（列表第 0 行）=「转牌面对下注」那手
    await page.getByTestId("review-row-0").click();
    await page.getByTestId("review-street-turn").click();
    await expect(page.getByTestId("review-counterfactual")).toBeVisible();

    const verdict = page.getByTestId("review-cf-verdict");
    const slider = page.getByTestId("review-bet-slider");
    const setValue = async (v: string): Promise<void> => {
      await slider.evaluate((el, value) => {
        const input = el as HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }, v);
    };

    const min = Number(await slider.getAttribute("min"));
    const max = Number(await slider.getAttribute("max"));

    // 极小下注：需要的胜率很低 → 跟注
    await setValue(String(min));
    await expect(page.getByTestId("review-slider-bet")).toHaveText(String(min));
    await expect(verdict).toContainText("跟注");

    // 极大下注：需要的胜率接近 50%，胜率不够 → 弃牌（范围会被 step 对齐，只断言接近上限）
    await setValue(String(max));
    const shown = Number(await page.getByTestId("review-slider-bet").innerText());
    expect(shown).toBeGreaterThan(max * 0.95);
    await expect(verdict).toContainText("弃牌");

    // 临界点数字在页面上（结论翻转的下注额），并且区间跨过临界点时结论真的变
    await expect(page.getByTestId("review-cf-critical")).toBeVisible();
    const critical = Number(
      (await page.getByTestId("review-cf-critical").innerText()).replace(/[^\d.]/g, ""),
    );
    expect(Number.isFinite(critical)).toBe(true);
    expect(critical).toBeGreaterThan(min);
    expect(critical).toBeLessThan(max);
    // 临界点两侧各退 10%（滑条有 step，不能贴着临界点取整）。
    await setValue(String(Math.max(min, Math.floor(critical * 0.9))));
    await expect(verdict).toContainText("跟注");
    await setValue(String(Math.min(max, Math.ceil(critical * 1.1))));
    await expect(verdict).toContainText("弃牌");
  });

  test("没有 advice 的决策点标「这一步没有建议」", async ({ page }) => {
    // 造一条 advice = null 的记录（advisor 当时不可用）。
    const base = RECORDS[1] as {
      decisions: { obs: unknown; advice: unknown; action: unknown }[];
    };
    const mutated = {
      ...(RECORDS[1] as object),
      decisions: base.decisions.map((d, i) => (i === 1 ? { ...d, advice: null } : d)),
    };
    await seed(page, [mutated]);
    await openReview(page);
    await page.getByTestId("review-row-0").click();
    await page.getByTestId("review-street-flop").click();
    await expect(page.getByTestId("review-no-advice-1")).toContainText("这一步没有建议");
  });

  test("一手结束的结果面板有「复盘这手」，点了进复盘屏", async ({ page }) => {
    // 这里不打满一手：直接注入一条记录，验证结果面板的按钮存在且事件能切屏。
    await seed(page);
    await page.goto("/?seed=3&speed=max");
    await page.getByTestId("start-game").click();
    await page.getByTestId("roster-start").click();
    await expect(page.getByTestId("action-bar")).toHaveAttribute("data-waiting", "true");
    await expect(page.locator(".game-screen")).toBeVisible();
    // 结果面板只在 hand end 出现，用 autoplay 快速刷到手牌结束
    await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
    await page.waitForFunction(
      () => document.querySelector('[data-testid="result-panel"]') !== null,
      undefined,
      { timeout: 60_000 },
    );
    const button = page.getByTestId("review-this-hand");
    await expect(button).toBeVisible();
    await button.click();
    await expect(page.getByTestId("review-screen")).toHaveAttribute("data-view", "hand");
  });

  test("记录为空时复盘页显示空状态", async ({ page }) => {
    await seed(page, []);
    await openReview(page);
    await expect(page.getByTestId("review-empty")).toBeVisible();
    await expect(page.getByTestId("review-empty")).toContainText("还没有可复盘的手牌");
  });

  test("ProOverlay：169 格 → 点 AKs 看组合 → 切范围对比 → 关闭", async ({ page }) => {
    await seed(page);
    await openReview(page);
    await page.getByTestId("review-row-1").click();
    await page.getByTestId("review-street-flop").click();
    await page.getByTestId("review-pro-1").click();
    const overlay = page.getByTestId("pro-overlay");
    await expect(overlay).toBeVisible();

    // 默认简明：档位条至少 5 档，一对拆成顶对/中对及以下
    await expect(overlay.getByTestId("viz-tier-bars")).toBeVisible();
    await expect(overlay.getByTestId("viz-tier-topPair")).toBeVisible();
    await expect(overlay.getByTestId("viz-tier-pair")).toBeVisible();
    const tierCount = await overlay.locator("[data-testid^=viz-tier-]").count();
    expect(tierCount).toBeGreaterThanOrEqual(5);

    // 切专业：169 格
    await overlay.getByTestId("viz-mode-pro").click();
    await expect(overlay.getByTestId("viz-grid-13")).toBeVisible();
    await expect(overlay.locator("[data-testid^=viz-cell-][data-in-range]")).toHaveCount(169);

    // 点 AKs 看该类别下每个具体组合的频率和 EV
    await overlay.getByTestId("viz-cell-AKs").click();
    await expect(overlay.getByTestId("viz-cell-detail")).toHaveAttribute("data-class", "AKs");
    await expect(overlay.getByTestId("viz-cell-detail")).toContainText("AKs");
    await expect(overlay.getByTestId("viz-combo-list")).toBeVisible();
    expect(await overlay.locator("[data-testid^=viz-combo-]").count()).toBeGreaterThan(0);

    // 切范围对比
    await overlay.getByTestId("pro-tab-compare").click();
    await expect(overlay.getByTestId("viz-compare")).toBeVisible();
    // 上面切过专业；切回简明看档位对照
    await overlay.getByTestId("viz-mode-simple").click();
    await expect(overlay.getByTestId("viz-compare-simple")).toBeVisible();
    await overlay.getByTestId("viz-mode-pro").click();
    await expect(overlay.getByTestId("viz-compare-pro")).toBeVisible();
    // 权益分布是分片异步算的，等它出图
    await expect(overlay.getByTestId("viz-equity")).toHaveAttribute("data-loading", "false", {
      timeout: 60_000,
    });
    await expect(overlay.locator("[data-testid=viz-equity] .vz-chart-bar").first()).toBeVisible();
    await expect(overlay.getByTestId("viz-tier-table")).toBeVisible();

    // 关闭
    await overlay.getByTestId("pro-overlay-close").click();
    await expect(page.getByTestId("pro-overlay")).toHaveCount(0);
  });

  test("决策卡用 explainDecision：一句话原因 + 可点开的数字（公式/来源）", async ({ page }) => {
    await seed(page);
    await openReview(page);
    // 第 2 条 fixture「打到河牌」：河牌是全下/下注的 EV 决策点
    await page.getByTestId("review-row-1").click();
    await page.getByTestId("review-street-river").click();
    // 一句话原因来自 data/coach/reasons.zh.yaml（不是空串）
    const reason = page.getByTestId("review-reason-3");
    await expect(reason).toBeVisible();
    await expect(reason).toContainText(/EV|频率|懊悔|可惜|打法|选择|损失/);
    // 可点开的数字：弹出公式 + 代入 + 来源
    const num = page.locator("[data-testid^=review-num-]").first();
    await expect(num).toBeVisible();
    await num.click();
    const pop = page.getByTestId("review-num-pop");
    await expect(pop).toBeVisible();
    await expect(pop).toContainText("来源：");
    await pop.getByRole("button", { name: "关闭" }).click();
    await expect(pop).toHaveCount(0);
  });

  test("rangeStrategy 缺失时热力图显示降级提示，范围对比仍显示", async ({ page }) => {
    // 去掉所有 rangeStrategy（模拟 T-28 合并前 / L4 的局面）。
    const strip = (r: unknown): unknown => {
      const rec = r as { decisions: { advice: { rangeStrategy?: unknown } | null }[] };
      return {
        ...(rec as object),
        decisions: rec.decisions.map((d) =>
          d.advice ? { ...d, advice: { ...d.advice, rangeStrategy: undefined } } : d,
        ),
      };
    };
    await seed(page, RECORDS.map(strip));
    await openReview(page);
    await page.getByTestId("review-row-1").click();
    await page.getByTestId("review-street-turn").click();
    await page.getByTestId("review-pro-2").click();
    await expect(page.getByTestId("pro-overlay")).toBeVisible();
    await page.getByTestId("viz-mode-pro").click();
    await expect(page.getByTestId("viz-heatmap-missing")).toBeVisible();
    await expect(page.getByTestId("viz-heatmap-missing")).toContainText("没有完整范围策略");
    // 范围对比仍然有数据
    await page.getByTestId("pro-tab-compare").click();
    await expect(page.getByTestId("viz-compare")).toBeVisible();
    await expect(page.getByTestId("viz-compare-simple")).toBeVisible();
    await expect(page.getByTestId("viz-compare-simple")).toContainText("超强牌");
  });

  test("第一次打开热力图有引导，点「知道了」后记住", async ({ page }) => {
    // 不预先写 guide 标记
    await page.addInitScript((data) => {
      localStorage.setItem("pp.handRecords.v1", JSON.stringify(data));
      localStorage.removeItem("pp.viz.guide.heatmap.v1");
    }, RECORDS);
    await openReview(page);
    await page.getByTestId("review-row-1").click();
    await page.getByTestId("review-street-flop").click();
    await page.getByTestId("review-pro-1").click();
    await expect(page.getByTestId("viz-heatmap-guide")).toBeVisible();
    await page.getByTestId("viz-guide-close").click();
    await expect(page.getByTestId("viz-heatmap-guide")).toHaveCount(0);
    const stored = await page.evaluate(() => localStorage.getItem("pp.viz.guide.heatmap.v1"));
    expect(stored).toBe("1");
  });
});
