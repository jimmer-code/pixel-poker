// 牌桌文字与牌面的通用间距（PLAN 10.1 DOM 牌桌）：翻前、翻牌、摊牌三帧在四种视口下，
// 你的手牌离公共牌至少 6px（手牌压在自己名牌上是设计），牌和牌、牌和座位文字不相交。
import { expect, test, type Page } from "@playwright/test";
import { installHudStub } from "./hud-stub";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 884, height: 1000 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
] as const;

const boardCount = (page: Page): Promise<number> =>
  page.evaluate(() => (document.querySelector("[data-testid=board]")?.getAttribute("data-cards") ?? "").split(",").filter(Boolean).length);

async function startTable(page: Page): Promise<void> {
  await page.goto("/?seed=3&speed=max");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId("start-game").click();
  await page.getByTestId("roster-start").click();
  await page.waitForSelector("[data-testid=action-bar][data-waiting=true]");
}

async function waitForFlop(page: Page): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const waiting = (await page.getByTestId("action-bar").getAttribute("data-waiting")) === "true";
    if ((await boardCount(page)) >= 3 && waiting) return;
    if (waiting && await page.getByTestId("btn-call").isEnabled().catch(() => false)) await page.getByTestId("btn-call").click().catch(() => undefined);
    await page.waitForTimeout(60);
  }
  throw new Error("等待翻牌决策超时");
}

async function audit(page: Page): Promise<{ heroBoardGap: number; collisions: string[] }> {
  await page.waitForTimeout(400);
  return page.evaluate(() => {
    type Box = { x: number; y: number; width: number; height: number; id: string };
    const box = (el: Element, id: string): Box => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height, id };
    };
    const separated = (a: Box, b: Box, gap = 2): boolean => a.x + a.width + gap <= b.x || b.x + b.width + gap <= a.x || a.y + a.height + gap <= b.y || b.y + b.height + gap <= a.y;
    const board = [...document.querySelectorAll("[data-testid=board] .pt-card:not(.is-slot)")].map((el, i) => box(el, `board-${i}`));
    const seats = [...document.querySelectorAll(".pt-seat")];
    const cards: Box[] = [...board];
    const texts: Box[] = [];
    seats.forEach((seat, s) => {
      seat.querySelectorAll(".pt-hole .pt-card").forEach((el, i) => cards.push(box(el, `seat${s}-card${i}`)));
      seat.querySelectorAll(".pt-plate").forEach((el) => texts.push(box(el, `seat${s}-plate`)));
    });
    const collisions: string[] = [];
    // 同一座位的两张手牌本来就叠放，只查不同座位/公共牌之间
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        const a = cards[i]!;
        const b = cards[j]!;
        if (a.id.split("-")[0] === b.id.split("-")[0] && a.id.startsWith("seat")) continue;
        if (!separated(a, b)) collisions.push(`${a.id}/${b.id}`);
      }
      for (const t of texts) if (!cards[i]!.id.startsWith(t.id.split("-")[0]!) && !separated(cards[i]!, t)) collisions.push(`${cards[i]!.id}/${t.id}`);
    }
    const hero = document.querySelector("[data-testid=hero-seat]");
    const heroCards = hero ? [...hero.querySelectorAll(".pt-hole .pt-card")].map((el) => el.getBoundingClientRect()) : [];
    const heroTop = heroCards.length ? Math.min(...heroCards.map((r) => r.top)) : 0;
    const heroBottom = heroCards.length ? Math.max(...heroCards.map((r) => r.bottom)) : 0;
    const boardBottom = board.length ? Math.max(...board.map((b) => b.y + b.height)) : 0;
    return {
      heroBoardGap: board.length ? heroTop - boardBottom : 99,
      collisions,
    };
  });
}

test("review6 牌桌文字与牌面通用间距回归", async ({ page }) => {
  await installHudStub(page);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await startTable(page);
    const pre = await audit(page);
    await waitForFlop(page);
    const flop = await audit(page);
    // 停在第一个摊牌上；要的是 hero 还在局里的摊牌——AI 打法会随调参变化，所以按顺序试几个种子
    for (const seed of [5, 6, 7, 8, 9, 10, 11, 12]) {
      await page.goto(`/?autoplay=30&speed=max&seed=${seed}&hold=showdown`);
      await page.waitForSelector("[data-testid=result-panel][data-showdown]:not([data-showdown='0'])", { timeout: 60_000 });
      if (await page.locator("[data-testid=hero-seat] .pt-hole .pt-card").count() === 2) break;
    }
    const showdown = await audit(page);
    for (const [label, value] of [["preflop", pre], ["flop", flop], ["showdown", showdown]] as const) {
      expect(value.collisions, `${viewport.width} ${label} collisions`).toEqual([]);
      expect(value.heroBoardGap, `${viewport.width} ${label} hero/board gap`).toBeGreaterThanOrEqual(6);
    }
  }
});

/** 庄家按钮的几何：中心到庄家姓名牌最近边的距离、以及和牌/筹码/位置标签的相交。 */
async function dealerAudit(page: Page): Promise<{ seat: number; plateHeight: number; distance: number; collisions: string[] } | null> {
  return page.evaluate(() => {
    type Box = { x: number; y: number; width: number; height: number };
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    };
    // 贴边时允许 0.5px 的浮点误差，只有真正重叠才算「压住」。
    const overlaps = (a: Box, b: Box): boolean =>
      a.x < b.x + b.width - 0.5 && a.x + a.width - 0.5 > b.x && a.y < b.y + b.height - 0.5 && a.y + a.height - 0.5 > b.y;
    const dealer = document.querySelector("[data-testid=dealer-button]");
    const seat = dealer?.closest(".pt-seat");
    const plate = seat?.querySelector(".pt-plate");
    if (!dealer || !seat || !plate) return null;
    const d = box(dealer);
    const p = box(plate);
    const cx = d.x + d.width / 2;
    const cy = d.y + d.height / 2;
    const dx = Math.max(p.x - cx, cx - (p.x + p.width), 0);
    const dy = Math.max(p.y - cy, cy - (p.y + p.height), 0);
    const collisions: string[] = [];
    for (const selector of [".pt-card:not(.is-slot)", ".pt-chips", ".pt-posmark"]) {
      document.querySelectorAll(selector).forEach((el, i) => {
        if (el === dealer || el.contains(dealer)) return;
        if (overlaps(d, box(el))) collisions.push(`${selector}[${i}]`);
      });
    }
    return { seat: Number(seat.getAttribute("data-seat")), plateHeight: p.height, distance: Math.hypot(dx, dy), collisions };
  });
}

// 6 人桌两种形状、6 个座位当庄：庄家按钮始终贴在庄家姓名牌朝桌心一侧的边上，
// 不压牌、不压下注筹码、不压位置标签。用 autoplay=k 把第 k 手的按钮转到座位 k-1。
test("review6 庄家按钮贴座位：6 人桌 wide/tall × 6 个座位当庄", async ({ page }) => {
  await installHudStub(page);
  for (const viewport of [{ width: 390, height: 844, label: "tall" }, { width: 1280, height: 800, label: "wide" }] as const) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const seen: number[] = [];
    for (let hands = 1; hands <= 6; hands++) {
      await page.goto(`/?autoplay=${hands}&speed=max&seed=5`);
      await page.waitForSelector("[data-testid=done-banner]", { timeout: 90_000 });
      await page.waitForTimeout(250);
      const audit = await dealerAudit(page);
      const tag = `${viewport.label} ${viewport.width}x${viewport.height} 第 ${hands} 手`;
      expect(audit, `${tag} 没有庄家按钮`).not.toBeNull();
      expect(audit!.distance, `${tag} D 中心到姓名牌最近边 ${audit!.distance.toFixed(2)}px > 牌高 ${audit!.plateHeight.toFixed(2)}px`).toBeLessThanOrEqual(audit!.plateHeight);
      expect(audit!.collisions, `${tag} D 压住 ${audit!.collisions.join(", ")}`).toEqual([]);
      seen.push(audit!.seat);
    }
    expect([...seen].sort((a, b) => a - b), `${viewport.label} 六手应该覆盖 6 个座位当庄`).toEqual([0, 1, 2, 3, 4, 5]);
  }
});
