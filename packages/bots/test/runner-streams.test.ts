// T-41 回归：发牌与 Bot 决策用独立随机数流（runner 侧）。
// 核心断言：同一个种子下，每次决策取 1 次随机数 vs 取 50 次随机数的 Bot，
// 200 手的底牌和公共牌逐手完全相同；Bot 拿到的是派生只读子流，碰不到发牌流。
import { describe, expect, it } from "vitest";
import { seededRng, type Rng } from "@pp/evaluator";
import type { Action, HandHistory, Observation, TableConfig } from "@pp/engine";
import { runHands, type Bot, type BotDecision, type SeatSpec } from "../src/index";

const CFG: TableConfig = { maxSeats: 6, smallBlind: 5, bigBlind: 10 };
const HANDS = 200;

/**
 * 每次决策固定取 take 次随机数（取到的值直接丢掉），行为只由 Observation 决定。
 * 这样两个 Bot 的行动序列完全相同，唯一差别是消耗随机数的次数——如果发牌和决策
 * 共用一条流，消耗次数不同就会让后面的牌序错位，逐手的底牌/公共牌断言会立刻失败。
 */
function hungryBot(take: number): Bot & { decisions: number; draws: number } {
  const bot: Bot & { decisions: number; draws: number } = {
    kind: `hungry-${take}`,
    name: `贪吃${take}`,
    decisions: 0,
    draws: 0,
    decide(obs: Observation, rng: Rng): BotDecision {
      for (let i = 0; i < take; i++) {
        rng.next();
        bot.draws++;
      }
      bot.decisions++;
      return { action: pickAction(obs), thinkMs: 0 };
    },
  };
  return bot;
}

/** 只看牌面的保守策略：能过牌就过牌，跟注额不超过当前池就跟注，否则弃牌。 */
function pickAction(obs: Observation): Action {
  const la = obs.legal!;
  if (la.canCheck) return { type: "check" };
  if (la.callAmount > 0 && la.callAmount <= obs.pot) return { type: "call" };
  return { type: "fold" };
}

/** 一手牌的底牌 + 公共牌指纹（不比动作，因为 A/B 的决策随机数不同）。 */
function cardsOf(h: HandHistory): { id: number; holes: [number, string, string][]; board: string[] } {
  const holes = Object.entries(h.holeCards)
    .map(([seat, cards]) => [Number(seat), cards[0], cards[1]] as [number, string, string])
    .sort((a, b) => a[0] - b[0]);
  return { id: h.id, holes, board: [...h.board] };
}

function runWith(take: number, rng: Rng): {
  bot: ReturnType<typeof hungryBot>;
  cards: ReturnType<typeof cardsOf>[];
} {
  const bot = hungryBot(take);
  const seats: SeatSpec[] = [0, 1, 2, 3, 4, 5].map((seat) => ({ seat, bot, stack: 1000 }));
  const cards: ReturnType<typeof cardsOf>[] = [];
  const res = runHands({ config: CFG, seats, hands: HANDS, rng, onHand: (h) => cards.push(cardsOf(h)) });
  expect(res.illegalActions).toBe(0);
  expect(res.handsPlayed).toBe(HANDS);
  expect(bot.decisions).toBeGreaterThan(0);
  expect(bot.draws).toBe(bot.decisions * take);
  return { bot, cards };
}

/** 统计发牌流被取了多少次：两条流如果没分开，Bot 的取数会算进来。 */
function countingRng(inner: Rng): { rng: Rng; count: () => number } {
  let count = 0;
  return {
    rng: {
      next() {
        count++;
        return inner.next();
      },
    },
    count: () => count,
  };
}

describe("runner 分流回归（T-41）", () => {
  it("同种子、每次决策取 1 次 vs 50 次随机数：200 手底牌和公共牌逐手相同", () => {
    const a = runWith(1, seededRng(20261115));
    const b = runWith(50, seededRng(20261115));
    expect(b.cards).toEqual(a.cards);
    expect(a.cards).toHaveLength(HANDS);
    // 覆盖到摊牌：不少手打满五张公共牌，公共牌的比较才有意义
    expect(a.cards.filter((c) => c.board.length === 5).length).toBeGreaterThan(HANDS / 4);
    // 两个 Bot 真的取了不同次数的随机数（否则这个测试没有意义）
    expect(a.bot.draws).toBe(a.bot.decisions);
    expect(b.bot.draws).toBe(b.bot.decisions * 50);
  });

  it("Bot 消耗随机数不改变发牌流：发牌流取数次数与决策次数无关", () => {
    const one = countingRng(seededRng(7));
    const fifty = countingRng(seededRng(7));
    runWith(1, one.rng);
    runWith(50, fifty.rng);
    // 每手恰好洗牌一次（52 张 Fisher–Yates 51 次）+ 拆分时抽 4 次决策流种子
    expect(one.count()).toBe(HANDS * 51 + 4);
    expect(fifty.count()).toBe(HANDS * 51 + 4);
  });

  it("Bot 拿到的是派生只读子流，不是发牌流：无标记、已冻结、每次决策都是新对象", () => {
    const source = Object.assign(seededRng(31), { __dealStream: true });
    const seen = new Set<Rng>();
    const bot: Bot = {
      kind: "spy-rng",
      name: "看随机源",
      decide(obs: Observation, rng: Rng): BotDecision {
        // 发牌流带标记；Bot 的 rng 不该有（如果共用，标记会露出来）
        expect((rng as unknown as { __dealStream?: boolean }).__dealStream).toBeUndefined();
        expect(rng).not.toBe(source);
        expect(Object.isFrozen(rng)).toBe(true);
        seen.add(rng);
        return { action: pickAction(obs), thinkMs: 0 };
      },
    };
    const seats: SeatSpec[] = [0, 1, 2, 3, 4, 5].map((seat) => ({ seat, bot, stack: 1000 }));
    const res = runHands({ config: CFG, seats, hands: 12, rng: source });
    expect(res.illegalActions).toBe(0);
    expect(seen.size).toBeGreaterThan(0);
  });
});
