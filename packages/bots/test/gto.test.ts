// GTO Bot 测试：公平性（只拿 Observation）、注入 rng 抽样、合法动作、
// 解树尺度下注额、thinkMs 有界且与牌力无关、decide/decideAsync 双路径。
// advisor 用假实现（固定 SpotStrategy），不需要真解库/求解器。
import { describe, expect, it, vi } from "vitest";
import {
  applyAction,
  createTable,
  observe,
  sitDown,
  startHand,
  type Action,
  type Observation,
  type TableState,
} from "@pp/engine";
import { FULL_DECK, seededRng, type Card, type Rng, type WeightedCombo } from "@pp/evaluator";
import type { Advice } from "@pp/advisor";
import type { SpotStrategy } from "@pp/coach";
import {
  botView,
  createGtoBot,
  createRandomBot,
  isLegalAction,
  runHandsAsync,
  type AdvisorLike,
} from "../src/index";

const SB = 50;
const BB = 100;
const STACK = 10_000;

// 座位布局：第一手 button = parts[0] = 0 → SB=1 BB=2 UTG=3 HJ=4 CO=5 BTN=0。
const SEAT_BTN = 0;
const SEAT_SB = 1;
const SEAT_BB = 2;

const fold: Action = { type: "fold" };
const call: Action = { type: "call" };
const raise = (to: number): Action => ({ type: "raise", to });

function makeTable(): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: SB, bigBlind: BB });
  for (let i = 0; i < 6; i++) {
    s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack: STACK });
  }
  return s;
}

/** 造一副完整 52 张的牌：button=5 时座位 0..5 的底牌 = deck[i]+deck[6+i]，公共牌 deck[12..16]。 */
function buildDeck(holes: Record<number, [Card, Card]>, board: Card[]): Card[] {
  const used = new Set<Card>(board);
  const deck: (Card | null)[] = new Array(52).fill(null);
  const DEAL_ORDER = [1, 2, 3, 4, 5, 0]; // button=0，从左边顺时针
  for (const [k, [c1, c2]] of Object.entries(holes)) {
    const j = DEAL_ORDER.indexOf(Number(k));
    deck[j] = c1;
    deck[6 + j] = c2;
    used.add(c1);
    used.add(c2);
  }
  board.forEach((c, i) => {
    deck[12 + i] = c;
  });
  const rest = FULL_DECK.filter((c) => !used.has(c));
  let i = 0;
  for (let k = 0; k < deck.length; k++) {
    if (deck[k] === null) deck[k] = rest[i++]!;
  }
  return deck as Card[];
}

/** BB 面对 BTN 2.5bb 开池的决策点。 */
function bbFacingRaise(): Observation {
  let s = startHand(makeTable(), seededRng(1), {
    deck: buildDeck({ [SEAT_BB]: ["7s", "6s"] }, ["Qd", "Jd", "Tc", "2h", "9c"]),
  });
  s = applyAction(s, 3, fold);
  s = applyAction(s, 4, fold);
  s = applyAction(s, 5, fold);
  s = applyAction(s, SEAT_BTN, raise(250));
  s = applyAction(s, SEAT_SB, fold);
  return observe(s, SEAT_BB);
}

/** 翻牌圈 BB 先行动的决策点（BTN 开池 → BB 跟注）。 */
function bbOnFlop(): Observation {
  let s = startHand(makeTable(), seededRng(1), {
    deck: buildDeck(
      { [SEAT_BB]: ["Ah", "Kh"], [SEAT_BTN]: ["As", "Qs"] },
      ["Qd", "Jd", "Tc", "2h", "9c"],
    ),
  });
  s = applyAction(s, 3, fold);
  s = applyAction(s, 4, fold);
  s = applyAction(s, 5, fold);
  s = applyAction(s, SEAT_BTN, raise(250));
  s = applyAction(s, SEAT_SB, fold);
  s = applyAction(s, SEAT_BB, call);
  return observe(s, SEAT_BB);
}

function fakeSpot(actions: SpotStrategy["actions"], approx = false): SpotStrategy {
  return {
    source: "L2",
    approximate: approx,
    approximations: approx ? ["近似翻牌"] : [],
    actions,
    pot: 550,
    bigBlind: BB,
  };
}

function fakeAdvice(spot: SpotStrategy): Advice {
  return {
    spot,
    layer: spot.source,
    approx: spot.approximate,
    approximations: spot.approximations,
    offGtoLine: false,
    ranges: {} as Record<number, WeightedCombo[]>,
    timing: { totalMs: 1, solveMs: 0 },
  };
}

function fakeAdvisor(spot: SpotStrategy, capture?: { obs?: Observation }): AdvisorLike {
  return {
    advise: async (obs) => {
      if (capture) capture.obs = obs;
      return fakeAdvice(spot);
    },
  };
}

function countRng(): { rng: Rng; calls: () => number } {
  let n = 0;
  const inner = seededRng(42);
  return {
    rng: { next: () => (n++, inner.next()) },
    calls: () => n,
  };
}

describe("GTO Bot", () => {
  it("只看 Observation：输入是 botView 冻结视图，输出合法动作", async () => {
    const obs = botView(bbFacingRaise());
    // obs 不暴露别人的底牌/牌堆：seats 里没有 holeCards 字段
    for (const seat of obs.seats) {
      expect("holeCards" in seat).toBe(false);
    }
    const seen: { obs?: Observation } = {};
    const bot = createGtoBot({
      advisor: fakeAdvisor(
        fakeSpot([
          { action: { kind: "fold" }, freq: 0.5, ev: null },
          { action: { kind: "call" }, freq: 0.5, ev: null },
        ]),
        seen,
      ),
    });
    const d = await bot.decideAsync(obs, seededRng(1));
    expect(isLegalAction(d.action, obs.legal!)).toBe(true);
    // advisor 收到的正是同一份 obs（没拿到任何隐藏信息通道）
    expect(seen.obs).toBe(obs);
  });

  it("按返回频率抽样（注入 rng 决定分布）", async () => {
    const obs = botView(bbFacingRaise());
    const bot = createGtoBot({
      advisor: fakeAdvisor(
        fakeSpot([
          { action: { kind: "fold" }, freq: 0.4, ev: null },
          { action: { kind: "call" }, freq: 0.6, ev: null },
        ]),
      ),
    });
    const stats = { fold: 0, call: 0 };
    const rng = seededRng(7);
    for (let i = 0; i < 400; i++) {
      const d = await bot.decideAsync(obs, rng);
      stats[d.action.type as "fold" | "call"]++;
      expect(isLegalAction(d.action, obs.legal!)).toBe(true);
    }
    expect(stats.fold).toBeGreaterThan(120);
    expect(stats.fold).toBeLessThan(200);
    expect(stats.call).toBeGreaterThan(200);
    expect(stats.call).toBeLessThan(280);
  });

  it("全程只用注入的 rng（Math.random 若被调用会爆）", async () => {
    const obs = botView(bbFacingRaise());
    const spy = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random 不可用");
    });
    try {
      const cr = countRng();
      const bot = createGtoBot({
        advisor: fakeAdvisor(
          fakeSpot([
            { action: { kind: "fold" }, freq: 0.5, ev: null },
            { action: { kind: "call" }, freq: 0.5, ev: null },
          ]),
        ),
      });
      const d = await bot.decideAsync(obs, cr.rng);
      expect(isLegalAction(d.action, obs.legal!)).toBe(true);
      expect(cr.calls()).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
  });

  it("用解树尺度下注（bet:to 落到合法区间；超出则钳位）", async () => {
    const obs = botView(bbOnFlop());
    const bot = createGtoBot({
      advisor: fakeAdvisor(
        fakeSpot([{ action: { kind: "bet", to: 413, potPct: 0.75 }, freq: 1, ev: 0 }]),
      ),
    });
    const d = await bot.decideAsync(obs, seededRng(3));
    expect(d.action).toEqual({ type: "bet", to: 413 });

    const bot2 = createGtoBot({
      advisor: fakeAdvisor(
        fakeSpot([{ action: { kind: "bet", to: 10, potPct: 0.02 }, freq: 1, ev: 0 }]),
      ),
    });
    const d2 = await bot2.decideAsync(obs, seededRng(3));
    // 10 < betRange.min → 钳到 min
    expect(d2.action).toEqual({ type: "bet", to: obs.legal!.betRange!.min });
  });

  it("thinkMs 0.5–4s 且与牌力无关（同复杂度同 seed → 同 thinkMs）", async () => {
    const mkObs = (hole: [Card, Card]) =>
      botView(
        (() => {
          let s = startHand(makeTable(), seededRng(1), {
            deck: buildDeck({ [SEAT_BB]: hole }, ["Qd", "Jd", "Tc", "2h", "9c"]),
          });
          s = applyAction(s, 3, fold);
          s = applyAction(s, 4, fold);
          s = applyAction(s, 5, fold);
          s = applyAction(s, SEAT_BTN, raise(250));
          s = applyAction(s, SEAT_SB, fold);
          return observe(s, SEAT_BB);
        })(),
      );
    const strong = mkObs(["Ah", "Kh"]);
    const weak = mkObs(["7d", "6d"]); // 弱牌；不能与 board["Qd","Jd","Tc","2h","9c"] 冲突
    const spot = fakeSpot([
      { action: { kind: "fold" }, freq: 0.4, ev: null },
      { action: { kind: "call" }, freq: 0.6, ev: null },
    ]);
    const bot = createGtoBot({ advisor: fakeAdvisor(spot) });
    const dStrong = await bot.decideAsync(strong, seededRng(9));
    const dWeak = await bot.decideAsync(weak, seededRng(9));
    expect(dStrong.thinkMs).toBe(dWeak.thinkMs);
    for (let i = 0; i < 50; i++) {
      const d = await bot.decideAsync(weak, seededRng(i));
      expect(d.thinkMs).toBeGreaterThanOrEqual(500);
      expect(d.thinkMs).toBeLessThanOrEqual(4000);
    }
  });

  it("同步 decide：缓存命中用 Advice；未命中翻前走 L1、产出合法动作", async () => {
    const obs = botView(bbFacingRaise()); // 翻前 vs-rfi
    const spy = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random 不可用");
    });
    try {
      const bot = createGtoBot({
        advisor: fakeAdvisor(
          fakeSpot([
            { action: { kind: "fold" }, freq: 0.5, ev: null },
            { action: { kind: "call" }, freq: 0.5, ev: null },
          ]),
        ),
      });
      // 未命中缓存：同步 decide 用翻前 L1 表（vs-rfi），不需要 await
      const rng = seededRng(11);
      for (let i = 0; i < 30; i++) {
        const d = bot.decide(obs, rng);
        expect(isLegalAction(d.action, obs.legal!)).toBe(true);
        expect(d.thinkMs).toBeGreaterThanOrEqual(500);
        expect(d.thinkMs).toBeLessThanOrEqual(4000);
      }
      // decideAsync 后再 decide：走缓存的 advisor 频率路径
      await bot.decideAsync(obs, rng);
      const d = bot.decide(obs, rng);
      expect(isLegalAction(d.action, obs.legal!)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it("L4 启发式频率同样可用（advisor 返回 L4 spot）", async () => {
    const obs = botView(bbOnFlop());
    const l4: SpotStrategy = {
      source: "L4",
      approximate: true,
      approximations: ["启发式"],
      actions: [
        { action: { kind: "check" }, freq: 0.3, ev: null },
        { action: { kind: "bet", to: 400, potPct: 0.73 }, freq: 0.7, ev: null },
      ],
      pot: 550,
      bigBlind: BB,
    };
    const bot = createGtoBot({ advisor: fakeAdvisor(l4) });
    const rng = seededRng(5);
    const seen = { check: 0, bet: 0 };
    for (let i = 0; i < 200; i++) {
      const d = await bot.decideAsync(obs, rng);
      expect(isLegalAction(d.action, obs.legal!)).toBe(true);
      seen[d.action.type as "check" | "bet"]++;
    }
    expect(seen.bet).toBeGreaterThan(seen.check);
  });

  it("runHandsAsync：检测 decideAsync 并在 hand-start 调 onHandStart（同步 bot 退化 decide）", async () => {
    const bot = createGtoBot({
      advisor: fakeAdvisor(
        fakeSpot([
          { action: { kind: "fold" }, freq: 0.5, ev: null },
          { action: { kind: "call" }, freq: 0.5, ev: null },
        ]),
      ),
    });
    let asyncCalls = 0;
    let starts = 0;
    const origAsync = bot.decideAsync.bind(bot);
    bot.decideAsync = async (o, r) => {
      asyncCalls++;
      return origAsync(o, r);
    };
    const origStart = bot.onHandStart!.bind(bot);
    bot.onHandStart = (o) => {
      starts++;
      origStart(o);
    };
    const res = await runHandsAsync({
      config: { maxSeats: 6, smallBlind: SB, bigBlind: BB },
      seats: [
        { seat: 0, bot, stack: 2000 },
        { seat: 1, bot: createRandomBot({ name: "r1" }), stack: 2000 }, // 无 decideAsync → 退化同步 decide
      ],
      hands: 4,
      rng: seededRng(3),
    });
    expect(res.handsPlayed).toBe(4);
    expect(starts).toBe(4); // 每手一次 hand-start 钩子
    expect(asyncCalls).toBeGreaterThan(0); // 走的是 decideAsync 而不是 decide
    expect(res.illegalActions).toBe(0);
  });
});
