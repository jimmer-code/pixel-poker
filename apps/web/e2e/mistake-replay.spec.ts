import { expect, test, type Locator, type Page } from "@playwright/test";
import path from "node:path";

const shots = process.env.PP_R2_SHOTS;
test.use({ reducedMotion: "reduce", deviceScaleFactor: 1 });

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => expect.soft(error.message).toBe(""));
  page.on("console", (message) => {
    if (message.type() === "error") expect.soft(message.text()).toBe("");
  });
});

async function inspect(page: Page) {
  const overflow = await page.locator("html, .bar, .learn-main, .lr, .lr-radar, .lr-queue, .ap-row")
    .evaluateAll((nodes) => nodes.filter((node) => node.scrollWidth > node.clientWidth).map((node) => node.className || node.tagName));
  expect(overflow).toEqual([]);
}

async function saved(page: Page) {
  return page.evaluate(async () => {
    await (window as Window & { __PP_TRAINING_FLUSH__?: Promise<void> }).__PP_TRAINING_FLUSH__;
    return JSON.parse(localStorage.getItem("pixel-poker-mistakes") ?? '{"items":[]}');
  });
}

test("画像错题自动入队，刷新后原题连对两次出队", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?lang=en");
  await page.getByTestId("open-practice").click();
  await page.getByTestId("practice-exploit").click();
  const trainer = page.getByTestId("spot-trainer");
  const comparison = page.getByTestId("exploit-compare");
  for (let i = 0; i < 5; i++) {
    await expect(trainer).toHaveAttribute("data-index", String(i));
    await page.getByTestId("spot-actions").locator("button").first().click();
    await expect(comparison).toBeVisible();
    if ((await saved(page)).items.length) break;
    await page.getByTestId("spot-next").click();
  }
  const data = await saved(page);
  expect(data.version).toBe(1);
  expect(data.items).toHaveLength(1);
  const { spot } = data.items[0];
  const best = await comparison.locator("tbody tr").nth(1).locator("td").first().innerText();
  const cards = await page.locator(".pt-board [data-card], .pt-hole [data-card]").evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute("data-card")));
  expect(cards).toHaveLength(7);
  await page.reload();
  await expect(page.getByTestId("mistake-queue")).toHaveAttribute("data-count", "1");
  await expect(page.locator(`tr[data-axis="${spot.topic}"]`)).toContainText("bb");
  await expect(page.getByTestId("leak-radar")).not.toContainText(/[\u4e00-\u9fff]/);
  await page.getByTestId("replay-mistakes").click();
  for (const streak of [0, 1]) {
    await expect(page.getByTestId("replay-streak")).toContainText(`${streak}/2`);
    await expect(trainer).toHaveAttribute("data-topic", spot.topic);
    const choices = page.locator(".ap-btn");
    await expect(choices.first()).toBeEnabled({ timeout: 45_000 });
    expect(await page.locator(".pt-board [data-card], .pt-hole [data-card]").evaluateAll((nodes) =>
      nodes.map((n) => n.getAttribute("data-card")))).toEqual(cards);
    const index = await choices.evaluateAll((nodes, label) => nodes.findIndex((node) => {
      const name = node.querySelector(".ap-label")!.textContent;
      const size = node.querySelector(".ap-detail")!.textContent!.split(" · ")[0];
      return label === name || label === name + " " + size;
    }), best);
    expect(index).toBeGreaterThanOrEqual(0);
    await page.keyboard.press(String(index + 1));
    await expect(comparison).toBeVisible();
    const items = (await saved(page)).items;
    if (!streak) expect(items[0].streak).toEqual(1);
    else expect(items).toEqual([]);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByTestId("replay-complete")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("mistake-queue")).toHaveAttribute("data-count", "0");
  await expect(page.getByTestId("replay-mistakes")).toHaveCount(0);
});

async function actionIndex(options: Locator, miss: boolean) {
  return options.evaluateAll((buttons, wantError) => {
    const frequencies = buttons.map((button) => Number(button.getAttribute("data-freq")));
    const zero = buttons.findIndex((button, i) => button.getAttribute("data-kind") !== "allin" && frequencies[i] === 0);
    return wantError && zero >= 0 ? zero : frequencies.indexOf(Math.max(...frequencies));
  }, miss);
}

test("手机英文版 · GTO 原题复刷，刷新后保留首次命中", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lang=en");
  await page.getByTestId("open-daily").click();
  await page.getByTestId("daily-skip").click();
  const trainer = page.getByTestId("spot-trainer");
  const options = page.locator(".ap-row .ap-btn");
  for (let i = 0; i < 20; i++) {
    await expect(trainer).toHaveAttribute("data-index", String(i));
    await expect(options.first()).toBeEnabled();
    const preflop = await trainer.getAttribute("data-origin") === "preflop";
    await options.nth(await actionIndex(options, preflop)).click();
    await expect(page.getByTestId("spot-reveal")).toBeAttached();
    if (preflop && (await saved(page)).items[0]?.spot.origin === "preflop") break;
    await page.getByTestId("spot-next").click();
  }
  const [mistake] = (await saved(page)).items;
  expect(mistake.spot.origin).toBe("preflop");
  for (const streak of [0, 1]) {
    await page.reload();
    await page.getByTestId("replay-mistakes").click();
    await expect(page.getByTestId("replay-streak")).toContainText(`${streak}/2`);
    await expect(options.first()).toBeEnabled();
    await inspect(page);
    expect(await trainer.locator(".pt-hole [data-card]").evaluateAll(nodes => nodes.map(n => n.getAttribute("data-card"))))
      .toEqual(mistake.spot.obs.holeCards);
    await options.nth(await actionIndex(options, false)).click();
    await expect(page.getByTestId("spot-reveal")).toHaveAttribute("data-grade", /best|ok/);
    const remaining = (await saved(page)).items.find((item: { spot: { id: string } }) => item.spot.id === mistake.spot.id);
    if (streak === 0) expect(remaining.streak).toBe(1);
    else expect(remaining).toBeUndefined();
  }
});

for (const mobile of [false, true]) {
  test.describe(mobile ? "手机中文浅色" : "桌面中文深色", () => {
    test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: mobile });
    test("每日训练与快练进入真实漏洞榜，清空待攻克队列后保留统计", async ({ page }) => {
      await page.goto("/?lang=zh");
      if (!mobile) await page.getByTestId("theme-toggle").click();
      await page.getByTestId("open-daily").click();
      await page.getByTestId("daily-skip").click();
      const trainer = page.getByTestId("spot-trainer");
      const options = page.locator(".ap-row .ap-btn");
      let missed = false;
      for (let i = 0; i < 19; i++) {
        await expect(trainer).toHaveAttribute("data-index", String(i));
        await expect(options.first()).toBeEnabled();
        const preflop = await trainer.getAttribute("data-origin") === "preflop";
        const index = await actionIndex(options, preflop && !missed);
        await options.nth(index).click();
        await expect(page.getByTestId("spot-reveal")).toBeAttached();
        if (preflop && (await saved(page)).items.some((item: { spot: { origin: string } }) => item.spot.origin === "preflop")) missed = true;
        if (missed && i >= 6) break;
        await page.getByTestId("spot-next").click();
      }
      expect(missed).toBe(true);
      await page.getByTestId("practice-exit").click();
      await page.getByTestId("open-practice").click();
      for (const mode of ["turn", "river", "exploit"]) {
        await page.getByTestId(`practice-${mode}`).click();
        for (let index = 0; index < (mode === "exploit" ? 3 : 1); index++) {
          await expect(trainer).toHaveAttribute("data-index", String(index));
          await expect(trainer).toHaveAttribute("data-layer", "L3", { timeout: 45_000 });
          await page.getByTestId("btn-call").click();
          await expect(page.getByTestId("spot-next")).toBeVisible();
          if (mode === "exploit" && index < 2) await page.getByTestId("spot-next").click();
        }
      }
      await page.getByTestId("practice-exit").click();
      await page.getByTestId("open-wrongbook").click();
      const radar = page.getByTestId("leak-radar");
      await expect(radar).toBeVisible();
      await expect(radar.locator("svg")).toHaveCount(2);
      await expect(radar.locator("tbody tr")).toHaveCount(8);
      await expect(radar.locator('[data-axis="preflop"] td').last()).toHaveText("—");
      await expect(radar.locator('[data-axis="gto"]')).toContainText("bb");
      const queue = page.getByTestId("mistake-queue");
      await expect(queue).toHaveAttribute("data-count", String((await saved(page)).items.length));
      await expect(page.locator("html")).toHaveAttribute("data-theme", mobile ? "light" : "dark");
      await inspect(page);
      if (shots && !mobile) {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: path.join(shots, "desktop-leaks-dark.png"), animations: "disabled" });
      }
      await page.getByTestId("clear-mistakes").click();
      await page.getByTestId("clear-confirm").click();
      await expect(queue).toHaveAttribute("data-count", "0");
      await page.reload();
      await expect(queue).toHaveAttribute("data-count", "0");
      await expect(page.locator('[data-axis="gto"]')).toContainText("bb");
      await inspect(page);
    });
  });
}
