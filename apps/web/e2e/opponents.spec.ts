// T-21 e2e：自由桌选对手（新手桌/混合桌/自选 + 记住选择）、关于 / 致谢页。
// 选对手是一张牌桌：点座位换风格。开桌后用 game-screen 的 data-opponents 断言座位名。
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { installGtoAdvisorStub } from "./gto-stub";

const SHOTS = path.resolve("e2e/screenshots/opponents");
const ABOUT_SHOTS = path.resolve("e2e/screenshots/about");
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(ABOUT_SHOTS, { recursive: true });

const MIXED_STYLES = ["rock", "maniac", "fish", "reg", "novice"] as const;
const STYLE_MARK: Record<string, string> = { rock: "岩", maniac: "疯", fish: "鱼", reg: "老", novice: "新", gto: "GTO" };
const NICKNAME = /^[\u4e00-\u9fa5]{2,3}$/;

/** 选对手牌桌上 5 个对手座位的昵称（按座位号）。 */
async function rosterNames(page: Page): Promise<string[]> {
  return page.getByTestId("roster-table").locator(".pt-seat[data-seat]").evaluateAll((seats) =>
    seats
      .filter((el) => Number(el.getAttribute("data-seat")) !== 0)
      .sort((a, b) => Number(a.getAttribute("data-seat")) - Number(b.getAttribute("data-seat")))
      .map((el) => el.getAttribute("data-name") ?? ""),
  );
}

/** 对手座位名是昵称：2–3 个汉字、同桌不重名，风格靠显式 data-style / 小标记区分。 */
async function expectNicknames(page: Page): Promise<string[]> {
  const names = await rosterNames(page);
  expect(names).toHaveLength(5);
  expect(new Set(names).size).toBe(5);
  for (const name of names) expect(name).toMatch(NICKNAME);
  return names;
}

async function openPicker(page: Page): Promise<void> {
  await page.getByTestId("start-game").click();
  await expect(page.getByTestId("roster-picker")).toBeVisible();
}

/** 点「跟注/过牌」把当前手打完，直到进入第 target 手。 */
async function playUntilHand(page: Page, target: number, timeoutMs = 90_000): Promise<void> {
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

test("混合桌：5 个对手是不同昵称 + 小号风格标记，开一手无错误", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/?seed=3&speed=max");
  await openPicker(page);
  await expect(page.getByTestId("reset-stacks-toggle").locator("input")).toBeChecked();
  await page.getByTestId("roster-mode-mixed").click();

  // 显式风格 + 昵称：座位上有 data-style，名字旁边有「岩/疯/鱼/老/新」小标记。
  const table = page.getByTestId("roster-table");
  await expect(table.locator(".pt-seat[data-seat] .pt-stylemark")).toHaveCount(5);
  for (const style of MIXED_STYLES) {
    await expect(table.locator(`.pt-seat[data-style="${style}"]`)).toHaveCount(1);
    await expect(table.locator(`.pt-seat[data-style="${style}"] .pt-stylemark`)).toHaveText(STYLE_MARK[style]!);
  }
  const names = await expectNicknames(page);

  await page.getByTestId("roster-start").click();
  await expect(page.getByTestId("game-screen")).toBeVisible();
  // game-screen 的 data-opponents 就是这 5 个昵称（顺序按座位）。
  await expect(page.getByTestId("game-screen")).toHaveAttribute("data-opponents", names.join("|"));
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
  // 实战牌桌也带同样的显式风格
  for (const style of MIXED_STYLES) {
    await expect(page.getByTestId("table").locator(`.pt-seat[data-style="${style}"]`)).toHaveCount(1);
  }
  await playUntilHand(page, 2);
  await expect(page.getByTestId("error-banner")).toHaveCount(0);
  // 自由桌实战不折叠弃牌座位（要看谁还在）
  await expect(page.getByTestId("table").locator('[data-collapsed="true"]')).toHaveCount(0);

  const opponentNames = await page.getByTestId("game-screen").getAttribute("data-opponents");
  expect(opponentNames).toBe(names.join("|"));
  expect(errors).toEqual([]);
});

test("自选：GTO 可选，刷新后记住 5 个座位和难度", async ({ page }) => {
  // 注入稳定的假 advisor：开桌不依赖解库文件 / Worker / WASM（T-24）。
  await installGtoAdvisorStub(page);
  await page.goto("/?seed=3&speed=max");
  await openPicker(page);
  await page.getByTestId("roster-mode-custom").click();

  // 点座位 → 选风格。座位 1–5 是对手（0 是你）。
  const lineup = ["gto", "maniac", "fish", "reg", "novice"] as const;
  for (const [i, style] of lineup.entries()) {
    await page.getByTestId(`pick-seat-${i + 1}`).click();
    await expect(page.getByTestId("roster-style-gto")).toBeEnabled();
    await page.getByTestId(`roster-style-${style}`).click();
    await expect(page.getByTestId(`roster-style-${style}`)).toHaveAttribute("aria-pressed", "true");
  }
  await page.getByTestId("roster-difficulty-hard").click();
  await page.getByTestId("reset-stacks-toggle").locator("input").uncheck();
  await expect(page.getByTestId("roster-difficulty-hard")).toHaveAttribute("aria-pressed", "true");

  // 刷新后阵容还在（settings.ts 写 localStorage），开桌后座位名与预览一致。
  await page.reload();
  await openPicker(page);
  await expect(page.getByTestId("roster-mode-custom")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("roster-table").locator('.pt-seat[data-style="gto"]')).toHaveCount(1);
  await expect(page.getByTestId("roster-table").locator('.pt-seat[data-style="reg"]')).toHaveCount(1);
  await expect(page.getByTestId("roster-table").locator('.pt-seat[data-style="gto"] .pt-stylemark')).toHaveText("GTO");
  await expect(page.getByTestId("roster-difficulty-hard")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("reset-stacks-toggle").locator("input")).not.toBeChecked();
  const names = await expectNicknames(page);

  await page.getByTestId("roster-start").click();
  await expect(page.getByTestId("game-screen")).toBeVisible();
  await expect(page.getByTestId("game-screen")).toHaveAttribute("data-opponents", names.join("|"));
  // 自选阵容：座位风格和选的时候一致（GTO 在最左的座位 1）
  const seatStyles = await page.getByTestId("table").locator(".pt-seat[data-style]").evaluateAll((seats) =>
    seats
      .filter((el) => Number(el.getAttribute("data-seat")) !== 0)
      .sort((a, b) => Number(a.getAttribute("data-seat")) - Number(b.getAttribute("data-seat")))
      .map((el) => el.getAttribute("data-style")),
  );
  expect(seatStyles).toEqual(["gto", "maniac", "fish", "reg", "novice"]);
});

test("关于页：主菜单打开，含 Leakproof / CC BY 4.0 / AGPL，能返回", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("open-about").click();
  const about = page.getByTestId("about-screen");
  await expect(about).toBeVisible();

  await expect(about).toContainText("Leakproof Preflop Ranges");
  await expect(about).toContainText("Leakproof（a-hanamoto）");
  await expect(about).toContainText("CC BY 4.0");
  await expect(about).toContainText("postflop-solver");
  await expect(about).toContainText("AGPL");
  await expect(about).toContainText("本应用对其格式做了转换");

  const source = about.getByRole("link", { name: "源代码（AGPL-3.0）" });
  await expect(source).toHaveAttribute("href", "https://github.com/");
  await expect(
    about.getByRole("link", { name: "CC BY 4.0" }),
  ).toHaveAttribute("href", "https://creativecommons.org/licenses/by/4.0/");

  await page.getByTestId("about-back").click();
  await expect(page.getByTestId("start-game")).toBeVisible();
});

test("截图：选对手（混合/自选）与关于页，1280×800 和 375×812", async ({ page }) => {
  const sizes = [
    { name: "1280x800", width: 1280, height: 800 },
    { name: "375x812", width: 375, height: 812 },
  ];

  for (const size of sizes) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.goto("/?seed=3&speed=max");

    // 主菜单：底部「关于 · 致谢」入口
    await expect(page.getByTestId("start-game")).toBeVisible();
    await page.waitForTimeout(120);
    await checkFits(page);
    await page.screenshot({ path: path.join(SHOTS, `${size.name}-menu.png`) });

    await openPicker(page);
    await page.getByTestId("roster-mode-mixed").click();
    await page.waitForTimeout(120);
    await checkFits(page);
    await page.screenshot({ path: path.join(SHOTS, `${size.name}-roster-mixed.png`) });

    await page.getByTestId("roster-mode-custom").click();
    await page.waitForTimeout(120);
    await checkFits(page);
    await page.screenshot({ path: path.join(SHOTS, `${size.name}-roster-custom.png`) });

    // 返回菜单按钮 → 再进来选混合桌开桌；名牌直接画在牌桌上，截图留档（DOM 断言在第一个用例里）。
    await page.getByTestId("roster-back").click();
    await expect(page.getByTestId("start-game")).toBeVisible();
    await openPicker(page);
    await page.getByTestId("roster-mode-mixed").click();
    await page.getByTestId("roster-start").click();
    await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
    await page.waitForTimeout(400);
    await checkFits(page);
    await page.screenshot({ path: path.join(SHOTS, `${size.name}-table-mixed.png`) });

    await page.getByTestId("back-menu").click();
    await page.getByTestId("open-about").click();
    await expect(page.getByTestId("about-screen")).toBeVisible();
    await page.waitForTimeout(120);
    await checkFits(page);
    await page.screenshot({ path: path.join(ABOUT_SHOTS, `${size.name}-about.png`) });

    // 折叠的依赖清单也能展开（内容很多时要能在页面里滚动，不横向溢出）。
    await page.getByTestId("about-dependencies").locator("summary").click();
    await checkFits(page);
  }
});
