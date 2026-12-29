import { expect, test, type Locator, type Page } from "@playwright/test";
import path from "node:path";
import { previewBaseUrl } from "./preview-url";

const shots = process.env.PP_R2_SHOTS;

test.beforeEach(({ page }) => {
  page.on("pageerror", error => expect.soft(error.message).toBe(""));
  page.on("console", message => {
    if (message.type() === "error") expect.soft(message.text()).toBe("");
  });
});

async function checkWidth(page: Page) {
  const overflow = await page.locator("html, .rm, .rm-grid, .rm-tools, .rm-action, .ap-row, .play-side, .sheet-body")
    .evaluateAll(nodes => nodes.filter(node => node.scrollWidth > node.clientWidth)
      .map(node => node.className || node.tagName));
  expect(overflow).toEqual([]);
}

async function selectCard(matrix: Locator, cell: { card: string; ev: number; attack: number }) {
  await matrix.locator(`button[data-card="${cell.card}"]`).click();
  const detail = matrix.getByTestId("runout-detail");
  await expect(detail).toHaveAttribute("data-card", cell.card);
  await expect(detail.locator(".rm-total")).toContainText(`EV ${cell.ev.toFixed(2)} bb`);
  await expect(detail.locator(".rm-total")).toContainText(`${Math.round(cell.attack * 100)}%`);
  const actions = await detail.locator(".rm-action").evaluateAll(rows => rows.map(row => ({
    freq: Number(row.getAttribute("data-freq") ?? NaN),
    displayed: Number(row.querySelector(":scope > b")!.textContent!.replace("%", "")),
    ev: Number(row.getAttribute("data-ev") ?? NaN),
    text: row.textContent!,
  })));
  expect(actions.length).toBeGreaterThan(1);
  expect(actions.reduce((sum, action) => sum + action.displayed, 0)).toBe(100);
  expect(100 - actions[0]!.displayed).toBe(Math.round(cell.attack * 100));
  for (const { freq, displayed, ev, text } of actions) {
    expect(Math.abs(displayed - freq * 100)).toBeLessThan(1);
    expect(text).toContain(`${ev.toFixed(2)} bb`);
  }
  expect(actions.reduce((sum, a) => sum + a.freq, 0)).toBeCloseTo(1, 4);
  expect(1 - actions[0]!.freq).toBeCloseTo(cell.attack, 4);
  expect(actions.reduce((sum, a) => sum + a.ev * a.freq, 0)).toBeCloseTo(cell.ev, 3);
}

async function checkMatrix(page: Page, boardSize: 3 | 4, mobile: boolean, known?: string[]) {
  const matrix = page.getByTestId("runout-matrix");
  const title = boardSize === 3 ? (mobile ? "Turn matrix" : "转牌热力图") : (mobile ? "River matrix" : "河牌热力图");
  await expect(matrix).toHaveAccessibleName(title);
  await expect(page.locator("html")).toHaveAttribute("data-theme", mobile ? "dark" : "light");
  const blocked = known ?? await matrix.locator(".rm-context [data-card]").evaluateAll(cards =>
    cards.map(card => card.getAttribute("data-card")!));
  expect(blocked).toHaveLength(boardSize + (known ? 4 : 2));
  const grid = matrix.locator(".rm-grid");
  await expect(grid.locator("button")).toHaveCount(52);
  expect(await grid.locator(":disabled").evaluateAll(nodes => nodes.map(n => n.getAttribute("data-card")).sort()))
    .toEqual([...blocked].sort());
  const total = 52 - blocked.length;
  await expect(matrix.locator(".rm-status")).toHaveText(`WASM · ${total}/${total}`, { timeout: 120_000 });
  const cells = await grid.locator("button:enabled[data-ev][data-attack]").evaluateAll(nodes => nodes.map(n => ({
    card: n.getAttribute("data-card")!, ev: Number(n.getAttribute("data-ev")), attack: Number(n.getAttribute("data-attack")),
  })));
  expect(cells).toHaveLength(total);
  const selected = cells.sort((a, b) => Math.abs(a.attack - .5) - Math.abs(b.attack - .5) || b.ev - a.ev)[0]!;
  const other = cells.sort((a, b) => Math.abs(b.ev - selected.ev) - Math.abs(a.ev - selected.ev))[0]!;
  expect(other.ev.toFixed(2)).not.toBe(selected.ev.toFixed(2));
  await selectCard(matrix, other);
  await matrix.getByRole("button", { name: mobile ? "Bet %" : "进攻率" }).click();
  await expect(grid.locator('[aria-pressed="true"] small')).toHaveText(`${Math.round(other.attack * 100)}%`);
  await matrix.getByRole("button", { name: "EV", exact: true }).click();
  await selectCard(matrix, selected);
  await checkWidth(page);
  if (shots && !known && boardSize === 4) {
    await page.evaluate(() => document.fonts.ready);
    const filename = mobile ? "mobile-matrix-dark.png" : "desktop-matrix-light.png";
    await page.screenshot({ path: path.join(shots, filename), animations: "disabled" });
  }
}

async function answer(page: Page, key: number) {
  const buttons = page.getByTestId("spot-actions").locator(".ap-btn");
  const target = buttons.nth(key - 1);
  await expect(target).toBeEnabled({ timeout: 45_000 });
  await expect(target).toHaveAttribute("aria-keyshortcuts", String(key));
  await page.keyboard.press(String(key));
  await expect(target).toHaveClass(/is-picked/);
}

for (const mobile of [false, true]) {
  test.describe(mobile ? "mobile EN dark" : "desktop ZH light", () => {
    test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      deviceScaleFactor: 1, hasTouch: mobile, reducedMotion: "reduce" });

    test("练习 · 翻牌和转牌揭晓后求解下一街", async ({ page }) => {
      await page.goto(mobile ? "/?lang=en" : "/?lang=zh");
      if (mobile) await page.getByTestId("theme-toggle").click();
      await page.getByTestId("open-practice").click();
      const trainer = page.getByTestId("spot-trainer");
      for (const size of [3, 4] as const) {
        if (size === 4) await page.getByTestId("practice-turn").click();
        await expect(trainer).toBeVisible();
        while (await trainer.getAttribute("data-origin") === "preflop") {
          await page.getByTestId("btn-fold").click();
          await page.getByTestId("spot-next").click();
        }
        await expect(trainer).toHaveAttribute("data-layer", size === 3 ? "L2" : "L3", { timeout: 45_000 });
        if (mobile) {
          await page.getByTestId("btn-call").click();
          if (size === 3) await page.getByTestId("spot-why").click();
          await page.getByTestId("runout-toggle").click();
        } else {
          await page.keyboard.press("r");
          await expect(page.getByTestId("runout-toggle")).toHaveCount(0);
          await answer(page, 2);
          await expect(page.getByTestId("runout-toggle")).toBeVisible();
          await page.keyboard.press("r");
        }
        await checkMatrix(page, size, mobile);
        if (mobile) await page.getByTestId("runout-close").click();
        else await page.keyboard.press("r");
        await expect(page.getByTestId("runout-matrix")).toHaveCount(0);
        await checkWidth(page);
      }
    });

    test("算牌器 · 双方底牌均阻断", async ({ page }) => {
      await page.goto(mobile ? "/calc.html?lang=en" : "/calc.html?lang=zh");
      if (mobile) await page.getByTestId("theme-toggle").click();
      const known = ["As", "Ks", "Qs", "Js", "2d", "Ah", "Ad"];
      const count = page.getByTestId("board-count");
      await count.getByText(/^3/).click();
      await page.getByTestId("slot-hero-0").click();
      for (const card of known) await page.getByTestId("pick-" + card).click();
      for (const size of [3, 4] as const) {
        if (size === 4) {
          await count.getByText(/^4/).click();
          await page.getByTestId("pick-3c").click();
          known.push("3c");
        }
        await page.getByTestId("runout-toggle").click();
        await checkMatrix(page, size, mobile, known);
        await page.getByTestId("runout-close").click();
      }
    });
  });
}

for (const mobile of [false, true]) {
  for (const lang of ["zh", "en"]) {
    for (const theme of ["light", "dark"]) {
      test.describe(`生产构建 · ${mobile ? "手机" : "桌面"} · ${lang} · ${theme}`, () => {
        test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, hasTouch: mobile });
        test("算牌器范围模式的 Worker 和牌面筛选", async ({ page }) => {
          await page.goto(`${previewBaseUrl()}/calc.html?lang=${lang}`);
          if (theme === "dark") await page.getByTestId("theme-toggle").click();
          await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
          await page.getByTestId("opp-mode").getByText(lang === "zh" ? "范围" : "Range").click();
          await page.getByTestId("range-input").fill("QQ,TT");
          await page.getByTestId("board-count").getByText(/^4/).click();
          await page.getByTestId("slot-hero-0").click();
          for (const card of ["As", "Ks", "Qs", "Js", "2d", "4c"]) await page.getByTestId("pick-" + card).click();
          await page.getByTestId("runout-toggle").click();
          const matrix = page.getByTestId("runout-matrix");
          await expect(matrix).toHaveAccessibleName(lang === "zh" ? "河牌热力图" : "River matrix");
          await expect(matrix.locator(".rm-grid [data-ev]")).toHaveCount(46);
          const labels = lang === "zh" ? ["高牌", "同花张", "顺子张"] : ["Overcard", "Flush", "Straight"];
          for (const label of labels) {
            await matrix.getByRole("button", { name: label, exact: true }).click();
            await expect(matrix.locator('.rm-grid [data-card="Kh"]')).toHaveAttribute("data-dim", String(label === labels[1]));
            await expect(matrix.locator('.rm-grid [data-card="6h"]')).toHaveAttribute("data-dim", String(label !== labels[2]));
          }
          await checkWidth(page);
          await page.keyboard.press("Escape");
          await expect(matrix).toHaveCount(0);
        });
      });
    }
  }
}

test.describe("桌面键盘", () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  for (const daily of [true, false]) {
    test(daily ? "每日摸底 · 1–5、R 和翻题" : "剥削练习 · 键盘完成整组", async ({ page }) => {
      await page.goto("/?lang=zh");
      await page.getByTestId(daily ? "open-daily" : "open-practice").click();
      await page.getByTestId(daily ? "daily-skip" : "practice-exploit").click();
      const trainer = page.getByTestId("spot-trainer");
      const pending = new Set([5, 4, 3, 2, 1]);
      let opened = false;
      for (let index = 0; index < (daily ? 20 : 5); index++) {
        await expect(trainer).toHaveAttribute("data-index", String(index));
        const buttons = trainer.locator(".ap-btn:enabled");
        await expect(buttons.first()).toBeVisible({ timeout: 45_000 });
        const count = await buttons.count();
        const key = [...pending].find(n => n <= count) ?? 1;
        await answer(page, key);
        pending.delete(key);
        if (!daily) await expect(page.getByTestId("exploit-compare")).toBeVisible();
        if (!opened && await trainer.getAttribute("data-origin") === "flop") {
          await page.keyboard.press("r");
          await expect(page.getByTestId("runout-matrix")).toBeVisible();
          await page.keyboard.press("r");
          await expect(page.getByTestId("runout-matrix")).toHaveCount(0);
          opened = true;
        }
        await checkWidth(page);
        await page.keyboard.press(index % 2 ? "Space" : "Enter");
      }
      await expect(page.getByTestId(daily ? "daily-hands" : "spot-summary")).toBeVisible();
      if (daily) {
        expect(opened).toBe(true);
        expect([...pending]).toEqual([]);
      }
    });
  }
});
