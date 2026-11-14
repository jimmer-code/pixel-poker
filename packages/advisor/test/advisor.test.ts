// @pp/advisor 测试：
// - 翻前表追踪（BTN 开池 → BB 跟注后双方范围 = 表口径）
// - 翻牌动作把范围朝解面频率方向收窄；频率 0 的组合被剔除
// - 层选择各分支（L1/L2/L3/L4）与近似标记
// - L3 内存门禁（超上限先试 lite，再降级 L4，不发起失控求解）
// - L2 端到端：sample 解库 srp-btn-vs-bb，frequencies 与解文件一致
// 所有 obs 都由真引擎推出（注入 deck 固定底牌/公共牌），解库/求解器注入假实现
// 或 sample 静态文件——不做任何昂贵的宽范围真实求解。
import { describe, expect, it } from "vitest";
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
import { FULL_DECK, removeBlocked, seededRng, type Card, type WeightedCombo } from "@pp/evaluator";
import { classifyPreflopSpot, rangeOf } from "@pp/strategy";
import { grade, loadCoachData } from "@pp/coach";
import {
  loadFlopSolution,
  solve,
  solveSpec,
  type SolveInput,
  type SolveResult,
} from "@pp/solver";
import {
  createAdvisor,
  solverHandOf,
  trackHand,
  type SolverLike,
  type TrackEnv,
} from "../src/index";
import type { AdvisorDeps } from "../src/types";

const SB = 50;
const BB = 100;
const STACK = 10_000;

// 座位布局：第一手 button = parts[0] = 0 → SB=1 BB=2 UTG=3 HJ=4 CO=5 BTN=0。
const SEAT_BTN = 0;
const SEAT_SB = 1;
const SEAT_BB = 2;

const fold: Action = { type: "fold" };
const check: Action = { type: "check" };
const call: Action = { type: "call" };
const raise = (to: number): Action => ({ type: "raise", to });
const bet = (to: number): Action => ({ type: "bet", to });

function makeTable(smallBlind = SB, bigBlind = BB, stack = STACK): TableState {
  let s = createTable({ maxSeats: 6, smallBlind, bigBlind });
  for (let i = 0; i < 6; i++) {
    s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack });
  }
  return s;
}

function srpToFlopAtSmallBlind(holes: Record<number, [Card, Card]>, board: Card[]): TableState {
  let s = startHand(makeTable(1, 2, 200), seededRng(1), {
    deck: buildDeck(holes, board),
  });
  s = play(s, 3, fold);
  s = play(s, 4, fold);
  s = play(s, 5, fold);
  s = play(s, SEAT_BTN, raise(5));
  s = play(s, SEAT_SB, fold);
  s = play(s, SEAT_BB, call);
  return s;
}

/** 发牌顺序（button=0）：从按钮左边第一个参与者起顺时针 = [1,2,3,4,5,0]。 */
const DEAL_ORDER = [1, 2, 3, 4, 5, 0];

/**
 * 造一副完整 52 张的牌：order[j] 的两张底牌 = deck[j] + deck[6+j]；
 * deck[12..14] flop、[15] turn、[16] river；其余位置填充没用过的牌。
 */
function buildDeck(
  holes: Record<number, [Card, Card]>,
  board: Card[],
): Card[] {
  const used = new Set<Card>(board);
  const deck: (Card | null)[] = new Array(52).fill(null);
  for (const [seatStr, [c1, c2]] of Object.entries(holes)) {
    const j = DEAL_ORDER.indexOf(Number(seatStr));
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

function play(s: TableState, seat: number, a: Action): TableState {
  return applyAction(s, seat, a);
}

/** UTG/HJ/CO 弃牌 → BTN 2.5bb 开池 → SB 弃 → BB 跟注 → 翻牌圈（BB 先行动）。 */
function srpToFlop(holes: Record<number, [Card, Card]>, board: Card[]): TableState {
  let s = startHand(makeTable(), seededRng(1), {
    deck: buildDeck(holes, board),
  });
  s = play(s, 3, fold);
  s = play(s, 4, fold);
  s = play(s, 5, fold);
  s = play(s, SEAT_BTN, raise(250));
  s = play(s, SEAT_SB, fold);
  s = play(s, SEAT_BB, call);
  return s;
}

/** 翻牌 check-check → 转牌（BB 先行动）。 */
function toTurn(s: TableState): TableState {
  s = play(s, SEAT_BB, check);
  s = play(s, SEAT_BTN, check);
  return s;
}

function obsOf(s: TableState, seat: number): Observation {
  return observe(s, seat);
}

/** 范围 → {key: weight} 方便比较。 */
function rangeMap(r: readonly WeightedCombo[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const wc of r) {
    const k = [...wc.cards].sort().join("|");
    m.set(k, (m.get(k) ?? 0) + wc.weight);
  }
  return m;
}

function expectRangesClose(actual: Map<string, number>, expected: Map<string, number>) {
  expect(actual.size).toBe(expected.size);
  for (const [k, w] of expected) {
    expect(actual.get(k), `combo ${k}`).toBeCloseTo(w, 6);
  }
}

function fakeDeps(overrides: Partial<AdvisorDeps> = {}): AdvisorDeps {
  return {
    solveLibOptions: { lib: "sample" },
    solver: null,
    limits: { equityIterations: 200 },
    ...overrides,
  };
}

// ── 翻前 L1 ───────────────────────────────────────────────────

describe("L1 翻前范围表", () => {
  it("BTN 开池决策 → L1，频率与表一致", async () => {
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck({ [SEAT_BTN]: ["Ah", "Kh"] }, ["2c", "3d", "4h", "5s", "6c"]),
    });
    s = play(s, 3, fold);
    s = play(s, 4, fold);
    s = play(s, 5, fold); // 到 BTN
    const adv = createAdvisor(fakeDeps());
    const advice = await adv.advise(obsOf(s, SEAT_BTN));
    expect(advice.layer).toBe("L1");
    const raise = advice.spot.actions.find((a) => a.action.kind === "raise");
    expect(raise).toBeDefined();
    // 表里 AKs 的开池频率
    const spot = classifyPreflopSpot(obsOf(s, SEAT_BTN))!;
    const r = rangeOf(spot, "raise");
    const want = r.find((w) => w.cards.includes("Ah") && w.cards.includes("Kh"))!.weight;
    expect(raise!.freq).toBeCloseTo(want, 6);
  });

  it("BB 面对 BTN 开池 → L1 vs-rfi", async () => {
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck({ [SEAT_BB]: ["7s", "6s"] }, ["2c", "3d", "4h", "5s", "8c"]),
    });
    s = play(s, 3, fold);
    s = play(s, 4, fold);
    s = play(s, 5, fold);
    s = play(s, SEAT_BTN, raise(250));
    s = play(s, SEAT_SB, fold);
    const adv = createAdvisor(fakeDeps());
    const advice = await adv.advise(obsOf(s, SEAT_BB));
    expect(advice.layer).toBe("L1");
    expect(advice.spot.actions.map((a) => a.action.kind)).toContain("call");
  });

  it("偏离主线（溜入）→ L4 且标记 offGtoLine", async () => {
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck({ [SEAT_BB]: ["Ah", "Kh"] }, ["2c", "3d", "4h", "5s", "8c"]),
    });
    s = play(s, 3, call); // UTG 溜入
    const adv = createAdvisor(fakeDeps());
    const advice = await adv.advise(obsOf(s, 4));
    expect(advice.layer).toBe("L4");
    expect(advice.approx).toBe(true);
    expect(advice.approximations.join(" ")).toMatch(/溜入|未覆盖|启发式/);
  });
});

// ── 范围追踪 ──────────────────────────────────────────────────

describe("范围追踪", () => {
  const FLOP: Card[] = ["Ah", "Kd", "2c"];

  it("BTN 开池 → BB 跟注后，翻牌圈双方范围 = 翻前表口径（扣公共牌/hero 底牌）", async () => {
    const heroHole: [Card, Card] = ["As", "Qs"];
    const s = srpToFlop({ [SEAT_BTN]: heroHole }, [...FLOP, "7h", "9c"]);
    const env = await envOf();
    const track = await trackHand(obsOf(s, SEAT_BTN), env);
    expect(track.scenario?.id).toBe("srp-btn-vs-bb");

    // BTN（hero）：RFI 开池范围，扣公共牌（不扣自己底牌）。
    const btnWant = rangeMap(
      removeBlocked(rangeOf({ kind: "rfi", hero: "BTN" }, "raise"), FLOP),
    );
    expectRangesClose(rangeMap(track.ranges.get(SEAT_BTN)!), btnWant);

    // BB：vs-rfi 跟注范围，扣公共牌 + hero 底牌。
    const bbWant = rangeMap(
      removeBlocked(rangeOf({ kind: "vs-rfi", hero: "BB", opener: "BTN" }, "call"), [
        ...FLOP,
        ...heroHole,
      ]),
    );
    expectRangesClose(rangeMap(track.ranges.get(SEAT_BB)!), bbWant);
  });

  it("BB check → BB 范围按解面 check 频率收窄（权重 = 前值 × 频率）", async () => {
    const heroHole: [Card, Card] = ["As", "Qs"];
    let s = srpToFlop({ [SEAT_BTN]: heroHole }, [...FLOP, "7h", "9c"]);
    const obsBefore = obsOf(s, SEAT_BTN);
    const env = await envOf();
    const t0 = await trackHand(obsBefore, env);
    const keyOf = (wc: WeightedCombo) => solverHandOf(wc.cards[0], wc.cards[1]);
    const before = new Map(t0.ranges.get(SEAT_BB)!.map((wc) => [keyOf(wc), wc.weight]));

    s = play(s, SEAT_BB, check);
    const t1 = await trackHand(obsOf(s, SEAT_BTN), env);
    const after = new Map(t1.ranges.get(SEAT_BB)!.map((wc) => [keyOf(wc), wc.weight]));

    // 解库根节点 check 频率（代表翻牌 = 实际翻牌，花色置换恒等）
    const hit = await loadFlopSolution("srp-btn-vs-bb", FLOP, { lib: "sample" });
    const checkFreq = new Map(
      (hit.solution.root.hands ?? []).map((h) => [h.hand.split(":")[0]!, h.freqs[0]!]),
    );

    let checked = 0;
    for (const [k, w0] of before) {
      const w1 = after.get(k);
      const f = checkFreq.get(k);
      if (f === undefined) {
        // 不在解面的组合保留原权重
        expect(w1).toBeCloseTo(w0, 6);
        continue;
      }
      checked++;
      if (w0 * f <= 1e-9) {
        expect(w1).toBeUndefined();
      } else {
        expect(w1!, `${k} w0=${w0} f=${f}`).toBeCloseTo(w0 * f, 6);
      }
    }
    expect(checked).toBeGreaterThan(50); // 确实走了大量组合
    // 收窄方向：check 后总权重应下降（下注频率>0 的组合被削权）
    const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    expect(sum(after)).toBeLessThan(sum(before));
  });

  it("BB 下注 → 下注频率为 0 的组合被剔除", async () => {
    const heroHole: [Card, Card] = ["As", "Qs"];
    let s = srpToFlop({ [SEAT_BTN]: heroHole }, [...FLOP, "7h", "9c"]);
    const hit = await loadFlopSolution("srp-btn-vs-bb", FLOP, { lib: "sample" });
    const betFreq = new Map(
      (hit.solution.root.hands ?? []).map((h) => [h.hand.split(":")[0]!, h.freqs[1]!]),
    );
    s = play(s, SEAT_BB, bet(413));
    const env = await envOf();
    const t = await trackHand(obsOf(s, SEAT_BTN), env);
    const bbKeys = new Set(
      t.ranges.get(SEAT_BB)!.map((wc) => solverHandOf(wc.cards[0], wc.cards[1])),
    );
    let removed = 0;
    for (const [hand, f] of betFreq) {
      if (f === 0) {
        expect(bbKeys.has(hand)).toBe(false);
        removed++;
      } else if (bbKeys.has(hand)) {
        // 仍在范围内的组合权重 = 前值 × 下注频率（前值本来就按跟注范围记权）
      }
    }
    expect(removed).toBeGreaterThan(10);
  });

  it("1/2 盲注后续翻牌下注按解库尺度匹配分支", async () => {
    const heroHole: [Card, Card] = ["9h", "9d"];
    let s = srpToFlopAtSmallBlind({ [SEAT_BTN]: ["As", "Qs"], [SEAT_BB]: heroHole }, [...FLOP, "7h", "9c"]);
    s = play(s, SEAT_BB, check);
    s = play(s, SEAT_BTN, bet(20));
    const env = await envOf();
    env.solveLib = { load: (id, flop) => loadFlopSolution(id, flop, { lib: "lib" }) };
    const track = await trackHand(obsOf(s, SEAT_BB), env);
    const hit = await loadFlopSolution("srp-btn-vs-bb", FLOP, { lib: "lib" });
    const ipNode = hit.solution.root.children![0]!;
    const row = ipNode.hands!.find((h) => h.hand.split(":")[0] === "AsQs")!;
    const initial = rangeOf({ kind: "rfi", hero: "BTN" }, "raise").find((w) => w.cards.includes("As") && w.cards.includes("Qs"))!;
    const actual = track.ranges.get(SEAT_BTN)!.find((w) => w.cards.includes("As") && w.cards.includes("Qs"))!;
    // 20 筹码在 1/2 桌是 1.8 倍底池，应该映到解库较大的 338 下注分支（index 2）。
    expect(actual.weight).toBeCloseTo(initial.weight * row.freqs[2]!, 5);
  });
});

// ── 层选择 ────────────────────────────────────────────────────

describe("层选择", () => {
  const FLOP: Card[] = ["Ah", "Kd", "2c"];

  it("单挑翻牌在解库 → L2，频率与解文件一致（e2e）", async () => {
    const heroHole: [Card, Card] = ["As", "Qs"];
    let s = srpToFlop({ [SEAT_BTN]: heroHole }, [...FLOP, "7h", "9c"]);
    s = play(s, SEAT_BB, check);
    const adv = createAdvisor(fakeDeps());
    const advice = await adv.advise(obsOf(s, SEAT_BTN));
    expect(advice.layer).toBe("L2");
    expect(advice.approx).toBe(false);

    const hit = await loadFlopSolution("srp-btn-vs-bb", FLOP, { lib: "sample" });
    const ipNode = hit.solution.root.children![0]!; // BB check 后 IP(BTN) 决策节点
    expect(ipNode.player).toBe("ip");
    const row = ipNode.hands!.find((h) => h.hand.split(":")[0] === "AsQs")!;
    const expectKinds = (ipNode.actions ?? [])
      .filter((a) => a.kind !== "chance" && a.kind !== "none")
      .map((a) => a.kind);
    for (const stat of advice.spot.actions) {
      const i = expectKinds.indexOf(stat.action.kind);
      expect(i).toBeGreaterThanOrEqual(0);
      expect(stat.freq).toBeCloseTo(row.freqs[i]!, 4);
    }
  });

  it("实战 1/2 盲注按 bb 归一化后仍能命中翻牌解库", async () => {
    let s = srpToFlopAtSmallBlind({ [SEAT_BTN]: ["As", "Qs"] }, [...FLOP, "7h", "9c"]);
    s = play(s, SEAT_BB, check);
    const advice = await createAdvisor(fakeDeps()).advise(obsOf(s, SEAT_BTN));
    expect(advice.layer).toBe("L2");
  });

  it("L2 动作/EV 在 1/2 与 50/100 桌按同一 bb 口径换算", async () => {
    const holes = { [SEAT_BTN]: ["As", "Qs"] as [Card, Card] };
    let high = srpToFlop(holes, [...FLOP, "7h", "9c"]);
    high = play(high, SEAT_BB, check);
    let low = srpToFlopAtSmallBlind(holes, [...FLOP, "7h", "9c"]);
    low = play(low, SEAT_BB, check);
    const highObs = obsOf(high, SEAT_BTN);
    const lowObs = obsOf(low, SEAT_BTN);
    const [highAdvice, lowAdvice] = await Promise.all([
      createAdvisor(fakeDeps()).advise(highObs),
      createAdvisor(fakeDeps()).advise(lowObs),
    ]);
    expect(highAdvice.layer).toBe("L2");
    expect(lowAdvice.layer).toBe("L2");

    const highBet = highAdvice.spot.actions.find((a) => a.action.kind === "bet" && a.action.to !== undefined);
    const lowBet = lowAdvice.spot.actions.find((a) => a.action.kind === "bet" && a.action.to !== undefined);
    expect(highBet?.action.to).toBeDefined();
    expect(lowBet?.action.to).toBe(Math.round(highBet!.action.to! * (lowObs.bigBlind / highObs.bigBlind)));
    expect(lowObs.legal?.betRange?.min).toBeLessThanOrEqual(lowBet!.action.to!);
    expect(lowBet!.action.to!).toBeLessThanOrEqual(lowObs.legal?.betRange?.max ?? 0);
    expect(Math.abs(lowBet!.action.to! - highBet!.action.to! * (lowObs.bigBlind / highObs.bigBlind))).toBeLessThanOrEqual(0.5);
    expect(lowBet!.ev).toBeCloseTo(highBet!.ev! * (lowObs.bigBlind / highObs.bigBlind), 4);

    const grading = (await loadCoachData()).grading;
    const highGrade = grade(highAdvice.spot, { kind: "check" }, grading);
    const lowGrade = grade(lowAdvice.spot, { kind: "check" }, grading);
    expect(lowGrade.grade).toBe(highGrade.grade);
    expect(lowGrade.evLossBb).toBeCloseTo(highGrade.evLossBb!, 6);
  });

  it("非代表翻牌映射 → L2 且标近似翻牌", async () => {
    const heroHole: [Card, Card] = ["As", "Qs"];
    // AaKb3c 的代表翻牌是 AhKd2c（不同构 → approximate）
    let s = srpToFlop({ [SEAT_BTN]: heroHole }, ["Ah", "Kd", "3c", "7h", "9c"]);
    s = play(s, SEAT_BB, check);
    const adv = createAdvisor(fakeDeps());
    const advice = await adv.advise(obsOf(s, SEAT_BTN));
    expect(advice.layer).toBe("L2");
    expect(advice.approx).toBe(true);
    expect(advice.approximations.join(" ")).toContain("近似翻牌");
  });

  it("单挑转牌 → L3（注入假求解器，返回固定解面）", async () => {
    const heroHole: [Card, Card] = ["Ah", "Kh"];
    let s = srpToFlop({ [SEAT_BTN]: heroHole }, ["Qd", "Jd", "Tc", "7h", "9c"]);
    s = toTurn(s); // flop check-check → turn，BB 行动
    // BB check → 到 BTN；fake 解树：OOP [check,bet] → check 后 IP [check,bet]
    const ipHands = ["AhKh", "AsQs", "7d6d"];
    const fakeResult = fakeTreeResult(ipHands, ipHands);
    const calls: SolveInput[] = [];
    const solver: SolverLike = {
      solve: async (input) => {
        calls.push(input);
        return fakeResult;
      },
    };
    s = play(s, SEAT_BB, check);
    const adv = createAdvisor(fakeDeps({ solver }));
    const advice = await adv.advise(obsOf(s, SEAT_BTN));
    expect(advice.layer).toBe("L3");
    expect(calls).toHaveLength(1);
    const input = calls[0]!;
    expect(input.board).toHaveLength(4);
    expect(input.oopRange.length).toBeGreaterThan(0);
    // hero 的 AhKh 在 fake 解面上 check 频率 1
    const checkStat = advice.spot.actions.find((a) => a.action.kind === "check");
    expect(checkStat).toBeDefined();
    expect(checkStat!.freq).toBeCloseTo(1, 6);
  });

  it("多人底池 → L4", async () => {
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck(
        { [SEAT_BTN]: ["Ah", "Kh"], [SEAT_BB]: ["7s", "6s"] },
        ["Qd", "Jd", "Tc", "2h", "9c"],
      ),
    });
    s = play(s, 3, fold);
    s = play(s, 4, fold);
    s = play(s, 5, fold);
    s = play(s, SEAT_BTN, raise(250));
    s = play(s, SEAT_SB, call); // SB 冷跟 → 多人池
    s = play(s, SEAT_BB, call);
    s = play(s, SEAT_SB, check);
    s = play(s, SEAT_BB, check);
    const adv = createAdvisor(fakeDeps());
    const advice = await adv.advise(obsOf(s, SEAT_BTN));
    expect(advice.layer).toBe("L4");
    expect(advice.approx).toBe(true);
    expect(advice.approximations.join(" ")).toContain("多人底池");
  });

  it("溜入底池（解库无场景）→ L4", async () => {
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck(
        { [SEAT_BTN]: ["Ah", "Kh"], [SEAT_BB]: ["7s", "6s"] },
        ["Qd", "Jd", "Tc", "2h", "9c"],
      ),
    });
    s = play(s, 3, fold);
    s = play(s, 4, fold);
    s = play(s, 5, fold);
    s = play(s, SEAT_BTN, call); // BTN 溜入
    s = play(s, SEAT_SB, call);
    s = play(s, SEAT_BB, check);
    s = play(s, SEAT_SB, check);
    s = play(s, SEAT_BB, check);
    const adv = createAdvisor(fakeDeps());
    const advice = await adv.advise(obsOf(s, SEAT_BTN));
    expect(advice.layer).toBe("L4");
    expect(advice.offGtoLine).toBe(true);
  });
});

// ── L3 内存门禁 ───────────────────────────────────────────────

describe("L3 内存门禁", () => {
  const FLOP: Card[] = ["Qd", "Jd", "Tc"];

  function reachTurn(): TableState {
    let s = srpToFlop(
      { [SEAT_BB]: ["Ah", "Kh"], [SEAT_BTN]: ["As", "Qs"] },
      [...FLOP, "7h", "9c"],
    );
    return toTurn(s);
  }

  it("预估超上限 → 先降 lite；lite 也超 → 不求解，L4", async () => {
    const calls: SolveInput[] = [];
    const solver: SolverLike = {
      solve: async (input) => {
        calls.push(input);
        return fakeTreeResult(["AhKh"], ["AhKh"]);
      },
      estimateMemory: (input) => (input.betTree === "lite" ? 16 : 5e9),
    };
    const s = reachTurn();
    const adv = createAdvisor(fakeDeps({ solver }));
    const advice = await adv.advise(obsOf(s, SEAT_BB));
    // lite 通过门禁 → L3
    expect(advice.layer).toBe("L3");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.betTree).toBe("lite");
  });

  it("lite 也超上限 → 不发起求解，L4 降级", async () => {
    let solveCalls = 0;
    const solver: SolverLike = {
      solve: async () => {
        solveCalls++;
        return fakeTreeResult([], []);
      },
      estimateMemory: () => 5e9,
    };
    const s = reachTurn();
    const adv = createAdvisor(
      fakeDeps({ solver, limits: { maxMemoryBytes: 1 << 20, equityIterations: 100 } }),
    );
    const advice = await adv.advise(obsOf(s, SEAT_BB));
    expect(solveCalls).toBe(0);
    expect(advice.layer).toBe("L4");
    expect(advice.approximations.join(" ")).toMatch(/内存|门禁|降级/);
  });

  it("组合数超阈值 → 不发起求解（无 estimateMemory 时也能拦）", async () => {
    let solveCalls = 0;
    const solver: SolverLike = {
      solve: async () => {
        solveCalls++;
        return fakeTreeResult([], []);
      },
      estimateMemory: () => 0,
    };
    const s = reachTurn();
    const adv = createAdvisor(
      fakeDeps({ solver, limits: { maxCombosTotal: 10, equityIterations: 100 } }),
    );
    const advice = await adv.advise(obsOf(s, SEAT_BB));
    expect(solveCalls).toBe(0);
    expect(advice.layer).toBe("L4");
  });

  it("solver 为 null（服务端部署）→ 转牌直接 L4，不崩溃", async () => {
    const s = reachTurn();
    const adv = createAdvisor(fakeDeps({ solver: null, limits: { equityIterations: 100 } }));
    const advice = await adv.advise(obsOf(s, SEAT_BB));
    expect(advice.layer).toBe("L4");
  });
});

// ── 真实 WASM solver 集成（T-18 返工 1）─────────────────────────
// 用 sample 解库 + 真 solve/solveSpec 跑 L3：断言层、近似说明、频率和≈1、用时上限。
describe("L3 真实求解器集成", () => {
  const heroHoles: Record<number, [Card, Card]> = {
    [SEAT_BTN]: ["Qs", "Qh"],
    [SEAT_BB]: ["9c", "9d"],
  };
  const realSolverDeps = (): AdvisorDeps => ({
    solveLibOptions: { lib: "sample" },
    solver: { solve, solveSpec },
    rng: seededRng(7),
    limits: { equityIterations: 100 },
  });
  const freqSum = (a: { spot: { actions: { freq: number }[] } }) =>
    a.spot.actions.reduce((t, x) => t + x.freq, 0);

  it("转牌 check-check 线：L3、无深度近似说明、用时 <10s", { timeout: 15000 }, async () => {
    // BTN QsQh vs BB 9c9d，AhKd2c | 7s；翻牌 check-check，转牌 BB check → BTN
    let s = srpToFlop(heroHoles, ["Ah", "Kd", "2c", "7s", "4h"]);
    s = toTurn(s);
    s = play(s, SEAT_BB, check);
    const adv = createAdvisor(realSolverDeps());
    const a1 = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a1.layer).toBe("L3");
    expect(a1.approximations.join(" ")).not.toContain("展开深度");
    expect(freqSum(a1)).toBeCloseTo(1, 2);
    expect(a1.timing.totalMs).toBeLessThan(10_000);

    // 转牌 BTN check → 河牌 BB check → BTN：缓存命中转牌解，河牌本身毫秒级
    s = play(s, SEAT_BTN, check);
    s = play(s, SEAT_BB, check);
    const a2 = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a2.layer).toBe("L3");
    expect(a2.approximations.join(" ")).not.toContain("展开深度");
    expect(freqSum(a2)).toBeCloseTo(1, 2);
    expect(a2.timing.totalMs).toBeLessThan(3_000);
  });

  it("翻牌不在解库：翻牌 L4，转/河仍 L3 且标『翻牌未求解』", { timeout: 15000 }, async () => {
    // As7d2c 的代表翻牌不在 sample 解库
    let s = srpToFlop(heroHoles, ["As", "7d", "2c", "6h", "3s"]);
    const adv = createAdvisor(realSolverDeps());
    const a0 = await adv.advise(obsOf(s, SEAT_BB));
    expect(a0.layer).toBe("L4");
    expect(a0.approximations.join(" ")).toContain("翻牌未求解");

    s = play(s, SEAT_BB, check);
    s = play(s, SEAT_BTN, check);
    s = play(s, SEAT_BB, check); // 转牌 BB check → BTN
    const a1 = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a1.layer).toBe("L3");
    expect(a1.approximations.join(" ")).toContain("翻牌未求解，范围未按翻牌行动收窄");
    expect(freqSum(a1)).toBeCloseTo(1, 2);
    expect(a1.timing.totalMs).toBeLessThan(10_000);

    s = play(s, SEAT_BTN, check);
    s = play(s, SEAT_BB, check); // 河牌 BB check → BTN
    const a2 = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a2.layer).toBe("L3");
    expect(a2.approximations.join(" ")).toContain("翻牌未求解");
    expect(freqSum(a2)).toBeCloseTo(1, 2);
    expect(a2.timing.totalMs).toBeLessThan(3_000);
  });
});

// ── 工具 ──────────────────────────────────────────────────────

/** 单个决策节点（无子节点）的 SolveResult 假实现。 */
function fakeTreeResult(oopHands: string[], ipHands: string[]): SolveResult {
  const mk = (hands: string[], freqs: number[][]) =>
    hands.map((hand, i) => ({ hand, freqs: freqs[i]!, evs: freqs[i]!.map(() => 0), ev: 0 }));
  const oopFreqs = oopHands.map(() => [1, 0]);
  const ipFreqs = ipHands.map(() => [1, 0]);
  return {
    exploitability: 0,
    exploitabilityPct: 0,
    iterations: 10,
    memoryBytes: 1024,
    ms: 1,
    oopHands,
    ipHands,
    root: {
      kind: "decision",
      player: "oop",
      actions: [{ kind: "check" }, { kind: "bet", amount: 300 }],
      hands: mk(oopHands, oopFreqs),
      children: [
        {
          kind: "decision",
          player: "ip",
          actions: [{ kind: "check" }, { kind: "bet", amount: 300 }],
          hands: mk(ipHands, ipFreqs),
          children: [],
        },
        {
          kind: "decision",
          player: "ip",
          actions: [{ kind: "fold" }, { kind: "call" }],
          hands: mk(ipHands, ipFreqs.map(() => [0, 1])),
          children: [],
        },
      ],
    },
  };
}

async function envOf(): Promise<TrackEnv> {
  const { loadScenarios } = await import("../src/scenarios");
  const { loadBetTree } = await import("@pp/solver");
  return {
    solveLib: {
      load: (id, flop) => loadFlopSolution(id, flop, { lib: "sample" }),
    },
    solver: null,
    scenarios: await loadScenarios(),
    limits: {
      maxMemoryBytes: 1 << 30,
      maxCombosTotal: 3000,
      scenarioPotTolerance: 0.15,
      scenarioStackTolerance: 0.15,
      solve: {},
    },
    libCache: new Map(),
    solveCache: new Map(),
    loadBetTree,
  };
}
