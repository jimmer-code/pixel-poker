// 面对 4bet 全下（facing:"allin"）的范围表与局面识别。
// 上游 Leakproof 13 条全下线的位置对；定尺表的行为由既有测试保证，这里只覆盖新增部分。
import { describe, expect, it } from "vitest";
import { handClassOf, seededRng } from "@pp/evaluator";
import {
  applyAction,
  createTable,
  observe,
  sitDown,
  startHand,
  type SeatIndex,
  type TableState,
} from "@pp/engine";
import {
  classifyPreflopSpot,
  getPreflopTable,
  isSyntheticPreflopTable,
  PREFLOP_TABLES_ALL,
  PREFLOP_TABLES_VS4BET_ALLIN,
  preflopFrequencies,
  rangeOf,
  VS_4BET_ALLIN_MIN_EFFECTIVE_RATIO,
  type Position6,
  type PreflopSpot,
} from "../src/index";

// 上游 13 条全下线的 (hero, fourBettor) 位置对（hero = 3bet 者，被 4bet 全下）。
const ALLIN_PAIRS: [Position6, Position6][] = [
  ["BB", "SB"],
  ["BB", "BTN"],
  ["SB", "BTN"],
  ["BB", "CO"],
  ["SB", "CO"],
  ["BB", "HJ"],
  ["SB", "HJ"],
  ["BTN", "HJ"],
  ["CO", "HJ"],
  ["BB", "UTG"],
  ["SB", "UTG"],
  ["CO", "UTG"],
  ["HJ", "UTG"],
];
// 上游没有全下线的两对：BTN 3bet 后被 UTG / CO 4bet。
const MISSING_PAIRS: [Position6, Position6][] = [
  ["BTN", "UTG"],
  ["BTN", "CO"],
];

const spot = (hero: Position6, fourBettor: Position6, allin: boolean): PreflopSpot => ({
  kind: "vs-4bet",
  hero,
  fourBettor,
  ...(allin ? { facing: "allin" as const } : {}),
});

describe("vs-4bet 全下表", () => {
  it("13 条全下线都能查到，id 与 spot 对应且无重复", () => {
    expect(PREFLOP_TABLES_VS4BET_ALLIN).toHaveLength(13);
    expect(PREFLOP_TABLES_ALL).toHaveLength(78);
    const ids = new Set(PREFLOP_TABLES_VS4BET_ALLIN.map((t) => t.id));
    expect(ids.size).toBe(13);
    for (const [hero, fourBettor] of ALLIN_PAIRS) {
      const t = getPreflopTable(spot(hero, fourBettor, true));
      expect(t, `${hero}-vs-${fourBettor}`).not.toBeNull();
      expect(t!.spot).toEqual(spot(hero, fourBettor, true));
      expect(t!.source.title).toContain("Leakproof");
    }
  });

  it("上游没有全下线的位置对由定尺表合成兜底（synthetic:true）", () => {
    for (const [hero, fourBettor] of MISSING_PAIRS) {
      const t = getPreflopTable(spot(hero, fourBettor, true));
      expect(t, `${hero}-vs-${fourBettor}`).not.toBeNull();
      expect(t!.synthetic).toBe(true);
      expect(isSyntheticPreflopTable(t!)).toBe(true);
      expect(t!.id).toMatch(/-synth$/);
      expect(t!.spot).toEqual(spot(hero, fourBettor, true));
      // 定尺表仍在，且真表不是合成表
      const sized = getPreflopTable(spot(hero, fourBettor, false))!;
      expect(isSyntheticPreflopTable(sized)).toBe(false);
    }
    // PREFLOP_TABLES_ALL 保持 78 张真实转换表，不含合成表
    expect(PREFLOP_TABLES_ALL).toHaveLength(78);
    expect(PREFLOP_TABLES_ALL.every((t) => !isSyntheticPreflopTable(t))).toBe(true);
  });

  it("每张表只含 call / fold，频率和为 1", () => {
    for (const t of PREFLOP_TABLES_VS4BET_ALLIN) {
      for (const [hc, freqs] of Object.entries(t.strategy)) {
        for (const [a, f] of Object.entries(freqs)) {
          expect(["call", "fold"], `${t.id} ${hc} ${a}`).toContain(a);
          expect(f, `${t.id} ${hc} ${a}`).toBeGreaterThan(0);
          expect(f, `${t.id} ${hc} ${a}`).toBeLessThanOrEqual(1);
        }
        const sum = (freqs.call ?? 0) + (freqs.fold ?? 0);
        expect(Math.abs(sum - 1), `${t.id} ${hc}`).toBeLessThan(1e-5);
      }
    }
  });

  it("常识点：AA 在所有全下表 100% 跟注，72o 100% 弃牌", () => {
    for (const [hero, fourBettor] of ALLIN_PAIRS) {
      const s = spot(hero, fourBettor, true);
      expect(preflopFrequencies(s, "AA"), `${hero}-vs-${fourBettor} AA`).toEqual({ call: 1 });
      expect(preflopFrequencies(s, "KK"), `${hero}-vs-${fourBettor} KK`).toEqual({ call: 1 });
      expect(preflopFrequencies(s, "72o"), `${hero}-vs-${fourBettor} 72o`).toEqual({ fold: 1 });
    }
    // 混合频率抽查：SB vs HJ 的 TT = fold 1/6 + call 5/6
    const tt = preflopFrequencies(spot("SB", "HJ", true), "TT");
    expect(tt.fold).toBeCloseTo(1 / 6, 5);
    expect(tt.call).toBeCloseTo(5 / 6, 5);
    // BB vs SB 的 A8s 面对全下 100% 弃牌（定尺表里它反而 75% 再加注，两表确实不同）
    expect(preflopFrequencies(spot("BB", "SB", true), "A8s")).toEqual({ fold: 1 });
    expect(preflopFrequencies(spot("BB", "SB", false), "A8s").allin).toBeGreaterThan(0);
  });

  it("facing 缺省与 \"sized\" 都返回定尺表，与全下表是两张不同的表", () => {
    const sized = getPreflopTable(spot("BB", "SB", false))!;
    const sizedExplicit = getPreflopTable({
      kind: "vs-4bet",
      hero: "BB",
      fourBettor: "SB",
      facing: "sized",
    })!;
    const allin = getPreflopTable(spot("BB", "SB", true))!;
    expect(sized).toBe(sizedExplicit);
    expect(sized).not.toBe(allin);
    if (sized.spot.kind !== "vs-4bet" || allin.spot.kind !== "vs-4bet") {
      throw new Error("expected vs-4bet tables");
    }
    expect(sized.spot.facing).toBeUndefined();
    expect(allin.spot.facing).toBe("allin");
    // 定尺表保留 allin 动作，全下表只有 call/fold
    expect(sized.strategy.AA).toEqual({ allin: 1 });
    expect(allin.strategy.AA).toEqual({ call: 1 });
  });

  it("rangeOf：全下表的 call 范围有组合，raise/allin 为空", () => {
    const s = spot("BB", "SB", true);
    const calls = rangeOf(s, "call");
    expect(calls.length).toBeGreaterThan(0);
    const aa = calls.filter((w) => handClassOf(w.cards[0], w.cards[1]) === "AA");
    expect(aa).toHaveLength(6);
    for (const w of aa) expect(w.weight).toBeCloseTo(1, 10);
    expect(rangeOf(s, "raise")).toHaveLength(0);
    expect(rangeOf(s, "allin")).toHaveLength(0);
  });
});

describe("合成兜底表（上游缺线的 vs-4bet 全下）", () => {
  it("两张合成表只含 call / fold，频率和为 1", () => {
    for (const [hero, fourBettor] of MISSING_PAIRS) {
      const t = getPreflopTable(spot(hero, fourBettor, true))!;
      for (const [hc, freqs] of Object.entries(t.strategy)) {
        for (const a of Object.keys(freqs)) {
          expect(["call", "fold"], `${t.id} ${hc} ${a}`).toContain(a);
        }
        const sum = (freqs.call ?? 0) + (freqs.fold ?? 0);
        expect(Math.abs(sum - 1), `${t.id} ${hc}`).toBeLessThan(1e-5);
      }
    }
  });

  it("常识点：AA 必跟、72o 必弃", () => {
    for (const [hero, fourBettor] of MISSING_PAIRS) {
      const s = spot(hero, fourBettor, true);
      expect(preflopFrequencies(s, "AA"), `${hero}-vs-${fourBettor} AA`).toEqual({ call: 1 });
      expect(preflopFrequencies(s, "72o"), `${hero}-vs-${fourBettor} 72o`).toEqual({ fold: 1 });
    }
  });

  it("继续比例 = 定尺表 call+allin(+raise)，fold 与定尺表一致", () => {
    for (const [hero, fourBettor] of MISSING_PAIRS) {
      const sized = getPreflopTable(spot(hero, fourBettor, false))!;
      const synth = getPreflopTable(spot(hero, fourBettor, true))!;
      const classes = new Set([
        ...Object.keys(sized.strategy),
        ...Object.keys(synth.strategy),
      ]) as Set<keyof typeof sized.strategy>;
      for (const hc of classes) {
        const sf = sized.strategy[hc] ?? {};
        const yf = synth.strategy[hc] ?? {};
        const continueShare = (sf.call ?? 0) + (sf.allin ?? 0) + (sf.raise ?? 0);
        expect(yf.call ?? 0, `${synth.id} ${hc}`).toBeCloseTo(continueShare, 10);
        expect(yf.fold ?? 0, `${synth.id} ${hc}`).toBeCloseTo(sf.fold ?? 0, 10);
      }
      // reach 沿用定尺表（同一条 3bet 路线）
      expect(synth.reach).toBe(sized.reach);
    }
  });
});

// ── 用真实引擎构造 4bet 全下局面 ───────────────────────────────
// 6 人桌 seats 0–5，button=0：0=BTN,1=SB,2=BB,3=UTG,4=HJ,5=CO。
const UTG = 3, CO = 5;
const raiseTo = (to: number) => ({ type: "raise", to }) as const;

function table6(stack = 1000): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: 5, bigBlind: 10 });
  for (let i = 0; i < 6; i++) {
    s = sitDown(s, i, { playerId: `p${i}`, name: `p${i}`, stack });
  }
  return startHand(s, seededRng(7));
}

/** UTG 开池、CO 3bet、UTG 再 4bet 到 to，轮到 CO 决策。 */
function vs4betState(to: number, stacks: { hero?: number; villain?: number } = {}): TableState {
  const heroStack = stacks.hero ?? 1000;
  const villainStack = stacks.villain ?? 1000;
  let s = createTable({ maxSeats: 6, smallBlind: 5, bigBlind: 10 });
  for (let i = 0; i < 6; i++) {
    const stack = i === CO ? heroStack : i === UTG ? villainStack : 1000;
    s = sitDown(s, i, { playerId: `p${i}`, name: `p${i}`, stack });
  }
  s = startHand(s, seededRng(7));
  for (const seat of [UTG]) s = applyAction(s, seat, raiseTo(30));
  s = applyAction(s, 4, { type: "fold" }); // HJ
  s = applyAction(s, CO, raiseTo(90));
  for (const seat of [0, 1, 2] as SeatIndex[]) s = applyAction(s, seat, { type: "fold" });
  s = applyAction(s, UTG, raiseTo(to));
  return s;
}

/** UTG 开池、BTN 3bet、UTG 4bet 全下，轮到 BTN 决策（上游缺此位置对的全下线）。 */
function btnVsUtgJam(): TableState {
  let s = table6();
  s = applyAction(s, UTG, raiseTo(30));
  s = applyAction(s, 4, { type: "fold" }); // HJ
  s = applyAction(s, CO, { type: "fold" });
  s = applyAction(s, 0, raiseTo(90)); // BTN 3bet
  s = applyAction(s, 1, { type: "fold" }); // SB
  s = applyAction(s, 2, { type: "fold" }); // BB
  s = applyAction(s, UTG, raiseTo(1000)); // UTG 4bet 全下
  return s;
}

describe("classifyPreflopSpot：4bet 全下识别", () => {
  it("整堆全下 → facing:\"allin\"", () => {
    const obs = observe(vs4betState(1000), CO);
    expect(classifyPreflopSpot(obs)).toEqual({
      kind: "vs-4bet",
      hero: "CO",
      fourBettor: "UTG",
      facing: "allin",
    });
    // 对应的全下表能查到并给出频率
    expect(
      preflopFrequencies(classifyPreflopSpot(obs)!, "AA"),
    ).toEqual({ call: 1 });
  });

  it("定尺 4bet → 无 facing（行为不变）", () => {
    const obs = observe(vs4betState(220), CO);
    expect(classifyPreflopSpot(obs)).toEqual({
      kind: "vs-4bet",
      hero: "CO",
      fourBettor: "UTG",
    });
  });

  it("边界：≥90% 有效筹码算全下，<90% 算定尺", () => {
    // 有效筹码 = min(hero, fourBettor) = 1000；阈值 900
    expect(
      classifyPreflopSpot(observe(vs4betState(900), CO)),
    ).toEqual({ kind: "vs-4bet", hero: "CO", fourBettor: "UTG", facing: "allin" });
    expect(
      classifyPreflopSpot(observe(vs4betState(899), CO)),
    ).toEqual({ kind: "vs-4bet", hero: "CO", fourBettor: "UTG" });
    expect(VS_4BET_ALLIN_MIN_EFFECTIVE_RATIO).toBe(0.9);
  });

  it("有效筹码按两人开局筹码较小者算：hero 短筹码时被 4bet 到整堆算全下", () => {
    // hero(CO) 只有 500：4bet 加到 500 即使不是 4bet 方的整堆，对 hero 也是全下
    const obs = observe(vs4betState(500, { hero: 500 }), CO);
    expect(classifyPreflopSpot(obs)).toEqual({
      kind: "vs-4bet",
      hero: "CO",
      fourBettor: "UTG",
      facing: "allin",
    });
  });

  it("上游缺线的位置对（BTN vs UTG）全下落到合成表", () => {
    const obs = observe(btnVsUtgJam(), 0);
    const s = classifyPreflopSpot(obs)!;
    expect(s).toEqual({
      kind: "vs-4bet",
      hero: "BTN",
      fourBettor: "UTG",
      facing: "allin",
    });
    const t = getPreflopTable(s)!;
    expect(isSyntheticPreflopTable(t)).toBe(true);
    expect(preflopFrequencies(s, "AA")).toEqual({ call: 1 });
    // 风格 Bot 走的 continue→allin 路径也能取到频率
    expect(rangeOf(s, "call").length).toBeGreaterThan(0);
  });

  it("4bet 方短筹码：自己的整堆全下也算全下", () => {
    // UTG 只有 600：raiseTo(600) 是它的全下
    const obs = observe(vs4betState(600, { villain: 600 }), CO);
    expect(classifyPreflopSpot(obs)).toEqual({
      kind: "vs-4bet",
      hero: "CO",
      fourBettor: "UTG",
      facing: "allin",
    });
  });
});
