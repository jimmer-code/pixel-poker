// explainDecision() 单元测试（T-28）：best / mixed / mistake / blunder / L1 无 EV 五条线。
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import type { Advice } from "@pp/advisor";
import type { Action, Observation } from "@pp/engine";
import type { SpotStrategy } from "@pp/coach";
import { explain, explainDecision } from "../src/index";
import { formatDecisionLoss, segsToText } from "../src/display";

const obs: Observation = {
  handId: 1,
  seat: 0,
  holeCards: ["Kd", "8d"],
  board: ["Td", "9d", "6h", "Qc"],
  street: "turn",
  button: 0,
  smallBlind: 50,
  bigBlind: 100,
  seats: [
    { seat: 0, playerId: "p0", name: "P0", stack: 1550, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
    { seat: 1, playerId: "p1", name: "P1", stack: 1400, committedThisStreet: 150, folded: false, allIn: false, inHand: true },
  ],
  pot: 350,
  toAct: 0,
  legal: { seat: 0, canFold: true, canCheck: false, callAmount: 150, betRange: { kind: "raise", min: 450, max: 1700 } },
  events: [],
};

function adviceWith(spot: Partial<SpotStrategy> & Pick<SpotStrategy, "actions">): Advice {
  return {
    spot: { source: "L3", approximate: false, approximations: [], pot: 350, bigBlind: 100, ...spot },
    layer: "L3",
    approx: false,
    approximations: [],
    offGtoLine: false,
    ranges: {},
    timing: { totalMs: 0, solveMs: 0 },
  };
}

const call: Action = { type: "call" };
const fold: Action = { type: "fold" };

describe("explainDecision 评级线", () => {
  it("best：选到最高 EV 动作", () => {
    const a = adviceWith({
      actions: [
        { action: { kind: "fold" }, freq: 0.05, ev: 0 },
        { action: { kind: "call" }, freq: 0.95, ev: 13 },
      ],
    });
    const r = explainDecision(a, obs, call);
    expect(r.grade).toBe("best");
    expect(r.mixed).toBe(false);
    expect(r.evLossBb100?.value).toBe(0);
    expect(r.evLossPotPct?.value).toBe(0);
    expect(r.heroAction.label).toBe("跟注");
    expect(r.bestLabel).toBe("跟注");
    expect(segsToText(r.reason, r.numbers).length).toBeGreaterThan(0);
  });

  it("mixed：玩家动作在混合里 → grade best、EV 损失按 0 显示", () => {
    const a = adviceWith({
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 0.72, ev: 13 },
        { action: { kind: "raise", to: 450 }, freq: 0.28, ev: 12 },
      ],
    });
    const r = explainDecision(a, obs, { type: "raise", to: 450 });
    expect(r.grade).toBe("best");
    expect(r.mixed).toBe(true);
    expect(r.evLossBb100?.value).toBe(0);
    expect(r.evLossPotPct?.value).toBe(0);
    expect(r.notes.join(" ")).toContain("混合策略");
    expect(r.numbers["freqHero"]!.value).toBeCloseTo(0.28, 3);
  });

  it("mistake：EV 损失落在 mistake 档", () => {
    // pot=350：选 fold(ev 0) vs call(ev 13) → 损失 13/350 ≈ 3.7% 底池。
    // grading.yaml 阈值：best ≤1%、ok <2.5%、mistake ≤8%。
    const a = adviceWith({
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 1, ev: 13 },
      ],
    });
    const r = explainDecision(a, obs, fold);
    expect(r.grade).toBe("mistake");
    expect(r.mixed).toBe(false);
    expect(r.evLossPotPct?.value).toBeCloseTo((13 / 350) * 100, 1);
    expect(r.evLossBb100?.value).toBeCloseTo(13, 1); // 0.13bb × 100
    // bb100 显示口径：simple「每 100 手多输」/ pro「bb/100」
    expect(r.evLossBb100?.display.simple).toBe("每 100 手多输 13 bb");
    expect(r.evLossBb100?.display.pro).toBe("13.0 bb/100");
  });

  it("blunder：EV 损失 > mistake 上限", () => {
    const a = adviceWith({
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 1, ev: 100 }, // 损失 100/350 ≈ 28.6%
      ],
    });
    const r = explainDecision(a, obs, fold);
    expect(r.grade).toBe("blunder");
    expect(r.evLossBb100?.value).toBeCloseTo(100, 1); // 1bb × 100
  });

  it("L1/L4 无 EV：频率评级，EV 损失为 null，不编造数字", () => {
    const a = adviceWith({
      source: "L1",
      actions: [
        { action: { kind: "fold" }, freq: 0.05, ev: null },
        { action: { kind: "call" }, freq: 0.95, ev: null },
      ],
    });
    const r = explainDecision(a, obs, call);
    expect(r.grade).toBe("best");
    expect(r.evLossBb100).toBeNull();
    expect(r.evLossPotPct).toBeNull();
    const r2 = explainDecision(a, obs, fold);
    // fold freq 5% < mixedMinFreq(10%) 且 >0 → lowFreq 档
    expect(r2.grade).not.toBe("blunder"); // 具体档位由 grading.yaml 决定
    expect(r2.evLossBb100).toBeNull();
    const r3 = explainDecision({ ...a, spot: { ...a.spot, actions: a.spot.actions.filter((s) => s.action.kind !== "fold") } }, obs, fold);
    expect(r3.grade).toBeDefined();
    expect(r3.evLossBb100).toBeNull();
  });

  it("bet/raise 尺度近似匹配落到最近尺码", () => {
    const a = adviceWith({
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 0.6, ev: 13 },
        { action: { kind: "raise", to: 450 }, freq: 0.4, ev: 12 },
      ],
    });
    const r = explainDecision(a, obs, { type: "raise", to: 500 }); // 460→450 映射
    expect(r.heroAction.label).toContain("加注");
    expect(r.numbers["freqHero"]).toBeDefined();
  });
});

// ---------- T-32 返工：reason 按来源选话术 + 数字是 {n:} 段 ----------

describe("explainDecision reason 来源话术与数字段", () => {
  const noEvActions = [
    { action: { kind: "fold" as const }, freq: 0.05, ev: null },
    { action: { kind: "call" as const }, freq: 0.95, ev: null },
  ];

  it("L1 无 EV → 念「翻前范围表」", () => {
    const r = explainDecision(adviceWith({ source: "L1", actions: noEvActions }), obs, call);
    const text = segsToText(r.reason, r.numbers);
    expect(text).toContain("翻前范围表里");
    expect(text).toContain("跟注");
    expect(text).toContain("10 次里约 9.5 次");
  });

  it("L3 无 EV（转牌未收敛）→ 念「只按频率看」，不念翻前表", () => {
    const r = explainDecision(adviceWith({ source: "L3", actions: noEvActions }), obs, fold);
    const text = segsToText(r.reason, r.numbers);
    expect(text).toContain("求解还没完全收敛，只按频率看");
    expect(text).not.toContain("翻前");
    expect(r.grade).toBeDefined();
  });

  it("L4 无 EV → 念「启发式」", () => {
    const r = explainDecision(adviceWith({ source: "L4", actions: noEvActions }), obs, call);
    const text = segsToText(r.reason, r.numbers);
    expect(text).toContain("启发式");
    expect(text).not.toContain("翻前");
    expect(text).not.toContain("收敛");
  });

  it("L3 有 EV → 正常的 EV 损失话术，数字是 num 段", () => {
    const a = adviceWith({
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 1, ev: 13 },
      ],
    });
    const r = explainDecision(a, obs, fold);
    const text = segsToText(r.reason, r.numbers);
    expect(text).toContain("EV 损失");
    expect(text).not.toContain("翻前");
    expect(text).not.toContain("收敛");
    // reason 里的每个 {n:id} 段都能在 numbers 里找到（可点开）
    const numSegs = r.reason.filter((s) => s.t === "num");
    expect(numSegs.length).toBeGreaterThan(0);
    for (const s of numSegs) {
      expect(r.numbers[(s as { id: string }).id]).toBeDefined();
    }
  });

  it("L2 无 EV → 同样念「只按频率看」", () => {
    const r = explainDecision(adviceWith({ source: "L2", actions: noEvActions }), obs, fold);
    expect(segsToText(r.reason, r.numbers)).toContain("只按频率看");
  });

  it("pro 模式下 freqHero 段渲染成百分比", () => {
    const r = explainDecision(adviceWith({ source: "L1", actions: noEvActions }), obs, call);
    expect(segsToText(r.reason, r.numbers, "pro")).toContain("95.0%");
  });

  it("引擎全下远超解树尺度（无 allin 节点）→ ungraded/off-tree，EV 为 null", () => {
    const shoveObs: Observation = {
      ...obs,
      pot: 240,
      bigBlind: 10,
      seats: [
        { seat: 0, playerId: "p0", name: "P0", stack: 885, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
        { seat: 1, playerId: "p1", name: "P1", stack: 885, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
      ],
      legal: { seat: 0, canFold: false, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 885 } },
    };
    const a = adviceWith({
      source: "L2",
      pot: 240,
      bigBlind: 10,
      actions: [
        { action: { kind: "check" }, freq: 0.3, ev: 116 },
        { action: { kind: "bet", to: 79, potPct: 0.33 }, freq: 0.65, ev: 120 },
        { action: { kind: "bet", to: 180, potPct: 0.75 }, freq: 0.05, ev: 116 },
      ],
    });
    const r = explainDecision(a, shoveObs, { type: "bet", to: 885 });
    expect(r.grade).toBe("ungraded");
    expect(r.ungradedReason).toBe("off-tree");
    expect(r.evLossBb100).toBeNull();
    expect(r.evLossPotPct).toBeNull();
    expect(r.mixed).toBe(false);
    expect(r.numbers["freqHero"]!.value).toBe(0);
    expect(segsToText(r.reason, r.numbers)).toContain("未评级");
  });

  it("引擎小额全下在阈值内 → 保持原有评级行为", () => {
    const shortObs: Observation = {
      ...obs,
      pot: 240,
      bigBlind: 10,
      seats: [
        { seat: 0, playerId: "p0", name: "P0", stack: 240, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
        { seat: 1, playerId: "p1", name: "P1", stack: 240, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
      ],
      legal: { seat: 0, canFold: false, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 240 } },
    };
    const a = adviceWith({
      source: "L2",
      pot: 240,
      bigBlind: 10,
      actions: [
        { action: { kind: "check" }, freq: 0.3, ev: 116 },
        { action: { kind: "bet", to: 79, potPct: 0.33 }, freq: 0.65, ev: 120 },
        { action: { kind: "bet", to: 180, potPct: 0.75 }, freq: 0.05, ev: 116 },
      ],
    });
    const r = explainDecision(a, shortObs, { type: "bet", to: 240 });
    expect(r.grade).toBe("ok");
    expect(r.ungradedReason).toBeUndefined();
    expect(r.evLossBb100).not.toBeNull();
  });

  afterEach(() => setLocale("zh"));

  it("formatDecisionLoss：单次决策显示 bb 与占底池百分比（不用 bb/100）", () => {
    setLocale("en");
    expect(formatDecisionLoss(1.8, 7.8)).toBe("−1.8 bb (7.8% of pot)");
    expect(formatDecisionLoss(0.05, 1.2)).toBe("−0.05 bb (1.2% of pot)");
    expect(formatDecisionLoss(0, 0)).toBe("0 bb (0.0% of pot)");

    setLocale("zh");
    expect(formatDecisionLoss(1.8, 7.8)).toBe("−1.8 bb（底池的 7.8%）");
    expect(formatDecisionLoss(0, 0)).toBe("0 bb（底池的 0.0%）");
  });

  it("fallback 建议：explain 隐藏频率条，explainDecision 返回 ungraded/heuristic 且 EV 为 null", () => {
    const fb: Advice = {
      ...adviceWith({
        source: "L4",
        approximate: true,
        approximations: ["启发式", "翻前未覆盖：固定兜底"],
        fallback: true,
        actions: [
          { action: { kind: "fold" }, freq: 0.8, ev: null },
          { action: { kind: "call" }, freq: 0.15, ev: null },
          { action: { kind: "raise" }, freq: 0.05, ev: null },
        ],
      }),
      layer: "L4",
      approx: true,
      approximations: ["启发式", "翻前未覆盖：固定兜底"],
      fallback: true,
      ruleOfThumb: "This spot isn't in the solver library — rule of thumb: fold weak hands.",
    };

    const exp = explain(fb, obs);
    expect(exp.fallback).toBe(true);
    expect(exp.freqBar).toEqual([]);
    expect(exp.ruleOfThumb).toContain("solver library");

    const rev = explainDecision(fb, obs, { type: "raise", to: 450 });
    expect(rev.grade).toBe("ungraded");
    expect(rev.ungradedReason).toBe("heuristic");
    expect(rev.evLossBb).toBeNull();
    expect(rev.evLossBb100).toBeNull();
    expect(rev.evLossPotPct).toBeNull();
    expect(rev.bestLabel).toBe("");
    expect(rev.mixed).toBe(false);
  });

  it("有 EV 的单次决策 reason 使用 bb 损失而不是每 100 手多输", () => {
    const a = adviceWith({
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 1, ev: 13 },
      ],
    });
    const r = explainDecision(a, obs, fold);
    expect(r.evLossBb?.value).toBeCloseTo(0.13, 4);
    const text = segsToText(r.reason, r.numbers);
    expect(text).toContain("0.13 bb");
    expect(text).not.toContain("每 100 手");
  });
});
