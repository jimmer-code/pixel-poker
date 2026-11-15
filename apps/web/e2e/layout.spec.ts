import { expect, test } from "@playwright/test";

const CASES = [
  { width: 1280, height: 800, layout: "pc" },
  { width: 375, height: 812, layout: "mobile" },
  { width: 884, height: 1000, layout: "tablet" }, // 折叠屏展开：接近方形 → 平板布局
  { width: 412, height: 915, layout: "mobile" }, // 折叠屏折叠：竖屏窄屏 → 手机
];

test("四种视口选择正确布局且没有横向溢出", async ({ page }) => {
  for (const item of CASES) {
    await page.setViewportSize({ width: item.width, height: item.height });
    await page.goto("/?seed=3&speed=max");
    await page.getByTestId("start-game").click();
    await page.getByTestId("roster-start").click();
    await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
    await expect(page.locator("[data-layout]")).toHaveAttribute("data-layout", item.layout);

    const overflow = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    expect(overflow.width).toBeLessThanOrEqual(overflow.innerWidth);
    expect(overflow.height).toBeLessThanOrEqual(overflow.innerHeight);
  }
});

test("折叠/展开时无需刷新即可切换布局", async ({ page }) => {
  await page.setViewportSize({ width: 884, height: 1000 });
  await page.goto("/?seed=3&speed=max");
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  const root = page.locator("[data-layout]");
  await expect(root).toHaveAttribute("data-layout", "tablet");

  await page.setViewportSize({ width: 412, height: 915 });
  await expect(root).toHaveAttribute("data-layout", "mobile");

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(root).toHaveAttribute("data-layout", "pc");
});

test("手机全下要二次确认，第一次点只是待确认", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?seed=3&speed=max");
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  const stack = await page.getByTestId("hero-seat").locator(".pt-stk").innerText();

  const allin = page.getByTestId("btn-allin");
  await allin.click();
  await expect(allin).toContainText("确认全下");
  await expect(page.getByTestId("action-bar")).toHaveAttribute("data-waiting", "true");
  await expect(page.getByTestId("hero-seat").locator(".pt-stk")).toHaveText(stack);
});

test("键盘 C 可以过牌/跟注", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?seed=3&speed=slow");
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  await page.keyboard.press("c");
  await expect(page.getByTestId("action-bar")).toHaveAttribute("data-waiting", "false");
});

test("884×1000 牌桌宽度至少占视口 85%", async ({ page }) => {
  await page.setViewportSize({ width: 884, height: 1000 });
  await page.goto("/?seed=3&speed=max");
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  await expect(page.locator("[data-layout]")).toHaveAttribute("data-layout", "tablet");
  const ratio = await page.evaluate(() => {
    const table = document.querySelector("[data-testid=table]");
    return table ? table.getBoundingClientRect().width / window.innerWidth : 0;
  });
  expect(ratio).toBeGreaterThanOrEqual(0.85);
});

test("结果面板不遮挡牌桌", async ({ page }) => {
  await page.setViewportSize({ width: 884, height: 1000 });
  await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
  await page.waitForFunction(() => {
    const board = document.querySelector("[data-testid=board]");
    return (board?.getAttribute("data-cards") ?? "").split(",").filter(Boolean).length >= 5;
  }, undefined, { timeout: 60_000 });
  await page.waitForTimeout(400);
  await page.waitForSelector("[data-testid=result-panel]");
  const boxes = await page.evaluate(() => {
    const pick = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, right: r.right, bottom: r.bottom, left: r.left };
    };
    return { result: pick("[data-testid=result-panel]"), canvas: pick("[data-testid=table]") };
  });
  expect(boxes.result).not.toBeNull();
  expect(boxes.canvas).not.toBeNull();
  // 平板/手机上结果在牌桌下方的按钮区
  expect(boxes.result!.top).toBeGreaterThanOrEqual(boxes.canvas!.bottom - 2);

  // PC 上结果也在牌桌下方的按钮区，不压住牌桌
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?autoplay=40&speed=max&seed=5&hold=showdown");
  await page.waitForFunction(() => {
    const board = document.querySelector("[data-testid=board]");
    return (board?.getAttribute("data-cards") ?? "").split(",").filter(Boolean).length >= 5;
  }, undefined, { timeout: 60_000 });
  await page.waitForTimeout(400);
  await page.waitForSelector("[data-testid=result-panel]");
  const pcBoxes = await page.evaluate(() => {
    const pick = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: r.top, right: r.right, bottom: r.bottom, left: r.left };
    };
    return { result: pick("[data-testid=result-panel]"), canvas: pick("[data-testid=table]") };
  });
  expect(pcBoxes.result!.top).toBeGreaterThanOrEqual(pcBoxes.canvas!.bottom - 2);

  // 摊牌时牌型标在桌上亮牌的座位旁边，不另写一段文字。
  const showdowns = Number(await page.getByTestId("result-panel").getAttribute("data-showdown"));
  if (showdowns > 0) await expect(page.locator(".pt-handlabel").first()).toBeVisible();
});
