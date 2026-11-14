// GTO Bot 上桌测试（T-20）：
// - 工厂能建真 GTO Bot；add-bot style:"gto" 协议校验通过；
// - GTO Bot 入座打 20 手：异步路径无非法动作、无卡死、onHandStart 预热被调用；
// - 思考超时走同步 decide 兜底；
// - Bot 思考期间玩家暂停/断开/房间销毁不崩，迟到的结果被丢弃；
// - 两个 GTO Bot 同桌时异步决策（L3 求解在其中跑）经共享信号量串行。
//
// 直接用 RoomManager + ManualClock 驱动（不走 WS），异步 Bot 路径可控可断言。
import { describe, expect, it } from "vitest";
import { ManualClock } from "../src/clock";
import { RoomManager } from "../src/manager";
import { Semaphore } from "../src/bots/slots";
import { createBot, createServerBotRuntime } from "../src/bots/factory";
import type { BotFactory, Player, Room, RoomIO } from "../src/room";
import { createGtoBot, isLegalAction, type AdvisorLike, type Bot, type BotDecision } from "@pp/bots";
import { createAdvisor, type Advice, type SolverLike } from "@pp/advisor";
import { FULL_DECK, seededRng, type Card } from "@pp/evaluator";
import {
  clientMessageSchema,
  type ClientMessage,
  type RoomConfig,
  type ServerMessage,
} from "@pp/protocol";
import {
  applyAction,
  createTable,
  observe,
  sitDown,
  startHand,
  type Observation,
  type TableState,
} from "@pp/engine";

const ROOM_CONFIG: RoomConfig = {
  seats: 6,
  smallBlind: 5,
  bigBlind: 10,
  startStack: 10_000,
  actionTimeoutMs: 200,
  allowRebuy: false,
  maxStack: 10_000,
};

function makeIo(): RoomIO & { msgs: ServerMessage[]; disconnected: number[] } {
  return {
    msgs: [],
    disconnected: [],
    sendTo(_p: string, m: ServerMessage) {
      this.msgs.push(m);
    },
    broadcast(m: ServerMessage) {
      this.msgs.push(m);
    },
    disconnect(c: number) {
      this.disconnected.push(c);
    },
  };
}

interface Fixture {
  clock: ManualClock;
  room: Room;
  host: Player;
  styles: string[];
}

function makeRoom(opts: {
  botFactory: BotFactory;
  thinkLimitMs?: number;
  slots?: Semaphore;
}): Fixture {
  const clock = new ManualClock();
  const io = makeIo();
  const styles: string[] = [];
  const botFactory: BotFactory = (style, difficulty) => {
    styles.push(style);
    return opts.botFactory(style, difficulty);
  };
  const manager = new RoomManager(
    clock,
    () => io,
    seededRng(42),
    {
      reconnectGraceMs: 60_000,
      roomIdleMs: 3_600_000,
      nextHandDelayMs: 0,
      botThinkScale: 0,
      botThinkLimitMs: opts.thinkLimitMs ?? 500,
      thinkSlots: opts.slots ?? new Semaphore(1),
    },
    botFactory,
    10,
  );
  const { room, hostToken } = manager.createRoom(ROOM_CONFIG);
  const host = room.join("host", hostToken);
  room.attach(host, 1);
  return { clock, room, host, styles };
}

const SERVER_BTN = 0;
const SERVER_SB = 1;
const SERVER_BB = 2;
const SERVER_DEAL_ORDER = [1, 2, 3, 4, 5, 0];

function serverDeck(holes: Record<number, [Card, Card]>, board: Card[]): Card[] {
  const used = new Set<Card>(board);
  const deck: (Card | null)[] = new Array(52).fill(null);
  for (const [seat, cards] of Object.entries(holes)) {
    const offset = SERVER_DEAL_ORDER.indexOf(Number(seat));
    deck[offset] = cards[0];
    deck[6 + offset] = cards[1];
    used.add(cards[0]);
    used.add(cards[1]);
  }
  board.forEach((card, i) => { deck[12 + i] = card; });
  const rest = FULL_DECK.filter((card) => !used.has(card));
  let next = 0;
  for (let i = 0; i < deck.length; i++) if (deck[i] === null) deck[i] = rest[next++]!;
  return deck as Card[];
}

function serverOneTwoFlop(): Observation {
  let s: TableState = createTable({ maxSeats: 6, smallBlind: 1, bigBlind: 2 });
  for (let seat = 0; seat < 6; seat++) {
    s = sitDown(s, seat, { playerId: `server-${seat}`, name: `Server ${seat}`, stack: 200 });
  }
  s = startHand(s, seededRng(37), {
    deck: serverDeck({ [SERVER_BTN]: ["As", "Qs"], [SERVER_BB]: ["9h", "9d"] }, ["Ah", "Kd", "2c"]),
  });
  s = applyAction(s, 3, { type: "fold" });
  s = applyAction(s, 4, { type: "fold" });
  s = applyAction(s, 5, { type: "fold" });
  s = applyAction(s, SERVER_BTN, { type: "raise", to: 5 });
  s = applyAction(s, SERVER_SB, { type: "fold" });
  s = applyAction(s, SERVER_BB, { type: "call" });
  s = applyAction(s, SERVER_BB, { type: "check" });
  return observe(s, SERVER_BTN);
}

const tick = () => new Promise<void>((r) => setImmediate(r));

/** 推进时钟 + 让出事件循环，直到达到目标手数；返回实际手数。 */
async function drive(
  room: Room,
  clock: ManualClock,
  untilHand: number,
  stepMs = 100,
  maxIters = 60_000,
): Promise<number> {
  let stall = 0;
  let last = room.tableState.handId;
  for (let i = 0; i < maxIters && room.tableState.handId < untilHand; i++) {
    clock.advance(stepMs);
    await tick();
    const id = room.tableState.handId;
    if (id !== last) {
      last = id;
      stall = 0;
    } else if (++stall > 5_000) {
      break;
    }
  }
  return room.tableState.handId;
}

const send = (host: Player, room: Room, msg: ClientMessage) => room.handle(host, msg);

// ── 工厂与协议 ────────────────────────────────────────────────

describe("GTO Bot 创建", () => {
  it("add-bot style:gto 通过协议校验；工厂产出带 decideAsync/onHandStart 的 GtoBot", () => {
    const parsed = clientMessageSchema.safeParse({ type: "add-bot", style: "gto" });
    expect(parsed.success).toBe(true);
    const bot = createBot("gto", "normal") as Bot & {
      decideAsync?: unknown;
      onHandStart?: unknown;
    };
    expect(bot.kind).toBe("gto");
    expect(typeof bot.decideAsync).toBe("function");
    expect(typeof bot.onHandStart).toBe("function");
  });

  it("联机 runtime 的 1/2 盲注 GTO Bot 能命中翻牌解库", async () => {
    const seen: Advice[] = [];
    const runtime = createServerBotRuntime({
      solverMode: "off",
      solverConcurrency: 1,
      solverWorkerMemoryMb: 256,
      solverWorkerTimeoutMs: 1_000,
      onAdvice: (advice) => seen.push(advice),
    });
    try {
      const bot = runtime.createBot("round4-online", "gto", "normal");
      const decision = await (
        bot as Bot & {
          decideAsync: (obs: Observation, rng: ReturnType<typeof seededRng>) => Promise<BotDecision>;
        }
      ).decideAsync(serverOneTwoFlop(), seededRng(11));
      expect(seen.some((advice) => advice.layer === "L2" && advice.scenarioId === "srp-btn-vs-bb")).toBe(true);
      expect(isLegalAction(decision.action, serverOneTwoFlop().legal!)).toBe(true);
    } finally {
      await runtime.close();
    }
  });
});

// ── 20 手对局 ────────────────────────────────────────────────

describe("GTO Bot 入座对局", () => {
  it("两个 GTO Bot + 1 真人打 20 手：无非法动作、无卡死、每手都调用了预热", async () => {
    let illegal = 0;
    let prewarmCalls = 0;
    // 真 advisor + 假求解器（瞬时返回固定解树）：L1/L2/L3/L4 各层都会走到，
    // 求解本身零成本，20 手在毫秒级跑完。
    const advisor = createAdvisor({
      solveLibOptions: { lib: "sample" },
      solver: instantSolver(),
      limits: { equityIterations: 50 },
    });
    const origPrewarm = advisor.prewarm.bind(advisor);
    advisor.prewarm = (obs) => {
      prewarmCalls++;
      origPrewarm(obs);
    };
    const botFactory: BotFactory = () => {
      const inner = createGtoBot({ advisor });
      const origAsync = inner.decideAsync.bind(inner);
      inner.decideAsync = async (obs, rng) => {
        const d = await origAsync(obs, rng);
        if (!isLegalAction(d.action, obs.legal!)) illegal++;
        return d;
      };
      return inner;
    };
    const { room, host, clock, styles } = makeRoom({ botFactory });
    send(host, room, { type: "sit", seat: 0 });
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 1 });
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 2 });
    expect(styles).toEqual(["gto", "gto"]);
    send(host, room, { type: "start" });

    const hands = await drive(room, clock, 20);
    expect(hands).toBeGreaterThanOrEqual(20);
    expect(illegal).toBe(0);
    expect(prewarmCalls).toBeGreaterThanOrEqual(20); // 每手两个 Bot 各一次
  });
});

// ── 超时兜底 ────────────────────────────────────────────────

describe("思考超时兜底", () => {
  it("decideAsync 永不返回 → 到 thinkLimitMs 用同步 decide 出手，牌局继续", async () => {
    let syncDecides = 0;
    const hangingAdvisor: AdvisorLike = {
      advise: () => new Promise<Advice>(() => {}), // 永不返回
    };
    const botFactory: BotFactory = () => {
      const inner = createGtoBot({ advisor: hangingAdvisor });
      const origDecide = inner.decide.bind(inner);
      inner.decide = (obs, rng) => {
        syncDecides++;
        return origDecide(obs, rng);
      };
      return inner;
    };
    const { room, host, clock } = makeRoom({ botFactory, thinkLimitMs: 300 });
    // 房主不入座：两个 GTO Bot 单挑
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 0 });
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 1 });
    send(host, room, { type: "start" });

    const hands = await drive(room, clock, 3, 400);
    expect(hands).toBeGreaterThanOrEqual(3);
    expect(syncDecides).toBeGreaterThan(0); // 兜底确实走了同步 decide
  });
});

// ── 思考期间状态变化 ──────────────────────────────────────────

describe("Bot 思考期间状态变化", () => {
  function hangingAdvisorFactory() {
    // 每次 advise 都挂在一个可控 deferred 上；计数并发证明串行。
    const waiters: (() => void)[] = [];
    const state = { calls: 0, active: 0, maxActive: 0, block: true };
    const advise = async (): Promise<Advice> => {
      state.calls++;
      state.active++;
      state.maxActive = Math.max(state.maxActive, state.active);
      if (state.block) {
        await new Promise<void>((res) => waiters.push(res));
      }
      state.active--;
      return fakeAdvice();
    };
    const release = () => {
      state.block = false;
      for (const r of waiters.splice(0)) r();
    };
    return { advise, release, state };
  }

  it("玩家暂停/断开期间结果迟到被丢弃，房间不崩", async () => {
    const adv = hangingAdvisorFactory();
    const botFactory: BotFactory = () =>
      createGtoBot({ advisor: { advise: adv.advise } });
    const { room, host, clock } = makeRoom({ botFactory, thinkLimitMs: 60_000 });
    const guest = room.join("guest", undefined);
    room.attach(guest, 2);
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 0 });
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 1 });
    send(host, room, { type: "start" });
    // 等到第一个 Bot 的 advise 挂起
    for (let i = 0; i < 100 && adv.state.calls === 0; i++) await tick();
    expect(adv.state.calls).toBe(1);

    // 思考期间：房主暂停 + 旁观玩家断线 + 再推进若干时钟
    send(host, room, { type: "pause" });
    room.detach(guest, 2);
    clock.advance(1_000);
    await tick();
    expect(adv.state.calls).toBe(1);

    // 兜底超时（thinkLimitMs 60s）：推进到超时 → 同步 decide 行动 → 手继续
    clock.advance(60_000);
    await tick();
    const evs = room.tableState.hand?.events.length ?? 0;
    expect(evs).toBeGreaterThan(0);

    // 迟到的 advise 结果返回：必须被丢弃，不崩、不重复行动
    const eventsBefore = room.tableState.hand?.events.length ?? 0;
    adv.release();
    for (let i = 0; i < 20; i++) await tick();
    expect(room.tableState.hand?.events.length ?? 0).toBe(eventsBefore);
  });

  it("房间销毁时思考中的结果被丢弃，不崩", async () => {
    const adv = hangingAdvisorFactory();
    const botFactory: BotFactory = () =>
      createGtoBot({ advisor: { advise: adv.advise } });
    const { room, host } = makeRoom({ botFactory, thinkLimitMs: 60_000 });
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 0 });
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 1 });
    send(host, room, { type: "start" });
    for (let i = 0; i < 100 && adv.state.calls === 0; i++) await tick();
    expect(adv.state.calls).toBe(1);

    room.destroy("test");
    const eventsBefore = room.tableState.hand?.events.length ?? 0;
    adv.release();
    for (let i = 0; i < 20; i++) await tick();
    expect(room.tableState.hand?.events.length ?? 0).toBe(eventsBefore);
  });
});

// ── 求解串行 ─────────────────────────────────────────────────

describe("异步决策串行", () => {
  it("两个 GTO Bot 同桌：第二个决策排队等槽，求解并发数恒为 1", async () => {
    // L3 求解在 advise() 内部跑；房间把整个 decideAsync 放进共享信号量，
    // 因此「同时在跑的 advise（含求解）」数 = 求解并发数。
    const waiters: (() => void)[] = [];
    const state = { calls: 0, active: 0, maxActive: 0, block: true };
    const mkAdvisor = (): AdvisorLike => ({
      advise: async () => {
        state.calls++;
        state.active++;
        state.maxActive = Math.max(state.maxActive, state.active);
        if (state.block) await new Promise<void>((res) => waiters.push(res));
        state.active--;
        return fakeAdvice();
      },
    });
    const slots = new Semaphore(1);
    const botFactory: BotFactory = () => createGtoBot({ advisor: mkAdvisor() });
    const { room, host, clock } = makeRoom({ botFactory, slots, thinkLimitMs: 60_000 });
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 0 });
    send(host, room, { type: "add-bot", style: "gto", difficulty: "normal", seat: 1 });
    send(host, room, { type: "start" });

    // 第一个 Bot 的 advise 挂起并占住唯一的槽
    for (let i = 0; i < 100 && state.calls === 0; i++) await tick();
    expect(state.calls).toBe(1);
    expect(slots.active).toBe(1);

    // 推进时钟让第一个决策超时兜底、轮转到下一个决策点：
    // 第二个 decideAsync 进入槽队列，但其 advise 不会开始 → 并发仍是 1
    for (let i = 0; i < 2_000 && slots.queued === 0; i++) {
      clock.advance(100);
      await tick();
    }
    expect(slots.queued).toBeGreaterThanOrEqual(1); // 确有第二个决策在排队
    expect(state.calls).toBe(1); // 但还没开始
    expect(state.maxActive).toBe(1);

    // 放开第一个：槽让出后第二个才开始；全程并发 ≤1
    state.block = false;
    for (const r of waiters.splice(0)) r();
    for (let i = 0; i < 5_000 && state.calls < 2; i++) {
      clock.advance(100);
      await tick();
    }
    expect(state.calls).toBeGreaterThanOrEqual(2);
    expect(state.maxActive).toBe(1);
  });
});

// ── 工具 ─────────────────────────────────────────────────────

function fakeAdvice(): Advice {
  return {
    spot: {
      source: "L4",
      approximate: true,
      approximations: ["fake"],
      actions: [{ action: { kind: "call" }, freq: 1, ev: null }],
      pot: 100,
      bigBlind: 10,
    },
    layer: "L4",
    approx: true,
    approximations: ["fake"],
    offGtoLine: false,
    ranges: {},
    timing: { totalMs: 0, solveMs: 0 },
  };
}

/** 范围字符串 → 4 字符具体组合名列表。 */
function handsOf(range: string): string[] {
  return range
    .split(",")
    .map((t) => t.split(":")[0]!.trim())
    .filter((h) => /^[2-9TJQKA][cdhs][2-9TJQKA][cdhs]$/.test(h));
}

/** 瞬时假求解器：按输入范围生成固定解树（OOP [check,bet] → IP [check,bet]/[fold,call]）。 */
function instantSolver(): SolverLike {
  return {
    solve: async (input) => {
      const mk = (hands: string[], freqs: number[]) =>
        hands.map((hand) => ({ hand, freqs, evs: freqs.map(() => 0), ev: 0 }));
      const oopHands = handsOf(input.oopRange);
      const ipHands = handsOf(input.ipRange);
      return {
        exploitability: 0,
        exploitabilityPct: 0,
        iterations: 1,
        memoryBytes: 1024,
        ms: 0,
        oopHands,
        ipHands,
        root: {
          kind: "decision" as const,
          player: "oop" as const,
          actions: [
            { kind: "check" as const },
            { kind: "bet" as const, amount: 300 },
          ],
          hands: mk(oopHands, [1, 0]),
          children: [
            {
              kind: "decision" as const,
              player: "ip" as const,
              actions: [
                { kind: "check" as const },
                { kind: "bet" as const, amount: 300 },
              ],
              hands: mk(ipHands, [1, 0]),
              children: [],
            },
            {
              kind: "decision" as const,
              player: "ip" as const,
              actions: [{ kind: "fold" as const }, { kind: "call" as const }],
              hands: mk(ipHands, [0, 1]),
              children: [],
            },
          ],
        },
      };
    },
  };
}
