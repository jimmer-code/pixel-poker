// T-24 e2e：自由桌自选 GTO 对手。
// 注入稳定的假 advisor（gto-stub.ts）：不依赖解库文件 / Worker / WASM，
// 验证异步决策链路在真实页面里打通——decideAsync 经 advisor 出动作、
// onHandStart 触发 prewarm、开一手看到 GTO 名牌且没有错误。
import { expect, test, type Page } from "@playwright/test";
import { installGtoAdvisorStub, readGtoStubCounts } from "./gto-stub";

async function openPicker(page: Page): Promise<void> {
  await page.getByTestId("start-game").click();
  await expect(page.getByTestId("roster-picker")).toBeVisible();
}

/** 点「跟注/过牌」把当前手打完，直到进入第 target 手。 */
async function playUntilHand(page: Page, target: number, timeoutMs = 60_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const hand = Number((await page.getByTestId("hand-count").innerText()).replace(/\D/g, ""));
    if (hand >= target) return;
    if ((await page.getByTestId("action-bar").getAttribute("data-waiting")) === "true") {
      const call = page.getByTestId("btn-call");
      if (await call.isEnabled().catch(() => false)) {
        await call.click({ timeout: 2_000 }).catch(() => {});
      }
    }
    await page.waitForTimeout(100);
  }
  throw new Error(`等待第 ${target} 手超时`);
}

test("真实浏览器 advisor：GTO 开一手不挂死、没有错误（解库缺失时走降级）", async ({ page }) => {
  // 不注入假 advisor：走 createBrowserAdvisor 真路径——fetch 场景/翻牌索引、
  // 建 Worker；解库 /data/solves/lib 在本地不存在 → 按 advisor 降级规则出动作。
  // 只断言「牌局继续 + 无错误」，不断言具体策略层（降级路径也是正确路径）。
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    // 解库文件 404 属预期降级（浏览器会记 "Failed to load resource"），不算错误。
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) {
      errors.push(message.text());
    }
  });

  await page.goto("/?seed=5&speed=max");
  await openPicker(page);
  await page.getByTestId("roster-mode-custom").click();
  await page.getByTestId("pick-seat-1").click();
  await page.getByTestId("roster-style-gto").click();
  await page.getByTestId("roster-start").click();

  await expect(page.getByTestId("game-screen")).toBeVisible();
  // 座位名是昵称（不再是「GTO·2」）：GTO 座位靠显式 data-style + 姓名牌上的 GTO 小标记识别。
  const opp = ((await page.getByTestId("game-screen").getAttribute("data-opponents")) ?? "").split("|");
  expect(opp).toHaveLength(5);
  expect(new Set(opp).size).toBe(5);
  for (const name of opp) expect(name).toMatch(/^[\u4e00-\u9fa5]{2,3}$/);
  const gtoSeat = page.getByTestId("table").locator('.pt-seat[data-style="gto"]');
  await expect(gtoSeat).toHaveCount(1);
  await expect(gtoSeat.locator(".pt-stylemark")).toHaveText("GTO");
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  await playUntilHand(page, 2, 120_000);
  await expect(page.getByTestId("error-banner")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("自选一名 GTO：开一手看到 GTO 名牌、异步决策被调用、没有错误", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) {
      errors.push(message.text());
    }
  });

  await installGtoAdvisorStub(page);
  await page.goto("/?seed=3&speed=max");
  await openPicker(page);
  await page.getByTestId("roster-mode-custom").click();
  await page.getByTestId("pick-seat-1").click();
  await page.getByTestId("roster-style-gto").click();
  await page.getByTestId("roster-start").click();

  await expect(page.getByTestId("game-screen")).toBeVisible();
  const opp = ((await page.getByTestId("game-screen").getAttribute("data-opponents")) ?? "").split("|");
  expect(opp).toHaveLength(5);
  expect(new Set(opp).size).toBe(5);
  await expect(page.getByTestId("table").locator('.pt-seat[data-style="gto"]')).toHaveCount(1);
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  await playUntilHand(page, 2);
  await expect(page.getByTestId("error-banner")).toHaveCount(0);

  // 假 advisor 的 advise/prewarm 都被调过 → decideAsync + onHandStart 链路真实走过。
  const counts = await readGtoStubCounts(page);
  expect(counts.calls).toBeGreaterThan(0);
  expect(counts.prewarms).toBeGreaterThanOrEqual(1);
  expect(errors).toEqual([]);
});
