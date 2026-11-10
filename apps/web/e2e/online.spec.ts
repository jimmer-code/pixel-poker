// 联机 e2e：真实起 apps/server（Playwright webServer），两个浏览器上下文分别当房主和客人。
// 覆盖：建房 → 邀请链接 → 大厅选座 → 加 AI → 开始 → 双方各打 3 手 → 客人断网 10 秒重连
// → 回原座位继续 → 房主踢人。并断言控制台无（非网络层）报错、筹码守恒。
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

const SHOTS = path.resolve("e2e/screenshots/online");
fs.mkdirSync(SHOTS, { recursive: true });

interface DebugView {
  status: string;
  playerId: string | null;
  seat: number | null;
  room: {
    status: string;
    hostId: string | null;
    hand: { handId: number; pot: number; toAct: number | null } | null;
    seats: ({ stack: number; playerId: string; name: string; connected: boolean } | null)[];
  } | null;
  obs: { handId: number; seat: number; toAct: number | null; legal: unknown } | null;
  joinError: string | null;
  fatal: { kind: string; message: string } | null;
  error: { code: string; message: string } | null;
  turn: { seat: number | null; deadlineMs: number | null; receivedAt: number } | null;
}

const getView = (page: Page): Promise<DebugView | null> =>
  page.evaluate(
    () => (window as unknown as { __ppOnline?: DebugView }).__ppOnline ?? null,
  );

async function waitView(
  page: Page,
  label: string,
  predicate: (view: DebugView) => boolean,
  timeoutMs = 20_000,
): Promise<DebugView> {
  const started = Date.now();
  let last: DebugView | null = null;
  for (;;) {
    const view = await getView(page);
    if (view) last = view;
    if (view && predicate(view)) return view;
    if (Date.now() - started > timeoutMs) {
      const body = await page.evaluate(() => document.body.innerText.slice(0, 300));
      throw new Error(`等待超时：${label}；最后视图 ${JSON.stringify(last)}；页面文本 ${body}`);
    }
    await page.waitForTimeout(100);
  }
}

function chipsInPlay(view: DebugView): number {
  const seats = view.room?.seats ?? [];
  return (
    seats.reduce((sum, seat) => sum + (seat?.stack ?? 0), 0) +
    (view.room?.hand?.pot ?? 0)
  );
}

function watchConsole(page: Page, sink: string[], who: string): void {
  page.on("console", (message) => {
    if (message.type() === "error") sink.push(`${who}: ${message.text()}`);
  });
  page.on("pageerror", (error) => sink.push(`${who} pageerror: ${error.message}`));
}

/** 断网/重连时浏览器必然打印的网络层错误，其余 console error 一律不允许。 */
function unexpectedErrors(errors: string[]): string[] {
  return errors.filter(
    (text) =>
      !(
        /WebSocket connection|ERR_INTERNET_DISCONNECTED|Failed to load resource|WebSocket is closed before the connection is established|net::ERR/i.test(
          text,
        )
      ),
  );
}

interface CreateOptions {
  name: string;
  sb?: number;
  bb?: number;
  stack?: number;
  timeout?: number;
}

async function fillCreateForm(host: Page, opts: CreateOptions): Promise<void> {
  await host.goto("/");
  await host.getByTestId("open-online").click();
  await host.getByTestId("online-create-name").fill(opts.name);
  await host.getByTestId("online-create-sb").fill(String(opts.sb ?? 5));
  await host.getByTestId("online-create-bb").fill(String(opts.bb ?? 10));
  await host.getByTestId("online-create-stack").fill(String(opts.stack ?? 1000));
  await host.getByTestId("online-create-timeout").selectOption(String(opts.timeout ?? 30));
}

async function submitCreate(host: Page): Promise<{ link: string; roomId: string }> {
  await host.getByTestId("online-create-submit").click();
  await expect(host.getByTestId("online-created")).toBeVisible({ timeout: 15_000 });
  const link = await host.getByTestId("online-invite-link").inputValue();
  const roomId = new URL(link).searchParams.get("room");
  expect(roomId).toBeTruthy();
  return { link, roomId: roomId! };
}

async function enterAsHost(host: Page): Promise<void> {
  await host.getByTestId("online-enter-room").click();
  await expect(host.getByTestId("online-lobby")).toBeVisible({ timeout: 15_000 });
}

async function joinAsGuest(guest: Page, link: string, name: string): Promise<void> {
  await guest.goto(link);
  await expect(guest.getByTestId("online-join-screen")).toBeVisible({ timeout: 15_000 });
  await guest.getByTestId("online-name").fill(name);
  await guest.getByTestId("online-join").click();
  await expect(guest.getByTestId("online-lobby")).toBeVisible({ timeout: 15_000 });
}

async function seatBoth(host: Page, guest: Page): Promise<void> {
  await host.getByTestId("seat-sit-0").click();
  await guest.getByTestId("seat-sit-1").click();
  await expect(host.getByTestId("online-seat-0")).toHaveAttribute("data-kind", "human");
  await expect(host.getByTestId("online-seat-1")).toHaveAttribute("data-kind", "human");
  await expect(host.getByTestId("online-start")).toBeEnabled({ timeout: 10_000 });
}

async function addBots(host: Page, count: number, style = "novice", difficulty = "easy"): Promise<void> {
  await host.getByTestId("online-bot-style").selectOption(style);
  await host.getByTestId("online-bot-difficulty").selectOption(difficulty);
  const current = await host.locator('[data-testid^="online-seat-"][data-kind="bot"]').count();
  for (let i = 1; i <= count; i++) {
    await host.getByTestId("online-add-bot").click();
    await expect(host.locator('[data-testid^="online-seat-"][data-kind="bot"]')).toHaveCount(
      current + i,
      { timeout: 10_000 },
    );
  }
}

async function startGame(host: Page, guest: Page): Promise<void> {
  await host.getByTestId("online-start").click();
  await expect(host.getByTestId("online-table")).toBeVisible({ timeout: 15_000 });
  await expect(guest.getByTestId("online-table")).toBeVisible({ timeout: 15_000 });
}

/** 轮流点「跟注/过牌」，直到每个目标手数都亲手行动过。 */
async function playHands(page: Page, targetHand: number, timeoutMs = 120_000): Promise<number[]> {
  const acted = new Set<number>();
  const started = Date.now();
  let last: DebugView | null = null;
  while (Date.now() - started < timeoutMs) {
    const view = await getView(page);
    if (view) last = view;
    if (!view) {
      await page.waitForTimeout(100);
      continue;
    }
    const handId = view.room?.hand?.handId ?? view.obs?.handId ?? 0;
    if (view.obs && view.obs.legal && view.obs.toAct === view.seat) {
      const call = page.getByTestId("btn-call");
      try {
        if (await call.isEnabled()) {
          await call.click({ timeout: 2_000 });
          acted.add(view.obs.handId);
        }
      } catch {
        // 手已经结束/按钮禁用，下一轮再看
      }
    }
    if (handId >= targetHand && acted.size >= targetHand) return [...acted];
    await page.waitForTimeout(120);
  }
  throw new Error(
    `打牌超时：目标 ${targetHand} 手，实际完成 ${acted.size} 手；最后视图 ${JSON.stringify(last)}`,
  );
}


/** 一直点「跟注/过牌」直到条件满足（用于踢人后把当前手打完，让座位清空）。 */
async function playUntil(
  page: Page,
  label: string,
  done: (view: DebugView) => boolean,
  timeoutMs = 90_000,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const view = await getView(page);
    if (view && done(view)) return;
    if (view?.obs && view.obs.legal && view.obs.toAct === view.seat) {
      const call = page.getByTestId("btn-call");
      try {
        if (await call.isEnabled()) await call.click({ timeout: 2_000 });
      } catch {
        // 动作已过期，下一轮再看
      }
    }
    await page.waitForTimeout(120);
  }
  throw new Error(`等待超时：${label}`);
}

async function openPages(
  browser: Browser,
  viewport: { width: number; height: number },
  errors?: string[],
): Promise<{ host: Page; guest: Page; hostContext: BrowserContext; guestContext: BrowserContext }> {
  const hostContext = await browser.newContext({ viewport });
  const guestContext = await browser.newContext({ viewport });
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  if (errors) {
    watchConsole(host, errors, "host");
    watchConsole(guest, errors, "guest");
  }
  return { host, guest, hostContext, guestContext };
}

test("联机全流程：建房/加入/3 手/断网重连/踢人，控制台干净且筹码守恒", async ({ browser }) => {
  const errors: string[] = [];
  const { host, guest, hostContext, guestContext } = await openPages(
    browser,
    { width: 1280, height: 800 },
    errors,
  );
  try {
    await fillCreateForm(host, { name: "房主阿旺", stack: 100_000 });
    const { link } = await submitCreate(host);
    await enterAsHost(host);
    await joinAsGuest(guest, link, "客人小明");

    await seatBoth(host, guest);
    await addBots(host, 3, "novice", "easy");
    await startGame(host, guest);

    // 两人同时自动点按钮，AI 自己打。每人至少亲手参与 3 手。
    const [hostActed, guestActed] = await Promise.all([
      playHands(host, 3),
      playHands(guest, 3),
    ]);
    expect(hostActed.length).toBeGreaterThanOrEqual(3);
    expect(guestActed.length).toBeGreaterThanOrEqual(3);

    const hostAfter = await waitView(host, "3 手后仍在牌桌", (v) => v.room !== null);
    const guestAfter = await getView(guest);
    expect(hostAfter.room?.hand?.handId ?? 0).toBeGreaterThanOrEqual(3);
    expect(hostAfter.room?.status).toBe("running");
    // 5 人 × 100000 筹码：所有座位筹码 + 底池恒等于初始总和（人不会在这几手里破产）
    expect(chipsInPlay(hostAfter)).toBe(500_000);
    expect(guestAfter && chipsInPlay(guestAfter)).toBe(500_000);

    // 客人断网 10 秒：先断 socket 再离线，确保服务器立刻判定掉线（Chromium 的离线模拟
    // 不一定会主动关闭已建立的 WebSocket）。
    await guest.evaluate(() => {
      (window as unknown as { __ppOnlineDebug?: { drop: () => void } }).__ppOnlineDebug?.drop();
    });
    await guestContext.setOffline(true);
    await waitView(host, "房主看到客人掉线", (v) => v.room?.seats?.[1]?.connected === false, 15_000);
    await expect(host.getByTestId("online-seat-status-1")).toContainText("重连中");
    await expect(guest.getByTestId("online-reconnect-banner")).toBeVisible({ timeout: 15_000 });

    await host.waitForTimeout(10_000);
    await guestContext.setOffline(false);

    await expect(guest.getByTestId("online-reconnect-banner")).toHaveCount(0, { timeout: 25_000 });
    const reconnected = await waitView(guest, "客人重连成功", (v) => v.status === "online");
    expect(reconnected.seat).toBe(1);
    expect(reconnected.room?.seats?.[1]?.connected).toBe(true);
    await waitView(host, "房主看到客人回来", (v) => v.room?.seats?.[1]?.connected === true);
    expect(chipsInPlay(reconnected)).toBe(500_000);

    // 回到原座位继续打一手
    let hostMore: number[] = [];
    try {
      [hostMore] = await Promise.all([playHands(host, 4), playHands(guest, 4)]);
    } catch (error) {
      console.log("HOST_VIEW", JSON.stringify(await getView(host)));
      console.log("GUEST_VIEW", JSON.stringify(await getView(guest)));
      console.log("HOST_TEXT", await host.evaluate(() => document.body.innerText.slice(0, 200)));
      console.log("GUEST_TEXT", await guest.evaluate(() => document.body.innerText.slice(0, 200)));
      throw error;
    }
    expect(hostMore.length).toBeGreaterThanOrEqual(4);

    // 房主踢人
    await host.getByTestId("seat-kick-1").click();
    await expect(guest.getByTestId("online-notice")).toHaveAttribute("data-kind", "kicked", {
      timeout: 15_000,
    });
    await playUntil(
      host,
      "踢人后座位清空",
      (view) => view.room?.seats?.[1] === null,
      90_000,
    );
    await expect(host.getByTestId("online-seat-1")).toHaveAttribute("data-kind", "empty");

    expect(unexpectedErrors(errors)).toEqual([]);
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});

test("房主加 GTO AI：难度下拉禁用，GTO 以 AI 身份入座", async ({ browser }) => {
  const errors: string[] = [];
  const { host, guest, hostContext, guestContext } = await openPages(
    browser,
    { width: 1280, height: 800 },
    errors,
  );
  try {
    await fillCreateForm(host, { name: "房主阿旺" });
    await submitCreate(host);
    await enterAsHost(host);

    await host.getByTestId("online-bot-style").selectOption("gto");
    // GTO 没有难度档：选 GTO 时难度下拉禁用，座位状态也不显示难度。
    await expect(host.getByTestId("online-bot-difficulty")).toBeDisabled();
    await host.getByTestId("online-add-bot").click();

    const botSeat = host.locator('[data-testid^="online-seat-"][data-kind="bot"]');
    await expect(botSeat).toHaveCount(1, { timeout: 10_000 });
    await expect(botSeat).toContainText("GTO·");
    await expect(botSeat).toContainText("AI · GTO");
    await expect(botSeat).not.toContainText("普通");
    await expect(host.getByTestId("online-add-bot")).toBeEnabled();

    expect(unexpectedErrors(errors)).toEqual([]);
  } finally {
    await hostContext.close();
    await guestContext.close();
  }
});

test("三档尺寸截图：建房页/大厅/轮到自己/对手掉线重连", async ({ browser }) => {
  test.setTimeout(240_000);
  const sizes = [
    { name: "1280x800", width: 1280, height: 800 },
    { name: "375x812", width: 375, height: 812 },
    { name: "884x1000", width: 884, height: 1000 },
  ];

  for (const size of sizes) {
    const { host, guest, hostContext, guestContext } = await openPages(browser, {
      width: size.width,
      height: size.height,
    });
    try {
      // 建房页
      await fillCreateForm(host, { name: "房主阿旺" });
      await host.waitForTimeout(200);
      await host.screenshot({ path: path.join(SHOTS, `${size.name}-create.png`) });

      const { link } = await submitCreate(host);
      await enterAsHost(host);
      await joinAsGuest(guest, link, "客人小明");
      await seatBoth(host, guest);
      await addBots(host, 2, "fish", "normal");
      await host.waitForTimeout(500);
      await host.screenshot({ path: path.join(SHOTS, `${size.name}-lobby.png`) });

      // 第三个 AI → 开始 → 等房主行动
      await addBots(host, 1, "rock", "hard");
      await startGame(host, guest);
      await waitView(host, "房主轮到自己", (v) => v.obs?.legal != null && v.obs.toAct === 0, 60_000);
      await host.waitForTimeout(800);
      await host.screenshot({ path: path.join(SHOTS, `${size.name}-table-turn.png`) });

      // 对手掉线重连中
      await guest.evaluate(() => {
        (window as unknown as { __ppOnlineDebug?: { drop: () => void } }).__ppOnlineDebug?.drop();
      });
      await guestContext.setOffline(true);
      await waitView(host, "截图：客人掉线", (v) => v.room?.seats?.[1]?.connected === false, 20_000);
      await host.waitForTimeout(1200);
      await host.screenshot({ path: path.join(SHOTS, `${size.name}-opponent-reconnect.png`) });
    } finally {
      await guestContext.close();
      await hostContext.close();
    }
  }
});
