// 测试工具：真实启动服务器 + 真实 ws 客户端（不 mock 网络层）。
import { WebSocket } from "ws";
import type { ClientMessage as CMsg, ServerMessage as SMsg } from "@pp/protocol";
import { createGameServer, type GameServer } from "../src/server";
import { configFromEnv, type ServerConfig } from "../src/env";
import { ManualClock } from "../src/clock";

export interface TestServer {
  gs: GameServer;
  url: string;
  wsUrl: string;
  clock: ManualClock | null;
  close(): Promise<void>;
}

export async function startServer(
  overrides: Partial<ServerConfig> = {},
  opts: { manualClock?: boolean } = {},
): Promise<TestServer> {
  const config: ServerConfig = {
    ...configFromEnv({}),
    host: "127.0.0.1",
    port: 0,
    nextHandDelayMs: 0,
    botThinkScale: 0,
    ...overrides,
  };
  const clock = opts.manualClock ? new ManualClock() : null;
  const gs = createGameServer(config, clock ? { clock } : {});
  await gs.app.listen({ host: "127.0.0.1", port: 0 });
  const addr = gs.app.server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    gs,
    url: `http://127.0.0.1:${port}`,
    wsUrl: `ws://127.0.0.1:${port}/ws`,
    clock,
    async close() {
      await gs.close();
    },
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 轮到时的保守合法动作：能过牌就过牌，否则跟注；都不行就弃牌 */
export function pickAction(la: {
  canCheck: boolean;
  callAmount: number;
}): { type: "check" } | { type: "call" } | { type: "fold" } {
  if (la.canCheck) return { type: "check" };
  if (la.callAmount > 0) return { type: "call" };
  return { type: "fold" };
}

export class TestClient {
  ws!: WebSocket;
  readonly msgs: SMsg[] = [];
  readonly errors: Extract<SMsg, { type: "error" }>[] = [];
  playerId: string | null = null;
  sessionToken: string | null = null;
  seat: number | null = null;
  /** 收到轮到我的 turn 就自动出保守动作 */
  autoPlay = false;
  /** 房间允许补码且我筹码归零时自动 rebuy 到上限（下一手必回桌，不靠运气） */
  autoRebuy = true;
  private rebuySentAtZero = false;
  private turnSeen = 0;
  private turnActed = 0;
  private waiters: {
    pred: (m: SMsg) => boolean;
    res: (m: SMsg) => void;
    timer: NodeJS.Timeout;
  }[] = [];

  static async connect(wsUrl: string): Promise<TestClient> {
    const c = new TestClient();
    c.ws = new WebSocket(wsUrl);
    c.ws.on("message", (d) => c.onMsg(JSON.parse(d.toString()) as SMsg));
    await new Promise<void>((res, rej) => {
      c.ws.once("open", () => res());
      c.ws.once("error", rej);
    });
    return c;
  }

  private onMsg(m: SMsg): void {
    this.msgs.push(m);
    if (m.type === "error") this.errors.push(m);
    if (m.type === "joined") {
      this.playerId = m.playerId;
      this.sessionToken = m.sessionToken;
      this.seat = m.seat;
    }
    // 座位以房间快照/obs 为准：入座、被让出、重连都能跟上
    if (m.type === "obs") this.seat = m.seat;
    if (m.type === "room" && this.playerId) {
      const i = m.snapshot.seats.findIndex((s) => s?.playerId === this.playerId);
      this.seat = i === -1 ? null : i;
      // 自动补码：只在两手之间（hand === null）发，all-in 归 0 时等这手打完；
      // rebuySentAtZero 去重——快照先到、补码未到账期间不会重复发（重复会被 rebuy-cap 拒）
      const me = i === -1 ? null : m.snapshot.seats[i];
      if (me && me.stack > 0) this.rebuySentAtZero = false;
      if (
        this.autoRebuy &&
        me &&
        me.stack === 0 &&
        m.snapshot.hand === null &&
        m.snapshot.config.allowRebuy &&
        !this.rebuySentAtZero
      ) {
        this.rebuySentAtZero = true;
        const cap = m.snapshot.config.maxStack;
        this.send({ type: "rebuy", amount: cap > 0 ? cap : m.snapshot.config.startStack });
      }
    }
    if (m.type === "turn" && m.seat !== null && m.seat === this.seat) {
      this.turnSeen++;
      if (this.autoPlay) this.actNow();
    }
    for (const w of [...this.waiters]) {
      if (w.pred(m)) {
        clearTimeout(w.timer);
        this.waiters.splice(this.waiters.indexOf(w), 1);
        w.res(m);
      }
    }
  }

  private actNow(): void {
    if (this.turnActed >= this.turnSeen) return;
    const obs = this.lastObs();
    const legal = obs?.observation.legal;
    if (!legal || obs!.observation.toAct !== this.seat) return;
    this.turnActed = this.turnSeen;
    this.send({
      type: "action",
      action: pickAction(legal),
      handId: obs!.observation.handId,
    });
  }

  send(m: CMsg): void {
    this.ws.send(JSON.stringify(m));
  }

  lastObs(): Extract<SMsg, { type: "obs" }> | undefined {
    for (let i = this.msgs.length - 1; i >= 0; i--) {
      const m = this.msgs[i]!;
      if (m.type === "obs") return m;
    }
    return undefined;
  }

  lastRoom(): Extract<SMsg, { type: "room" }> | undefined {
    for (let i = this.msgs.length - 1; i >= 0; i--) {
      const m = this.msgs[i]!;
      if (m.type === "room") return m;
    }
    return undefined;
  }

  /** 等一条「之后到达」的匹配消息（不看积压，避免重复命中旧消息） */
  waitNext(pred: (m: SMsg) => boolean, timeoutMs = 10_000): Promise<SMsg> {
    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w.timer !== timer);
        rej(new Error("waitNext timeout"));
      }, timeoutMs);
      this.waiters.push({ pred, res, timer });
    });
  }

  async join(
    roomId: string,
    name?: string,
    token?: string,
  ): Promise<SMsg> {
    const p = this.waitNext((m) => m.type === "joined" || m.type === "error");
    this.send({ type: "join", roomId, name, token });
    return p;
  }

  close(): void {
    this.ws.close();
  }
  terminate(): void {
    this.ws.terminate();
  }
}

export interface RoomHandle {
  roomId: string;
  hostToken: string;
}

export async function createRoom(
  url: string,
  body: Record<string, unknown>,
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${url}/api/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

export const defaultRoomBody = {
  seats: 6,
  smallBlind: 5,
  bigBlind: 10,
  startStack: 1000,
  allowRebuy: false,
};
