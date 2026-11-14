// explain() 单元测试（T-28）：局面A 数字回归 + 翻前 L1 + 主动下注 + L4 + 模板完整性。
import { describe, expect, it } from "vitest";
import type { Advice } from "@pp/advisor";
import type { SpotStrategy } from "@pp/coach";
import type { Action, Observation, PublicEvent } from "@pp/engine";
import type { Card, WeightedCombo } from "@pp/evaluator";
import { explain, segsToText } from "../src/index";
import { naturalFreq, NumberBag, numberDisplay } from "../src/display";
import { bePhrase, madeHandText } from "../src/handtext";
import { enumerateOuts } from "../src/outs";
import { compareRanges } from "../src/rangetiers";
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

  it("判定句用范围胜率（0.325）而非 outs 成牌率；simple 自然频数 / pro 百分比", () => {
    const st = stepOf(e, "fb.verdict")!;
    // eqRange=0.325（精确枚举）≥ need=0.3 → 跟注；outsEq=0.326 只讲听牌叙事
    expect(e.numbers["eqV"]!.value).toBeCloseTo(0.325, 3);
    expect(e.numbers["eqV"]!.value).toBeCloseTo(e.numbers["eqRange"]!.value, 6);
    expect(segsToText(st.text, e.numbers, "simple")).toBe("10 次里约 3.3 次 > 3 次，跟注本身不亏。");
    expect(segsToText(st.text, e.numbers, "pro")).toBe("32.5% > 30.0%，跟注本身不亏。");
  });

  it("账本随判定胜率（0.325）：+1137.5 / −1012.5 / +125 / 每次 +12.5", () => {
    const st = stepOf(e, "fb.verdict");
    expect(st?.verdict).toBe(true);
    expect(st?.detail?.kind).toBe("ledger");
    if (st?.detail?.kind === "ledger") {
      const l = st.detail.ledger;
      expect(l.plus).toBeCloseTo(1137.5, 1);
      expect(l.minus).toBeCloseTo(1012.5, 1);
      expect(l.net).toBeCloseTo(125, 1);
      expect(l.perTrial).toBeCloseTo(12.5, 1);
      expect(l.trials).toBe(10);
    }
    expect(e.numbers["ledger.plus"]!.value).toBeCloseTo(1137.5, 1);
    expect(e.numbers["ledger.per"]!.value).toBeCloseTo(12.5, 1);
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
    // EV 口径说明只在 pro 构建的讲解里（simple 只讲差值）
    const ePro = explain(advicePa, obsPa, { mode: "pro" });
    const text = ePro.chain.map((s) => segsToText(s.text, ePro.numbers, "pro")).join("\n");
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

  it("simple 模式把技术近似说明翻成白话，pro 保留原文", () => {
    const eS = explain(adviceL4, obsL4, { mode: "simple" });
    expect(eS.reason).toContain("多人底池没有精确解");
    expect(eS.reason).not.toContain("多人底池：启发式兜底");
    const eP = explain(adviceL4, obsL4, { mode: "pro" });
    expect(eP.reason).toContain("多人底池：启发式兜底");
  });
});

// ---------- T-32：自然频数分档 / 同分母配对 ----------

describe("自然频数：分母档位与配对", () => {
  it("≥10% 用 10 次里约；<10% 用 100 次里约；极小用「不到 100 次里 1 次」", () => {
    expect(numberDisplay(0.2, "prob").simple).toBe("10 次里约 2 次");
    expect(numberDisplay(0.06, "prob").simple).toBe("100 次里约 6 次");
    expect(numberDisplay(0.004, "prob").simple).toBe("不到 100 次里 1 次");
    expect(numberDisplay(0.004, "probShort").simple).toBe("不到 1 次");
    expect(naturalFreq(0.326, 10)).toBe("10 次里约 3.3 次");
  });

  it("pairProb：同句比较的概率共用最小值决定的分母", () => {
    const bag = new NumberBag();
    bag.add("a", "prob", 0.3, "t");
    bag.add("b", "prob", 0.06, "t");
    bag.pairProb(["a", "b"]);
    expect(bag.map["a"]!.display.simple).toBe("100 次里约 30 次");
    expect(bag.map["b"]!.display.simple).toBe("100 次里约 6 次");
  });
});

describe("筹码显示", () => {
  it("讲解数字在有大盲上下文时显示 bb，保留一位小数并去掉 .0", () => {
    const bag = new NumberBag(100);
    expect(bag.add("whole", "chips", 1400, "test").display.simple).toBe("14bb");
    expect(bag.add("fraction", "chips", 1450, "test").display.simple).toBe("14.5bb");
  });
});

// ---------- T-32：成牌名口语化 ----------

describe("成牌名：madeHandText 按底牌/牌面关系翻成口语", () => {
  const flopAK2 = ["Ah", "Kd", "2c"] as Card[];
  it("一对 → 顶对/底对/口袋对/超对/牌面对子", () => {
    expect(madeHandText("一对，A", ["As", "Qs"], flopAK2)).toBe("顶对 A");
    expect(madeHandText("一对，2", ["2h", "Qs"], flopAK2)).toBe("底对 2");
    expect(madeHandText("一对，9", ["9h", "9s"], flopAK2)).toBe("口袋对 9");
    expect(madeHandText("一对，Q", ["Qh", "Qs"], ["7c", "5d", "2h"])).toBe("超对 Q");
    expect(madeHandText("一对，A", ["Qs", "Js"], flopAK2)).toBe("牌面对子 A");
  });
  it("三条 → 暗三条/明三条/牌面三条；高牌与其余类别直写", () => {
    expect(madeHandText("三条，2", ["2h", "2s"], flopAK2)).toBe("暗三条 2");
    expect(madeHandText("三条，A", ["As", "5h"], ["Ah", "Ad", "2c"])).toBe("明三条 A");
    expect(madeHandText("三条，K", ["9h", "9s"], ["Kh", "Kd", "Kc", "2d"])).toBe("牌面三条 K");
    expect(madeHandText("高牌，A 高", ["As", "Qs"], ["Kd", "8c", "2h"])).toBe("A 高");
    expect(madeHandText("两对，A 和 8", ["As", "8s"], ["Ah", "8d", "2c"])).toBe("两对 A 和 8");
  });
  it("bePhrase：字母开头补空格，中文开头不补", () => {
    expect(bePhrase("A 高")).toBe("是 A 高");
    expect(bePhrase("顶对 A")).toBe("是顶对 A");
  });
});

// ---------- T-32：主动下注——范围五档 / EV 差值 / headline 底池 ----------

describe("主动下注打磨：范围措辞跟阈值走、EV 说差值、动作名带「底池」", () => {
  const obsPaBase = baseObs({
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

  const advicePaWith = (ranges: Advice["ranges"], evs: { check: number; bet: number }) =>
    adviceOf({
      layer: "L2",
      spot: {
        source: "L2",
        approximate: false,
        approximations: [],
        actions: [
          { action: { kind: "check" }, freq: 0.28, ev: evs.check },
          { action: { kind: "bet", to: 200, potPct: 0.33 }, freq: 0.72, ev: evs.bet },
        ],
        pot: 600,
        bigBlind: 100,
      },
      ranges,
    });

  // 注意：范围组合不能与公共牌重复（describeHand 会查重）
  const heroStrongRange: WeightedCombo[] = [
    { cards: ["7h", "7s"], weight: 1 }, // 三条 7
    { cards: ["2h", "2s"], weight: 1 }, // 三条 2
    { cards: ["As", "7d"], weight: 1 }, // 两对 A7
    { cards: ["Ac", "2s"], weight: 1 }, // 两对 A2
  ];
  const heroWeakRange: WeightedCombo[] = [
    { cards: ["Qh", "Jh"], weight: 1 },
    { cards: ["Th", "9h"], weight: 1 },
    { cards: ["6h", "5h"], weight: 1 },
    { cards: ["9c", "8c"], weight: 1 },
  ];
  const villainWeakRange: WeightedCombo[] = [
    { cards: ["9c", "8c"], weight: 1 },
    { cards: ["Jh", "Th"], weight: 1 },
    { cards: ["Qh", "Jh"], weight: 1 },
    { cards: ["Kh", "5h"], weight: 1 },
  ];

  it("范围劣势也说劣势，不再一律「差不多」", () => {
    const cmp = compareRanges(heroWeakRange, heroStrongRange, ["Ah", "7c", "2d"]);
    expect(cmp.verdict).toBe("villainAdvantage");
    const e = explain(
      advicePaWith({ 0: heroWeakRange, 1: heroStrongRange }, { check: 310, bet: 388 }),
      obsPaBase,
    );
    const rangeText = segsToText(stepOf(e, "pa.range")!.text, e.numbers);
    expect(rangeText).toContain("对手的范围更强");
    expect(rangeText).not.toContain("差不多");
  });

  it("范围明显优势时说「范围更强」", () => {
    const cmp = compareRanges(heroStrongRange, villainWeakRange, ["Ah", "7c", "2d"]);
    expect(cmp.verdict).toBe("heroAdvantage");
    const e = explain(
      advicePaWith({ 0: heroStrongRange, 1: villainWeakRange }, { check: 310, bet: 388 }),
      obsPaBase,
    );
    const rangeText = segsToText(stepOf(e, "pa.range")!.text, e.numbers);
    expect(rangeText).toContain("范围更强");
  });

  it("headline 说「下注 X% 底池」，freqBar 仍用紧凑标签", () => {
    const e = explain(
      advicePaWith({ 0: heroStrongRange, 1: villainWeakRange }, { check: 310, bet: 388 }),
      obsPaBase,
    );
    expect(e.headline).toContain("下注 33% 底池");
    expect(e.freqBar.find((f) => f.kind === "bet")!.label).toBe("下注 33%");
  });

  it("simple 只说 EV 差值不暴露绝对 EV；pro 给两个 EV 并说明口径", () => {
    const adv = advicePaWith({ 0: heroStrongRange, 1: villainWeakRange }, { check: 310, bet: 388 });
    const eS = explain(adv, obsPaBase, { mode: "simple" });
    const evS = segsToText(stepOf(eS, "pa.ev")!.text, eS.numbers, "simple");
    expect(evS).toContain("多赚 0.8bb");
    expect(evS).not.toContain("388");
    const eP = explain(adv, obsPaBase, { mode: "pro" });
    const evP = segsToText(stepOf(eP, "pa.ev")!.text, eP.numbers, "pro");
    expect(evP).toContain("0.8bb");
    expect(evP).not.toContain("388");
    expect(evP).not.toContain("310");
    expect(evP).toContain("含自己投入的份额");
    expect(eP.numbers["evDiff"]!.value).toBe(78);
  });

  it("过牌更赚时 reason/verdict 不再说「主动下注」", () => {
    const adv = advicePaWith({ 0: heroStrongRange, 1: villainWeakRange }, { check: 400, bet: 388 });
    const e = explain(adv, obsPaBase);
    const evText = segsToText(stepOf(e, "pa.ev")!.text, e.numbers);
    expect(evText).toContain("过牌更好");
    expect(e.reason).toContain("多赚");
    expect(e.reason).not.toContain("主动下注");
    expect(e.numbers["evDiff"]!.value).toBe(12);
  });
});

// ---------- T-32：面对下注——判定用范围胜率，成牌不再「亏」 ----------

describe("面对下注打磨：已有成牌时判定用范围胜率", () => {
  // 转牌 AsAh @ AcKdQd2s：三条 A 带同花听牌；outs 成牌率 < 需要的胜率，
  // 但对对手范围胜率 ~1 → 应判跟注，且不该出「没了听牌该弃」的反事实。
  const obsTrips = baseObs({
    board: ["Ac", "Kd", "Qd", "2s"],
    holeCards: ["As", "Ah"],
    pot: 550,
    legal: { seat: 0, canFold: true, canCheck: false, callAmount: 200, betRange: { kind: "raise", min: 600, max: 1750 } },
    events: [
      { type: "hand-start", handId: 1, button: 0, seats: [
        { seat: 0, playerId: "p0", stack: 1750 },
        { seat: 1, playerId: "p1", stack: 1600 },
      ] },
      { type: "board", street: "flop", cards: ["Ac", "Kd", "Qd"] },
      { type: "board", street: "turn", cards: ["2s"] },
      { type: "action", seat: 1, street: "turn", action: { type: "bet", to: 200 }, committed: 200, allIn: false },
    ] as PublicEvent[],
  });
  const villainDraws: WeightedCombo[] = [
    { cards: ["Jh", "Th"], weight: 1 },
    { cards: ["8d", "7d"], weight: 1 },
    { cards: ["Jd", "Td"], weight: 0.5 },
  ];
  const adviceTrips = adviceOf({
    ranges: { 0: [{ cards: ["As", "Ah"], weight: 1 }], 1: villainDraws },
    spot: {
      source: "L3",
      approximate: false,
      approximations: [],
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 0.99, ev: 540 },
      ],
      pot: 550,
      bigBlind: 100,
    },
  });
  const e = explain(adviceTrips, obsTrips);

  it("判定用范围胜率：成牌率虽低于所需胜率，仍判跟注", () => {
    expect(e.numbers["eqV"]!.value).toBeCloseTo(e.numbers["eqRange"]!.value, 6);
    expect(e.numbers["eqRange"]!.value).toBeGreaterThan(e.numbers["need"]!.value);
    const verdict = segsToText(stepOf(e, "fb.verdict")!.text, e.numbers);
    expect(verdict).toContain("跟注本身不亏");
    expect(verdict).not.toContain("是亏的");
  });

  it("reason 讲胜率不靠 outs 叙事；有成牌不出「没了听牌该弃」", () => {
    expect(e.reason).toContain("胜率");
    const cf = e.counterfactual ? segsToText(e.counterfactual, e.numbers) : "";
    expect(cf).not.toContain("该弃牌");
  });
});

// ---------- T-32：outs 只数「再进一步」的牌；河牌不提听牌 ----------

describe("outs 升档语义与河牌不提听牌", () => {
  it("已有顺子时不再把「仍是顺子」的牌数成 outs", () => {
    // 未成牌：Kd8d @ Td9d6hQc —— 同花+顺子 outs 照旧
    const draw = enumerateOuts(["Kd", "8d"], ["Td", "9d", "6h", "Qc"]);
    expect(draw.total).toBe(15);
    // 已成顺子：KdJd @ QdTd2c9c（J-Q-T-9 + K 已是顺子）——只剩同花/同花顺升档
    const made = enumerateOuts(["Kd", "Jd"], ["Qd", "Td", "2c", "9c"]);
    expect(made.total).toBe(9); // 2 张同花顺 + 7 张同花，而不是 46 张「仍是顺子」
    expect(made.groups.map((g) => g.key).sort()).toEqual(["flush", "straight-flush"]);
    // 两对 → 葫芦：3、K 都算升档
    const tp = enumerateOuts(["Td", "Kc"], ["3s", "Jh", "Kh", "3d"]);
    expect(tp.total).toBe(4);
    expect(tp.groups[0]!.key).toBe("full-house");
  });

  it("河牌不提「带听牌」——没有下一张牌可发", () => {
    const obsRiver = baseObs({
      street: "river",
      board: ["As", "8h", "6c", "5h", "Jh"],
      holeCards: ["9s", "Th"],
      pot: 550,
      legal: { seat: 0, canFold: false, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 200, max: 1550 } },
      events: [],
    });
    const e = explain(
      adviceOf({
        layer: "L3",
        ranges: {
          0: [{ cards: ["9s", "Th"], weight: 1 }],
          // 对手范围不能含公共牌（describeHand 查重）
          1: [
            { cards: ["Kd", "Qd"], weight: 1 },
            { cards: ["Qc", "Tc"], weight: 1 },
            { cards: ["7d", "4d"], weight: 1 },
          ],
        },
      }),
      obsRiver,
    );
    const hero = segsToText(stepOf(e, "pa.hero")!.text, e.numbers);
    expect(hero).toContain("A 高");
    expect(hero).not.toContain("听牌");
  });
});
