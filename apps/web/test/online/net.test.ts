// 连接层单测：起真实 server + 真实 WebSocket（不 mock 网络），验证建房/加入/座位/
// AI 补位/开始/断线重连/token 持久化和筹码守恒。
import { describe, expect, it } from "vitest";
import type { LegalActions } from "@pp/engine";
import { configFromEnv } from "../../../server/src/env";
import { createGameServer } from "../../../server/src/server";
import { OnlineClient } from "../../src/online/net/client";
import { createRoom } from "../../src/online/net/http";
import { memoryStorage, sessionKey } from "../../src/online/net/storage";

interface TestServer {
  base: string;
  wsUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(): Promise<TestServer> {
  const gs = createGameServer({
    ...configFromEnv({}),
    host: "127.0.0.1",
    port: 0,
    actionTimeoutMs: 2_000,
    nextHandDelayMs: 0,
    botThinkScale: 0,
  });
  await gs.app.listen({ host: "127.0.0.1", port: 0 });
  const addr = gs.app.server.address();
  if (typeof addr !== "object" || addr === null) throw new Error("server has no address");
  const base = `http://127.0.0.1:${addr.port}`;
  return { base, wsUrl: `ws://127.0.0.1:${addr.port}/ws`, close: () => gs.close() };
}

async function waitFor<T>(
  fn: () => T | null | undefined | false,
  label: string,
  timeoutMs = 8_000,
): Promise<T> {
  const started = Date.now();
  for (;;) {
    const value = fn();
    if (value !== null && value !== undefined && value !== false) return value as T;
    if (Date.now() - started > timeoutMs) throw new Error(`waitFor timeout: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function pickAction(legal: LegalActions): { type: "check" } | { type: "call" } | { type: "fold" } {
  if (legal.canCheck) return { type: "check" };
  if (legal.callAmount > 0) return { type: "call" };
  return { type: "fold" };
}

/** 自动打保守动作：只在收到新的 Observation（轮到自己）时行动一次，避免重复发送。 */
function autoplay(client: OnlineClient): () => void {
  let lastObs: unknown = null;
  return client.subscribe(() => {
    const view = client.getSnapshot();
    if (view.status !== "online" || !view.obs) return;
    if (view.obs === lastObs) return;
    lastObs = view.obs;
    if (view.obs.legal && view.obs.toAct === view.seat) {
      client.act(pickAction(view.obs.legal), view.obs.handId);
    }
  });
}

function chipsInPlay(client: OnlineClient): number {
  const room = client.getSnapshot().room;
  if (!room) return -1;
  const pot = room.hand?.pot ?? 0;
  return room.seats.reduce((sum, seat) => sum + (seat?.stack ?? 0), 0) + pot;
}

describe("online 连接层", () => {
  it("建房、加入、坐下、加 AI、开始：所有消息通过协议校验并同步到 OnlineView", async () => {
    const server = await startTestServer();
    const hostStore = memoryStorage();
    const guestStore = memoryStorage();
    const stops: (() => void)[] = [];
    try {
      const created = await createRoom(server.base, {
        seats: 6,
        smallBlind: 5,
        bigBlind: 10,
        startStack: 500,
        allowRebuy: false,
      });
      // roomId 在构造时固定；测试里重建两个 client 指向真实房间。
      const h = new OnlineClient({
        roomId: created.roomId,
        name: "房主",
        token: created.hostToken,
        wsUrl: server.wsUrl,
        storage: hostStore,
      });
      const g = new OnlineClient({
        roomId: created.roomId,
        name: "客人",
        wsUrl: server.wsUrl,
        storage: guestStore,
      });
      h.start();
      g.start();
      await waitFor(() => h.getSnapshot().status === "online", "host online");
      await waitFor(() => g.getSnapshot().status === "online", "guest online");

      const hostView = h.getSnapshot();
      expect(hostView.playerId).not.toBeNull();
      expect(hostView.room?.hostId).toBe(hostView.playerId);
      expect(hostView.room?.status).toBe("lobby");
      expect(hostStore.getItem(sessionKey(created.roomId))).toBeTruthy();

      expect(h.sit(0)).toBe(true);
      expect(g.sit(1)).toBe(true);
      await waitFor(
        () => h.getSnapshot().room?.seats[1]?.name === "客人",
        "guest seated in snapshot",
      );

      expect(h.addBot("rock", "easy")).toBe(true);
      expect(h.addBot("fish", "normal")).toBe(true);
      await waitFor(
        () => h.getSnapshot().room?.seats.filter((s) => s?.kind === "bot").length === 2,
        "two bots seated",
      );
      expect(h.getSnapshot().room?.seats[2]?.style).toBe("rock");
      expect(h.getSnapshot().room?.seats[3]?.difficulty).toBe("normal");

      // 非法消息在本地就被 schema 拦住，不会发到服务器
      expect(h.send({ type: "sit", seat: 99 })).toBe(false);
      expect(h.getSnapshot().error?.code).toBe("bad-message");

      expect(h.startGame()).toBe(true);
      const started = await waitFor(() => {
        const view = h.getSnapshot();
        return view.room?.hand && view.obs?.holeCards ? view : null;
      }, "hand started");
      expect(started.obs?.seat).toBe(0);
      expect(started.obs?.holeCards).toHaveLength(2);
      // 自己只能拿到自己的底牌：Observation 里没有别人的 holeCards 字段
      expect(Object.keys(started.obs ?? {})).not.toContain("opponentHoleCards");

      stops.push(autoplay(h), autoplay(g));
      await waitFor(
        () => (h.getSnapshot().obs?.handId ?? 0) >= 2,
        "first hand finished and next started",
      );
      expect(chipsInPlay(h)).toBe(500 * 4);
      expect(chipsInPlay(g)).toBe(500 * 4);

      // 断线 → 自动重连 → 找回原座位和身份
      const before = h.getSnapshot();
      h.dropForTest();
      await waitFor(() => h.getSnapshot().status === "reconnecting", "host reconnecting");
      const after = await waitFor(
        () => (h.getSnapshot().status === "online" ? h.getSnapshot() : null),
        "host reconnected",
      );
      expect(after.playerId).toBe(before.playerId);
      expect(after.seat).toBe(0);
      expect(after.room?.seats[0]?.name).toBe("房主");

      h.close();
      g.close();
      expect(h.getSnapshot().status).toBe("closed");
    } finally {
      for (const stop of stops) stop();
      await server.close();
    }
  }, 30_000);

  it("localStorage 里的 sessionToken 能跨连接找回同一玩家", async () => {
    const server = await startTestServer();
    const store = memoryStorage();
    let first: OnlineClient | null = null;
    let second: OnlineClient | null = null;
    try {
      const created = await createRoom(server.base, {
        seats: 6,
        smallBlind: 1,
        bigBlind: 2,
        startStack: 200,
        allowRebuy: true,
      });
      first = new OnlineClient({
        roomId: created.roomId,
        name: "阿旺",
        token: created.hostToken,
        wsUrl: server.wsUrl,
        storage: store,
      });
      first.start();
      await waitFor(() => first!.getSnapshot().status === "online", "first online");
      first.sit(3);
      await waitFor(() => first!.getSnapshot().seat === 3, "seated at 3");
      const playerId = first.getSnapshot().playerId;
      const token = store.getItem(sessionKey(created.roomId));
      expect(token).not.toBeNull();

      // 模拟刷新页面：旧连接关掉，新 client 只靠 localStorage 的 token 重连
      first.close();
      second = new OnlineClient({
        roomId: created.roomId,
        wsUrl: server.wsUrl,
        storage: store,
      });
      second.start();
      const restored = await waitFor(
        () => (second!.getSnapshot().status === "online" ? second!.getSnapshot() : null),
        "token restored",
      );
      expect(restored.playerId).toBe(playerId);
      expect(restored.seat).toBe(3);
      expect(restored.room?.seats[3]?.name).toBe("阿旺");
    } finally {
      first?.close();
      second?.close();
      await server.close();
    }
  }, 20_000);
});

describe("online 重连状态机", () => {
  it("连续多次连不上服务器后恢复：状态回到 online，并拿到最新快照和自己的 Observation", async () => {
    const server = await startTestServer();
    const hostStore = memoryStorage();
    const guestStore = memoryStorage();
    const RealWebSocket = globalThis.WebSocket;
    const flaky = { failures: 0, attempts: 0 };
    // 前 N 次 new WebSocket 直接抛错，模拟服务器暂时不可达；之后恢复正常。
    const FlakyWebSocket = function (this: unknown, url: string): WebSocket {
      flaky.attempts += 1;
      if (flaky.failures > 0) {
        flaky.failures -= 1;
        throw new Error("simulated network down");
      }
      return new RealWebSocket(url);
    } as unknown as new (url: string) => WebSocket;

    let host: OnlineClient | null = null;
    let guest: OnlineClient | null = null;
    try {
      const created = await createRoom(server.base, {
        seats: 6,
        smallBlind: 5,
        bigBlind: 10,
        startStack: 1_000,
        allowRebuy: false,
      });
      host = new OnlineClient({
        roomId: created.roomId,
        name: "房主",
        token: created.hostToken,
        wsUrl: server.wsUrl,
        storage: hostStore,
        WebSocketImpl: FlakyWebSocket,
      });
      guest = new OnlineClient({
        roomId: created.roomId,
        name: "客人",
        wsUrl: server.wsUrl,
        storage: guestStore,
      });
      host.start();
      guest.start();
      await waitFor(() => host!.getSnapshot().status === "online", "host online");
      await waitFor(() => guest!.getSnapshot().status === "online", "guest online");
      host.sit(0);
      guest.sit(1);
      host.addBot("rock", "easy");
      host.addBot("fish", "normal");
      await waitFor(
        () => host!.getSnapshot().room?.seats.filter((s) => s?.kind === "bot").length === 2,
        "bots seated",
      );
      host.startGame();
      const before = await waitFor(() => {
        const view = host!.getSnapshot();
        return view.obs?.holeCards ? view : null;
      }, "host has observation");
      expect(before.room?.reconnectGraceMs).toBe(60_000);

      const statuses: string[] = [];
      const unsubscribe = host.subscribe(() => {
        statuses.push(host!.getSnapshot().status);
      });

      // 断线后连续 3 次“服务器不可达”，再恢复
      flaky.failures = 3;
      host.dropForTest();
      await waitFor(
        () => host!.getSnapshot().status === "reconnecting",
        "reconnecting",
        5_000,
      );
      await waitFor(() => flaky.failures === 0, "three failed attempts", 10_000);
      flaky.failures = 0;
      const after = await waitFor(
        () => (host!.getSnapshot().status === "online" ? host!.getSnapshot() : null),
        "recovered",
        20_000,
      );
      unsubscribe();

      expect(after.playerId).toBe(before.playerId);
      expect(after.seat).toBe(0);
      expect(after.room).not.toBeNull();
      expect(after.room?.reconnectGraceMs).toBe(60_000);
      expect(after.obs).not.toBeNull();
      expect(after.obs!.handId).toBeGreaterThanOrEqual(before.obs!.handId);
      // 重连期间横幅只由 status 推导：不允许在没有 join 成功时回到 connecting。
      expect(statuses).not.toContain("connecting");
      expect(statuses).toContain("reconnecting");
    } finally {
      host?.close();
      guest?.close();
      await server.close();
    }
  }, 40_000);
});
