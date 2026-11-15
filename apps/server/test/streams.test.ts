// T-41 回归：发牌与 Bot 决策用独立随机数流（联机 Room 侧）。
// 同种子下，每次决策取 1 次随机数 vs 取 50 次随机数的 Bot，200 手的底牌和公共牌逐手完全相同；
// Bot 拿到的是派生只读子流，不是发牌流；发牌流取数次数不随决策次数变化。
import { describe, expect, it } from "vitest";
import { seededRng, type Rng } from "@pp/evaluator";
import type { Action, HandHistory } from "@pp/engine";
import type { Observation } from "@pp/engine";
import type { Bot, BotDecision } from "@pp/bots";
import type { RoomConfig } from "@pp/protocol";
import { ManualClock } from "../src/clock";
import { RoomManager } from "../src/manager";
import type { BotFactory, Player, Room, RoomDefaults, RoomIO } from "../src/room";

const HANDS = 200;
const TICK_MS = 100;

const ROOM_CONFIG: RoomConfig = {
  seats: 6,
  smallBlind: 5,
  bigBlind: 10,
  startStack: 1_000_000, // 深码：200 手内不会有人破产停局
  actionTimeoutMs: 20,
  allowRebuy: false,
  maxStack: 1_000_000,
};

const DEFAULTS: RoomDefaults = {
  reconnectGraceMs: 60_000,
  roomIdleMs: 3_600_000,
  nextHandDelayMs: 1_000, // 留出窗口，保证每手结束都能取到 lastHandHistory
  botThinkScale: 0,
  botThinkLimitMs: 500,
};

/** 只看牌面的保守策略：能过牌就过牌，跟注额不超过当前池就跟注，否则弃牌。 */
function pickAction(obs: Observation): Action {
  const la = obs.legal!;
  if (la.canCheck) return { type: "check" };
  if (la.callAmount > 0 && la.callAmount <= obs.pot) return { type: "call" };
  return { type: "fold" };
}

/** 每次决策固定取 take 次随机数（取到的值直接丢掉），行为只由 Observation 决定。 */
function hungryBot(take: number, seen: Rng[]): Bot & { draws: () => number } {
  let draws = 0;
  return {
    kind: `hungry-${take}`,
    name: `贪吃${take}`,
    draws: () => draws,
    decide(obs: Observation, rng: Rng): BotDecision {
      for (let i = 0; i < take; i++) {
        rng.next();
        draws++;
      }
      seen.push(rng);
      return { action: pickAction(obs), thinkMs: 0 };
    },
  };
}

function makeIo(): RoomIO {
  return {
    sendTo() {
      /* 测试只读房间状态 */
    },
    broadcast() {
      /* 同上 */
    },
    disconnect() {
      /* 同上 */
    },
  };
}

/** 一手牌的底牌 + 公共牌指纹（不比动作，因为两条流只在随机数消耗上不同）。 */
function cardsOf(h: HandHistory): {
  id: number;
  holes: [number, string, string][];
  board: string[];
} {
  const holes = Object.entries(h.holeCards)
    .map(([seat, cards]) => [Number(seat), cards[0], cards[1]] as [number, string, string])
    .sort((a, b) => a[0] - b[0]);
  return { id: h.id, holes, board: [...h.board] };
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** 打开房间、坐下房主 + 5 个 Bot，推进 200 手，逐手记录底牌/公共牌。 */
async function playRoom(take: number): Promise<{
  cards: ReturnType<typeof cardsOf>[];
  draws: () => number;
  seen: Rng[];
  dealDraws: number;
}> {
  const seen: Rng[] = [];
  let dealRng: Rng & { __dealStream?: boolean };

  // 发牌流带标记 + 计数：Bot 如果拿到发牌流，标记会露出来；Bot 取数也会被计数。
  let dealDraws = 0;
  const base = seededRng(20261115);
  dealRng = Object.assign(
    {
      next() {
        dealDraws++;
        return base.next();
      },
    },
    { __dealStream: true },
  );

  const clock = new ManualClock();
  const bots: (Bot & { draws: () => number })[] = [];
  const botFactory: BotFactory = () => {
    const bot = hungryBot(take, seen);
    bots.push(bot);
    return bot;
  };
  const manager = new RoomManager(clock, () => makeIo(), dealRng, DEFAULTS, botFactory, 10);
  const { room, hostToken } = manager.createRoom(ROOM_CONFIG);
  const host: Player = room.join("host", hostToken);
  room.attach(host, 1);
  room.handle(host, { type: "sit", seat: 0 });
  for (let i = 0; i < 5; i++) {
    room.handle(host, { type: "add-bot", style: "novice", difficulty: "normal" });
  }
  room.handle(host, { type: "start" });

  const cards = new Map<number, ReturnType<typeof cardsOf>>();
  const capture = (r: Room): void => {
    const hist = r.lastHandHistory;
    if (hist && !cards.has(hist.id)) cards.set(hist.id, cardsOf(hist));
  };
  for (let i = 0; i < 200_000 && cards.size < HANDS; i++) {
    clock.advance(TICK_MS);
    await tick();
    capture(room);
    if (room.tableState.handId > HANDS + 1) break;
  }
  capture(room);
  expect(room.tableState.handId).toBeGreaterThanOrEqual(HANDS);

  expect(seen.length).toBeGreaterThan(0);
  for (const rng of seen) {
    expect(rng).not.toBe(dealRng);
    expect((rng as unknown as { __dealStream?: boolean }).__dealStream).toBeUndefined();
    expect(Object.isFrozen(rng)).toBe(true);
  }
  const totalDraws = bots.reduce((sum, bot) => sum + bot.draws(), 0);
  const sorted = [...cards.values()].sort((a, b) => a.id - b.id);
  return {
    cards: sorted,
    draws: () => totalDraws,
    seen,
    dealDraws,
  };
}

describe("联机 Room 分流回归（T-41）", () => {
  it("同种子、每次决策取 1 次 vs 50 次随机数：200 手底牌和公共牌逐手相同", async () => {
    const a = await playRoom(1);
    const b = await playRoom(50);
    expect(a.cards).toHaveLength(HANDS);
    expect(b.cards).toHaveLength(HANDS);
    expect(b.cards).toEqual(a.cards);
    // 覆盖到摊牌：不少手打满五张公共牌，公共牌的比较才有意义
    expect(a.cards.filter((c) => c.board.length === 5).length).toBeGreaterThan(HANDS / 4);
    // 两个房间的 Bot 真的取了不同次数的随机数（否则这个测试没有意义）
    expect(a.draws()).toBeGreaterThan(0);
    expect(b.draws()).toBe(a.draws() * 50);
    // 发牌流只被洗牌消费：每手 51 次 Fisher–Yates + 拆分时抽 4 次决策流种子
    expect(a.dealDraws).toBe(HANDS * 51 + 4);
    expect(b.dealDraws).toBe(HANDS * 51 + 4);
  }, 30_000);
});
