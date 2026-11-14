// 面对 4bet 全下：advisor 调度层 ↔ classifyPreflopSpot 交叉核对。
// 三类真实引擎构造的 Observation：
//   - 上游有全下表的位置对（CO vs UTG、SB vs HJ）→ L1 全下表频率；
//   - 上游缺线、查询层 synthetic fallback（BTN vs UTG）→ 合成表频率 + 近似标记；
//   - 定尺 4bet 对照（CO vs UTG 4bet 到 16bb）→ 仍走旧定尺表。
// 所有 obs 都由真引擎推出（注入 deck 固定底牌）；solver:null + sample 解库，
// 不触发任何实时求解。
import { describe, expect, it } from "vitest";
import {
  applyAction,
  createTable,
  observe,
  sitDown,
  startHand,
  type Action,
  type TableState,
} from "@pp/engine";
import {
  FULL_DECK,
  removeBlocked,
  seededRng,
  type Card,
  type HandClass,
  type WeightedCombo,
} from "@pp/evaluator";
import {
  classifyPreflopSpot,
  getPreflopTable,
  isSyntheticPreflopTable,
  rangeOf,
  type PreflopActionName,
  type PreflopTable,
} from "@pp/strategy";
import {
  createAdvisor,
  trackHand,
  type Advice,
  type AdvisorDeps,
  type TrackEnv,
} from "../src/index";

const SB = 50;
const BB = 100;
const STACK = 10_000; // 100bb

// 座位布局：button=0 → 0=BTN,1=SB,2=BB,3=UTG,4=HJ,5=CO。
const SEAT_BTN = 0;
const SEAT_SB = 1;
const SEAT_BB = 2;
const SEAT_UTG = 3;
const SEAT_HJ = 4;
const SEAT_CO = 5;

const fold: Action = { type: "fold" };
const raise = (to: number): Action => ({ type: "raise", to });

function makeTable(): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: SB, bigBlind: BB });
  for (let i = 0; i < 6; i++) {
    s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack: STACK });
  }
  return s;
}

const DEAL_ORDER = [1, 2, 3, 4, 5, 0];

function buildDeck(holes: Record<number, [Card, Card]>, board: Card[]): Card[] {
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

const play = (s: TableState, seat: number, a: Action) => applyAction(s, seat, a);
const BOARD: Card[] = ["2c", "3d", "4h", "5s", "6c"];

/** UTG 开 2bb → HJ 弃 → CO 3bet 6bb → BTN/SB/BB 弃 → UTG 4bet 到 to。轮到 CO。 */
function coVsUtg4bet(to: number, heroHole: [Card, Card]): TableState {
  let s = startHand(makeTable(), seededRng(7), {
    deck: buildDeck({ [SEAT_CO]: heroHole }, BOARD),
  });
  s = play(s, SEAT_UTG, raise(200)); // rfi UTG 表尺度 = 2bb
  s = play(s, SEAT_HJ, fold);
  s = play(s, SEAT_CO, raise(600)); // vs-rfi CO-vs-UTG 表尺度 = 6bb
  for (const seat of [SEAT_BTN, SEAT_SB, SEAT_BB]) s = play(s, seat, fold);
  s = play(s, SEAT_UTG, raise(to));
  return s;
}

/** UTG 开 2bb → HJ/CO 弃 → BTN 3bet 6bb → SB/BB 弃 → UTG 4bet 全下。轮到 BTN。 */
function btnVsUtgJam(heroHole: [Card, Card]): TableState {
  let s = startHand(makeTable(), seededRng(7), {
    deck: buildDeck({ [SEAT_BTN]: heroHole }, BOARD),
  });
  s = play(s, SEAT_UTG, raise(200));
  s = play(s, SEAT_HJ, fold);
  s = play(s, SEAT_CO, fold);
  s = play(s, SEAT_BTN, raise(600)); // vs-rfi BTN-vs-UTG 表尺度 = 6bb
  s = play(s, SEAT_SB, fold);
  s = play(s, SEAT_BB, fold);
  s = play(s, SEAT_UTG, raise(STACK));
  return s;
}

/** UTG 弃 → HJ 开 2bb → CO/BTN 弃 → SB 3bet 9bb → BB 弃 → HJ 4bet 全下。轮到 SB。 */
function sbVsHjJam(heroHole: [Card, Card]): TableState {
  let s = startHand(makeTable(), seededRng(7), {
    deck: buildDeck({ [SEAT_SB]: heroHole }, BOARD),
  });
  s = play(s, SEAT_UTG, fold);
  s = play(s, SEAT_HJ, raise(200)); // rfi HJ 表尺度 = 2bb
  s = play(s, SEAT_CO, fold);
  s = play(s, SEAT_BTN, fold);
  s = play(s, SEAT_SB, raise(900)); // vs-rfi SB-vs-HJ 表尺度 = 9bb
  s = play(s, SEAT_BB, fold);
  s = play(s, SEAT_HJ, raise(STACK));
  return s;
}

function fakeDeps(overrides: Partial<AdvisorDeps> = {}): AdvisorDeps {
  return {
    solveLibOptions: { lib: "sample" },
    solver: null,
    limits: { equityIterations: 200 },
    ...overrides,
  };
}

/** advice.spot.actions 的每个动作频率 = 表里该类别的频率（未列出的动作 = 0）。 */
function expectActionsMatchTable(
  advice: Advice,
  table: PreflopTable,
  hc: HandClass,
): void {
  const freqs = table.strategy[hc] ?? { fold: 1 };
  const byKind = new Map<string, number>(
    advice.spot.actions.map((a) => [a.action.kind, a.freq]),
  );
  for (const [k, f] of byKind) {
    expect(f, `${table.id} ${hc} action ${k}`).toBeCloseTo(
      freqs[k as PreflopActionName] ?? 0,
      10,
    );
  }
  for (const [k, f] of Object.entries(freqs)) {
    expect(byKind.get(k) ?? 0, `${table.id} ${hc} missing action ${k}`).toBeCloseTo(
      f ?? 0,
      10,
    );
  }
}

const rangeMap = (r: readonly WeightedCombo[]): Map<string, number> => {
  const m = new Map<string, number>();
  for (const wc of r) {
    const k = [...wc.cards].sort().join("|");
    m.set(k, (m.get(k) ?? 0) + wc.weight);
  }
  return m;
};

function expectRangesClose(actual: Map<string, number>, expected: Map<string, number>) {
  expect(actual.size).toBe(expected.size);
  for (const [k, w] of expected) {
    expect(actual.get(k), `combo ${k}`).toBeCloseTo(w, 6);
  }
}

async function envOf(): Promise<TrackEnv> {
  const { loadScenarios } = await import("../src/scenarios");
  const { loadBetTree, loadFlopSolution } = await import("@pp/solver");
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

describe("advisor：vs-4bet 全下", () => {
  it("真全下表（CO vs UTG）：AA → L1，频率 = getPreflopTable({facing:'allin'})", async () => {
    const heroHole: [Card, Card] = ["Ah", "Ac"];
    const obs = observe(coVsUtg4bet(STACK, heroHole), SEAT_CO);
    // 交叉核对：classifyPreflopSpot 识别出 facing:"allin"
    const spot = classifyPreflopSpot(obs);
    expect(spot).toEqual({
      kind: "vs-4bet",
      hero: "CO",
      fourBettor: "UTG",
      facing: "allin",
    });
    const table = getPreflopTable(spot!)!;
    expect(isSyntheticPreflopTable(table)).toBe(false);

    const advice = await createAdvisor(fakeDeps()).advise(obs);
    expect(advice.layer).toBe("L1");
    // 全下表只含 fold/call，AA 必跟
    expect(advice.spot.actions).toEqual([{ action: { kind: "call" }, freq: 1, ev: null }]);
    expectActionsMatchTable(advice, table, "AA");
    // 走标准表尺度/全下不产生近似说明（全下不按定尺尺度比）
    expect(advice.approx).toBe(false);
    expect(advice.approximations.join(" ")).not.toMatch(/合成|偏离/);
  });

  it("真全下表混合频率（SB vs HJ）：TT = fold 1/6 + call 5/6，且不同于定尺表", async () => {
    const heroHole: [Card, Card] = ["Ts", "Td"];
    const obs = observe(sbVsHjJam(heroHole), SEAT_SB);
    const spot = classifyPreflopSpot(obs);
    expect(spot).toEqual({
      kind: "vs-4bet",
      hero: "SB",
      fourBettor: "HJ",
      facing: "allin",
    });
    const table = getPreflopTable(spot!)!;

    const advice = await createAdvisor(fakeDeps()).advise(obs);
    expect(advice.layer).toBe("L1");
    expect(advice.approx).toBe(false);
    const stat = (k: string) => advice.spot.actions.find((a) => a.action.kind === k)?.freq;
    expect(stat("call")).toBeCloseTo(5 / 6, 5);
    expect(stat("fold")).toBeCloseTo(1 / 6, 5);
    expect(stat("allin")).toBeUndefined();
    expectActionsMatchTable(advice, table, "TT");
    // 定尺表里 TT 是 100% call —— 证明确实没走定尺表
    const sized = getPreflopTable({ kind: "vs-4bet", hero: "SB", fourBettor: "HJ" })!;
    expect(sized.strategy.TT).toEqual({ call: 1 });
  });

  it("4bet 加到 ≥90% 有效筹码（非整堆）也走全下表", async () => {
    const obs = observe(coVsUtg4bet(9000, ["Ah", "Ac"]), SEAT_CO); // 90% × 10000
    const spot = classifyPreflopSpot(obs);
    expect(spot).toEqual({
      kind: "vs-4bet",
      hero: "CO",
      fourBettor: "UTG",
      facing: "allin",
    });
    const advice = await createAdvisor(fakeDeps()).advise(obs);
    expect(advice.layer).toBe("L1");
    // 英雄侧查的是全下表：AA 只能 fold/call，call 1
    expect(advice.spot.actions).toEqual([{ action: { kind: "call" }, freq: 1, ev: null }]);
    // 但 4bet 方留 10bb 零头的 90bb 加注不是表内 16bb 尺度 → tracker 尺度近似说明
    expect(advice.approximations.join(" ")).toMatch(/尺度|偏离/);
  });

  it("对手 4bet 全下后，tracker 中对手范围 = vs-3bet 全下列（扣 hero 底牌）", async () => {
    const heroHole: [Card, Card] = ["Ah", "Ac"];
    const obs = observe(coVsUtg4bet(STACK, heroHole), SEAT_CO);
    const advice = await createAdvisor(fakeDeps()).advise(obs);
    // UTG 面对 CO 的 3bet 时全下 → vs-3bet UTG-vs-CO 表的 allin 范围
    const want = rangeMap(
      removeBlocked(
        rangeOf({ kind: "vs-3bet", hero: "UTG", threeBettor: "CO" }, "allin"),
        heroHole,
      ),
    );
    expectRangesClose(rangeMap(advice.ranges[SEAT_UTG]!), want);
    // hero（CO）自己的范围 = vs-rfi 的 3bet（raise）范围
    const heroWant = rangeMap(
      rangeOf({ kind: "vs-rfi", hero: "CO", opener: "UTG" }, "raise"),
    );
    expectRangesClose(rangeMap(advice.ranges[SEAT_CO]!), heroWant);
  });

  it("缺线位置对（BTN vs UTG）：合成表频率 + Advice 明确标近似", async () => {
    const heroHole: [Card, Card] = ["As", "9s"]; // 合成表里 A9s = fold .5 / call .5
    const obs = observe(btnVsUtgJam(heroHole), SEAT_BTN);
    const spot = classifyPreflopSpot(obs);
    expect(spot).toEqual({
      kind: "vs-4bet",
      hero: "BTN",
      fourBettor: "UTG",
      facing: "allin",
    });
    const table = getPreflopTable(spot!)!;
    expect(isSyntheticPreflopTable(table)).toBe(true);

    const advice = await createAdvisor(fakeDeps()).advise(obs);
    expect(advice.layer).toBe("L1");
    expect(advice.spot.approximate).toBe(true);
    expect(advice.approx).toBe(true);
    expect(advice.approximations.join(" ")).toMatch(/合成/);
    expectActionsMatchTable(advice, table, "A9s");
    const stat = (k: string) => advice.spot.actions.find((a) => a.action.kind === k)?.freq;
    expect(stat("fold")).toBeCloseTo(0.5, 6);
    expect(stat("call")).toBeCloseTo(0.5, 6);
  });

  it("合成表（BTN vs CO 同样缺线）：AA → call 1，近似标记不丢", async () => {
    // CO 开 2.5bb → BTN 3bet 7.5bb → 盲注弃 → CO 4bet 全下。轮到 BTN。
    let s = startHand(makeTable(), seededRng(7), {
      deck: buildDeck({ [SEAT_BTN]: ["Ah", "Ac"] }, BOARD),
    });
    s = play(s, SEAT_UTG, fold);
    s = play(s, SEAT_HJ, fold);
    s = play(s, SEAT_CO, raise(250)); // rfi CO 表尺度 = 2.5bb
    s = play(s, SEAT_BTN, raise(750)); // vs-rfi BTN-vs-CO 表尺度 = 7.5bb
    s = play(s, SEAT_SB, fold);
    s = play(s, SEAT_BB, fold);
    s = play(s, SEAT_CO, raise(STACK));
    const obs = observe(s, SEAT_BTN);
    const spot = classifyPreflopSpot(obs);
    expect(spot).toEqual({
      kind: "vs-4bet",
      hero: "BTN",
      fourBettor: "CO",
      facing: "allin",
    });
    const table = getPreflopTable(spot!)!;
    expect(isSyntheticPreflopTable(table)).toBe(true);

    const advice = await createAdvisor(fakeDeps()).advise(obs);
    expect(advice.layer).toBe("L1");
    expect(advice.approx).toBe(true);
    expect(advice.approximations.join(" ")).toMatch(/合成/);
    expectActionsMatchTable(advice, table, "AA");
    expect(advice.spot.actions).toEqual([{ action: { kind: "call" }, freq: 1, ev: null }]);
  });

  it("英雄跟注全下后：caller 范围收窄到全下表的 call 列（非定尺表）", async () => {
    const heroHole: [Card, Card] = ["Ah", "Ac"];
    let s = coVsUtg4bet(STACK, heroHole);
    s = play(s, SEAT_CO, { type: "call" }); // 跟注全下 → 后续无决策点，直接看 trackHand
    const obs = observe(s, SEAT_CO);
    const env = await envOf();
    const track = await trackHand(obs, env);
    // 全下表 CO-vs-UTG 的 call 列含 AA（call:1）；定尺表 call 列没有 AA（AA 是 allin:1）。
    const allinCall = removeBlocked(
      rangeOf(
        { kind: "vs-4bet", hero: "CO", fourBettor: "UTG", facing: "allin" },
        "call",
      ),
      BOARD,
    );
    expectRangesClose(rangeMap(track.ranges.get(SEAT_CO)!), rangeMap(allinCall));
    // AA 组合确实在 caller 范围里（定尺表口径下它们会被剔除）
    const aa = (track.ranges.get(SEAT_CO) ?? []).filter((wc) =>
      wc.cards.every((c) => c[0] === "A"),
    );
    expect(aa.length).toBeGreaterThan(0);
    // 全下-跟注是主线动作：不产生「call 不在表内」的偏离标记
    expect(track.notes.join(" ")).not.toContain("call 不在表内");
    expect(track.offGtoLine).toBe(false);
  });

  it("定尺 4bet 对照（CO vs UTG 4bet 到 16bb）：仍走定尺表，不误走全下", async () => {
    const heroHole: [Card, Card] = ["Ah", "Ac"];
    const obs = observe(coVsUtg4bet(1600, heroHole), SEAT_CO); // vs-3bet UTG-vs-CO 表尺度 = 16bb
    const spot = classifyPreflopSpot(obs);
    expect(spot).toEqual({ kind: "vs-4bet", hero: "CO", fourBettor: "UTG" }); // 无 facing
    const table = getPreflopTable(spot!)!;

    const advice = await createAdvisor(fakeDeps()).advise(obs);
    expect(advice.layer).toBe("L1");
    expect(advice.approx).toBe(false);
    // 定尺表里 AA = 5bet 全下（allin:1）；全下表里 AA = call:1
    expect(advice.spot.actions).toEqual([{ action: { kind: "allin" }, freq: 1, ev: null }]);
    expectActionsMatchTable(advice, table, "AA");
    // 与全下表确实不同
    const allin = getPreflopTable({
      kind: "vs-4bet",
      hero: "CO",
      fourBettor: "UTG",
      facing: "allin",
    })!;
    expect(allin.strategy.AA).toEqual({ call: 1 });
  });
});
