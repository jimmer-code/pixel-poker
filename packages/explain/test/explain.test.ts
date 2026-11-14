// explain() 单元测试（T-28）：局面A 数字回归 + 翻前 L1 + 主动下注 + L4 + 模板完整性。
import { describe, expect, it } from "vitest";
import type { Advice } from "@pp/advisor";
import type { SpotStrategy } from "@pp/coach";
import type { Action, Observation, PublicEvent } from "@pp/engine";
import type { Card, WeightedCombo } from "@pp/evaluator";
import { explain, segsToText } from "../src/index";
import type { ChainStep, Explanation } from "../src/types";

// ---------- 夹具 ----------

const seat = (
  s: number,
  stack: number,
  committed = 0,
  extra: Partial<Observation["seats"][number]> = {},
): Observation["seats"][number] => ({
  seat: s,
  playerId: `p${s}`,
  name: `P${s}`,
  stack,
  committedThisStreet: committed,
  folded: false,
  allIn: false,
  inHand: true,
  ...extra,
});

function baseObs(partial: Partial<Observation>): Observation {
  return {
    handId: 1,
    seat: 0,
    holeCards: ["Kd", "8d"],
    board: [],
    street: "turn",
    button: 0,
    smallBlind: 50,
    bigBlind: 100,
    seats: [seat(0, 1550), seat(1, 1400, 150)],
    pot: 350,
    toAct: 0,
    legal: { seat: 0, canFold: true, canCheck: false, callAmount: 150, betRange: { kind: "raise", min: 450, max: 1700 } },
    events: [],
    ...partial,
  };
}

function adviceOf(partial: Partial<Advice> & { spot?: SpotStrategy }): Advice {
  const { spot, ...rest } = partial;
  return {
    spot: spot ?? {
      source: "L3",
      approximate: false,
      approximations: [],
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 0.94315, ev: 151.022 },
        { action: { kind: "raise", to: 450 }, freq: 0.05685, ev: 151.519 },
      ],
      pot: 350,
      bigBlind: 100,
    },
    layer: "L3",
    approx: false,
    approximations: [],
    offGtoLine: false,
    ranges: {},
    timing: { totalMs: 0, solveMs: 0 },
    ...rest,
  };
}

/** 收集 chain 里全部 num seg 的 id。 */
function numIds(e: Explanation): string[] {
  const ids: string[] = [];
  const walk = (segs: ChainStep["text"]) => {
    for (const s of segs) if (s.t === "num") ids.push(s.id);
  };
  for (const st of e.chain) {
    walk(st.text);
    if (st.detail?.kind === "text") walk(st.detail.text);
  }
  if (e.counterfactual) walk(e.counterfactual);
  return ids;
}

/** 链中某一步（按 id）。 */
function stepOf(e: Explanation, id: string): ChainStep | undefined {
  return e.chain.find((s) => s.id === id);
}

// ---------- 局面A：T-12 的转牌 Kd8d vs 下注 ----------

const obsA = baseObs({
  board: ["Td", "9d", "6h", "Qc"],
  events: [
    { type: "hand-start", handId: 1, button: 0, seats: [
      { seat: 0, playerId: "p0", stack: 1700 },
      { seat: 1, playerId: "p1", stack: 1550 },
    ] },
    { type: "board", street: "flop", cards: ["Td", "9d", "6h"] },
    { type: "board", street: "turn", cards: ["Qc"] },
    { type: "action", seat: 1, street: "turn", action: { type: "bet", to: 150 }, committed: 150, allIn: false },
  ],
});

const villainRangeA: WeightedCombo[] = [
  { cards: ["Jh", "Js"], weight: 0.8 },
  { cards: ["Ah", "Qh"], weight: 0.6 },
  { cards: ["Kh", "Qh"], weight: 0.4 },
  { cards: ["7c", "8c"], weight: 0.5 },
  { cards: ["Ac", "Jc"], weight: 0.7 },
];

const adviceA = adviceOf({ ranges: { 0: [{ cards: ["Kd", "8d"], weight: 1 }], 1: villainRangeA } });

describe("局面A：Kd8d @ Td9d6hQc 面对 150 下注（T-12 数字回归）", () => {
  const e = explain(adviceA, obsA);

  it("headline / reason 先结论后原因，不用「GTO 说」", () => {
    expect(e.headline).toContain("跟注");
    expect(e.headline).not.toContain("GTO");
    expect(e.reason).toContain("outs");
  });

  it("所需胜率 30.0% / 15 outs / 46 未见牌 / 成牌率 32.6%", () => {
    expect(e.numbers["need"]!.value).toBeCloseTo(0.3, 3);
    expect(e.numbers["outs"]!.value).toBe(15);
    expect(e.numbers["unseen"]!.value).toBe(46);
    expect(e.numbers["outsEq"]!.value).toBeCloseTo(0.326, 2);
  });

  it("脏 outs 并进 fb.outs（Qd、6d 让牌面成对），不单独成步", () => {
    const st = stepOf(e, "fb.outs");
    expect(stepOf(e, "fb.dirty")).toBeUndefined();
    // 句子里一句话带过
    const text = segsToText(st!.text, e.numbers);
    expect(text).toContain("2 张（6d、Qd）会让牌面成对");
    expect(st?.detail?.kind).toBe("outs");
    if (st?.detail?.kind === "outs") {
      const dirty = st.detail.groups.flatMap((g) => g.dirty).sort();
      expect(dirty).toEqual(["6d", "Qd"]);
      const flush = st.detail.groups.find((g) => g.key === "flush");
      expect(flush?.cards.length).toBe(9);
      const straight = st.detail.groups.find((g) => g.key === "straight");
      expect(straight?.cards.length).toBe(6);
    }
  });

  it("fb.mdf 不进 chain，但 mdf NumberRef 保留在 numbers 里", () => {
    expect(stepOf(e, "fb.mdf")).toBeUndefined();
    expect(e.numbers["mdf"]).toBeDefined();
    expect(e.numbers["mdf"]!.value).toBeCloseTo(200 / 350, 3);
    expect(e.numbers["mdf"]!.source).toContain("mdf");
  });

  it("判定句 simple 自然频数 / pro 百分比", () => {
    const st = stepOf(e, "fb.verdict")!;
    expect(segsToText(st.text, e.numbers, "simple")).toBe("10 次里约 3.3 次 > 3 次，跟注不亏。");
    expect(segsToText(st.text, e.numbers, "pro")).toBe("32.6% > 30.0%，跟注不亏。");
  });

  it("账本 +1141.30 / −1010.87 / +130.44 / 每次 +13.04", () => {
    const st = stepOf(e, "fb.verdict");
    expect(st?.verdict).toBe(true);
    expect(st?.detail?.kind).toBe("ledger");
    if (st?.detail?.kind === "ledger") {
      const l = st.detail.ledger;
      expect(l.plus).toBeCloseTo(1141.3, 1);
      expect(l.minus).toBeCloseTo(1010.87, 1);
      expect(l.net).toBeCloseTo(130.44, 1);
      expect(l.perTrial).toBeCloseTo(13.04, 1);
      expect(l.trials).toBe(10);
    }
    expect(e.numbers["ledger.plus"]!.value).toBeCloseTo(1141.3, 1);
    expect(e.numbers["ledger.per"]!.value).toBeCloseTo(13.04, 1);
  });

  it("反事实：没有同花听牌（8 张 outs）→ 弃牌；simple/pro 都成句", () => {
    expect(e.counterfactual).toBeDefined();
    const simple = segsToText(e.counterfactual!, e.numbers, "simple");
    const pro = segsToText(e.counterfactual!, e.numbers, "pro");
    expect(simple).toContain("8 张 outs");
    expect(simple).toContain("10 次里约 1.7 次 < 3 次");
    expect(simple).toContain("弃牌");
    expect(pro).toContain("17.4% < 30.0%");
    expect(e.numbers["cfOuts"]!.value).toBe(8);
    expect(e.numbers["cfEq"]!.value).toBeCloseTo(8 / 46, 4);
  });

  it("口诀命中「我的胜算 > 需要的胜算 → 可以跟」", () => {
    expect(e.mantra?.id).toBe("equity-beats-odds");
  });

  it("所有 TextSeg 的 num id 都在 numbers 里", () => {
    for (const id of numIds(e)) expect(e.numbers[id], `缺数字 ${id}`).toBeDefined();
  });

  it("simple / pro 两种渲染都能出文本且含自然频数", () => {
    for (const st of e.chain) {
      const simple = segsToText(st.text, e.numbers, "simple");
      const pro = segsToText(st.text, e.numbers, "pro");
      expect(simple.length).toBeGreaterThan(0);
      expect(pro.length).toBeGreaterThan(0);
    }
    const odds = stepOf(e, "fb.odds")!;
    expect(segsToText(odds.text, e.numbers, "simple")).toContain("10 次里约 3 次");
    expect(segsToText(odds.text, e.numbers, "pro")).toContain("30.0%");
  });

  it("knownConcepts 不含底池赔率时术语退化为纯文本，含则出 term 段", () => {
    const e0 = explain(adviceA, obsA);
    const seg0 = stepOf(e0, "fb.odds")!.text.find((s) => s.t === "term" || (s.t === "text" && s.text.includes("底池赔率")));
    expect(seg0?.t).toBe("text");
    const e1 = explain(adviceA, obsA, { knownConcepts: new Set(["odds.pot-odds"]) });
    const seg1 = stepOf(e1, "fb.odds")!.text.find((s) => s.t === "term");
    expect(seg1?.t).toBe("term");
    if (seg1?.t === "term") expect(seg1.conceptId).toBe("odds.pot-odds");
  });
});

// ---------- 翻前 L1 ----------

describe("翻前 L1：BTN RFI 拿到 A5s", () => {
  const obsPf = baseObs({
    street: "preflop",
    board: [],
    holeCards: ["As", "5s"],
    seat: 0,
    button: 0, // hero 是 BTN
    seats: [seat(0, 10000), seat(1, 10000), seat(2, 10000)],
    pot: 150,
    legal: { seat: 0, canFold: true, canCheck: false, callAmount: 100, betRange: { kind: "raise", min: 200, max: 10000 } },
    events: [
      { type: "hand-start", handId: 1, button: 0, seats: [
        { seat: 0, playerId: "p0", stack: 10000 },
        { seat: 1, playerId: "p1", stack: 10000 },
        { seat: 2, playerId: "p2", stack: 10000 },
      ] },
      { type: "post-blind", seat: 1, kind: "sb", amount: 50 },
      { type: "post-blind", seat: 2, kind: "bb", amount: 100 },
    ] as PublicEvent[],
  });
  // 真表查 A5s 在 BTN RFI 的频率
  const advicePf = adviceOf({
    layer: "L1",
    spot: {
      source: "L1",
      approximate: false,
      approximations: [],
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: null },
        { action: { kind: "call" }, freq: 0, ev: null },
        { action: { kind: "raise", to: 300 }, freq: 1, ev: null },
      ],
      pot: 150,
      bigBlind: 100,
    },
    ranges: {},
  });
  const e = explain(advicePf, obsPf);

  it("提到位置和表频率（100 次里约 X 次），不给 EV", () => {
    const text = e.chain.map((s) => segsToText(s.text, e.numbers)).join("\n");
    expect(text).toContain("BTN");
    expect(text).toContain("翻前表");
    expect(e.numbers["freqTop"]).toBeDefined();
    // 翻前表没有 EV：不给任何 EV 数字
    expect(Object.keys(e.numbers).every((k) => !k.startsWith("ev"))).toBe(true);
    expect(e.freqBar.every((f) => f.ev === null)).toBe(true);
    expect(e.mantra?.id).toBe("preflop-table");
  });
});

// ---------- 主动下注 / 过牌 ----------

describe("主动下注：AsKd @ Ah7c2d，对手过牌", () => {
  const obsPa = baseObs({
    street: "flop",
    board: ["Ah", "7c", "2d"],
    holeCards: ["As", "Kd"],
    seats: [seat(0, 1900), seat(1, 2000)],
    pot: 600,
    legal: { seat: 0, canFold: false, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 200, max: 1900 } },
    events: [
      { type: "hand-start", handId: 1, button: 0, seats: [
        { seat: 0, playerId: "p0", stack: 2000 },
        { seat: 1, playerId: "p1", stack: 2000 },
      ] },
      { type: "board", street: "flop", cards: ["Ah", "7c", "2d"] },
      { type: "action", seat: 1, street: "flop", action: { type: "check" }, committed: 0, allIn: false },
    ] as PublicEvent[],
  });
  const heroRange: WeightedCombo[] = [
    { cards: ["As", "Kd"], weight: 1 },
    { cards: ["Ac", "Qc"], weight: 1 },
    { cards: ["Ad", "Jd"], weight: 1 },
    { cards: ["7h", "7s"], weight: 0.8 },
    { cards: ["Kh", "Qh"], weight: 0.5 },
  ];
  const villainRange: WeightedCombo[] = [
    { cards: ["9c", "8c"], weight: 1 },
    { cards: ["6c", "5c"], weight: 1 },
    { cards: ["Jh", "Th"], weight: 1 },
    { cards: ["Qh", "Jh"], weight: 0.6 },
    { cards: ["Kh", "8h"], weight: 0.7 },
  ];
  const advicePa = adviceOf({
    layer: "L2",
    spot: {
      source: "L2",
      approximate: false,
      approximations: [],
      actions: [
        { action: { kind: "check" }, freq: 0.28, ev: 310 },
        { action: { kind: "bet", to: 200, potPct: 0.33 }, freq: 0.72, ev: 388 },
      ],
      pot: 600,
      bigBlind: 100,
    },
    ranges: { 0: heroRange, 1: villainRange },
  });
  const e = explain(advicePa, obsPa);

  it("范围对比 + EV 差：下注 EV 高于过牌", () => {
    expect(stepOf(e, "pa.range")).toBeDefined();
    expect(stepOf(e, "pa.ev")?.verdict).toBe(true);
    expect(e.numbers["evBet"]!.value).toBe(388);
    expect(e.numbers["evCheck"]!.value).toBe(310);
    expect(e.numbers["advHero"]!.value).toBeGreaterThan(e.numbers["advVillain"]!.value);
    for (const id of numIds(e)) expect(e.numbers[id], `缺数字 ${id}`).toBeDefined();
    const text = e.chain.map((s) => segsToText(s.text, e.numbers, "pro")).join("\n");
    expect(text).toContain("EV");
    expect(e.mantra?.id).toBe("range-adv-small-bet");
  });
});

// ---------- L4 ----------

describe("L4 启发式兜底", () => {
  // 主动决策点（不面对下注），L4 建议下注为主
  const obsL4 = baseObs({
    board: ["Ah", "7c", "2d", "9s"],
    legal: { seat: 0, canFold: false, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 200, max: 1550 } },
  });
  const adviceL4 = adviceOf({
    layer: "L4",
    approx: true,
    approximations: ["启发式", "多人底池：启发式兜底"],
    spot: {
      source: "L4",
      approximate: true,
      approximations: ["启发式"],
      actions: [
        { action: { kind: "check" }, freq: 0.05, ev: null },
        { action: { kind: "bet", to: 200 }, freq: 0.95, ev: null },
      ],
      pot: 350,
      bigBlind: 100,
    },
  });
  const e = explain(adviceL4, obsL4);

  it("结论照给，reason 说明启发式近似，不给求解器数字", () => {
    expect(e.headline).toContain("下注");
    expect(e.reason).toContain("启发式近似");
    const text = e.chain.map((s) => segsToText(s.text, e.numbers)).join("\n");
    expect(text).toContain("启发式近似");
    // 不给求解器数字：numbers 应为空
    expect(Object.keys(e.numbers)).toHaveLength(0);
    expect(e.mantra?.id).toBe("heuristic-principle");
  });
});
