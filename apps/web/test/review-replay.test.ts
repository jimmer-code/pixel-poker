import { afterEach, describe, expect, it } from "vitest";
import type { HandHistory, PublicEvent } from "@pp/engine";
import type { Advice } from "@pp/advisor";
import type { SpotStrategy } from "@pp/coach";
import { setLocale } from "@pp/i18n";
import {
  buildReplay,
  actionLabelOf,
  gradeLabel,
  streetLabel,
  GRADE_ZH,
  STREET_LABEL,
  STREETS,
} from "../src/review/replay";
import { ensureExplainData } from "../src/viz/explainData";
import type { HandRecord } from "../src/review/record";

const BB = 100;

// explainDecision() 是同步函数：浏览器里先注册讲解数据（vite ?raw 导入）。
ensureExplainData();

function spot(actions: SpotStrategy["actions"], pot: number, source: SpotStrategy["source"] = "L2"): SpotStrategy {
  return { source, approximate: false, approximations: [], actions, pot, bigBlind: BB };
}

function advice(s: SpotStrategy): Advice {
  return {
    spot: s,
    layer: s.source,
    approx: false,
    approximations: [],
    offGtoLine: false,
    ranges: {},
    timing: { totalMs: 1, solveMs: 0 },
  };
}

/** 一手最小的三人桌历史：BTN 加注 → BB 跟注 → 翻牌 BB 过牌 / BTN 过牌。 */
function history(heroSeat = 2): HandHistory {
  const events: PublicEvent[] = [
    {
      type: "hand-start",
      handId: 7,
      button: heroSeat,
      seats: [
        { seat: 0, playerId: "a", stack: 10_000 },
        { seat: 1, playerId: "b", stack: 10_000 },
        { seat: 2, playerId: "c", stack: 10_000 },
      ],
    },
    { type: "post-blind", seat: 0, kind: "sb", amount: 50 },
    { type: "post-blind", seat: 1, kind: "bb", amount: 100 },
    { type: "action", seat: 2, street: "preflop", action: { type: "raise", to: 250 }, committed: 250, allIn: false },
    { type: "action", seat: 0, street: "preflop", action: { type: "fold" }, committed: 50, allIn: false },
    { type: "action", seat: 1, street: "preflop", action: { type: "call" }, committed: 250, allIn: false },
    { type: "board", street: "flop", cards: ["Ah", "Kd", "Qc"] },
    { type: "action", seat: 1, street: "flop", action: { type: "check" }, committed: 0, allIn: false },
    { type: "action", seat: 2, street: "flop", action: { type: "check" }, committed: 0, allIn: false },
    { type: "award", seat: 2, amount: 550, potIndex: 0 },
    { type: "hand-end", handId: 7 },
  ];
  return {
    id: 7,
    button: heroSeat,
    config: { maxSeats: 6, smallBlind: 50, bigBlind: 100 },
    startingStacks: { 0: 10_000, 1: 10_000, 2: 10_000 },
    holeCards: { 0: ["7h", "2c"], 1: ["Jd", "4s"], 2: ["Ac", "Jc"] },
    board: ["Ah", "Kd", "Qc"],
    events,
    finalStacks: { 0: 9900, 1: 9750, 2: 10_350 },
  };
}

function record(overrides: Partial<HandRecord> = {}): HandRecord {
  const h = history();
  return {
    v: 1,
    savedAt: 1_700_000_000_000,
    heroSeat: 2,
    history: h,
    decisions: [
      {
        obs: {
          handId: 7,
          seat: 2,
          holeCards: ["Ac", "Jc"],
          board: [],
          street: "preflop",
          button: 2,
          smallBlind: 50,
          bigBlind: 100,
          seats: [
            { seat: 0, playerId: "a", name: "A", stack: 9950, committedThisStreet: 50, folded: false, allIn: false, inHand: true },
            { seat: 1, playerId: "b", name: "B", stack: 9900, committedThisStreet: 100, folded: false, allIn: false, inHand: true },
            { seat: 2, playerId: "c", name: "C", stack: 9750, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
          ],
          pot: 150,
          toAct: 2,
          legal: { seat: 2, canFold: true, canCheck: false, callAmount: 100, betRange: { kind: "raise", min: 200, max: 10_000 } },
          events: h.events.slice(0, 3),
        },
        advice: advice(
          spot([{ action: { kind: "raise", to: 250 }, freq: 1, ev: null }], 150, "L1"),
        ),
        action: { type: "raise", to: 250 },
      },
      {
        obs: {
          handId: 7,
          seat: 2,
          holeCards: ["Ac", "Jc"],
          board: ["Ah", "Kd", "Qc"],
          street: "flop",
          button: 2,
          smallBlind: 50,
          bigBlind: 100,
          seats: [
            { seat: 1, playerId: "b", name: "B", stack: 9750, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
            { seat: 2, playerId: "c", name: "C", stack: 9750, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
          ],
          pot: 550,
          toAct: 2,
          legal: { seat: 2, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 100, max: 9750 } },
          events: h.events.slice(0, 9),
        },
        advice: advice(
          spot(
            [
              { action: { kind: "check" }, freq: 0.5, ev: 100 },
              { action: { kind: "bet", potPct: 0.66, to: 363 }, freq: 0.5, ev: 100 },
            ],
            550,
          ),
        ),
        action: { type: "check" },
      },
    ],
    ...overrides,
  };
}

describe("buildReplay", () => {
  it("逐街整理：只保留打过的街，底池按街累计", () => {
    const m = buildReplay(record());
    expect(m.streets.map((s) => s.street)).toEqual(["preflop", "flop"]);
    const pre = m.streets[0]!;
    expect(pre.events.map((e) => e.text)).toEqual(["加注 250", "弃牌", "跟注"]);
    expect(pre.potAfter).toBe(550);
    const flop = m.streets[1]!;
    expect(flop.board).toEqual(["Ah", "Kd", "Qc"]);
    expect(flop.decisions).toHaveLength(1);
  });

  it("决策点带评级、EV 损失和混合标记（混合 → 最佳，标「混合，正常」）", () => {
    const m = buildReplay(record());
    const flop = m.streets[1]!.decisions[0]!;
    expect(flop.grade).toBe("最佳");
    expect(flop.mixed).toBe(true);
    expect(flop.evLossChips).toBe(0);
    expect(flop.evLossBb100).toBe(0); // 混合时 explainDecision 把损失置 0
    expect(flop.review!.notes.join("")).toContain("混合");
    const pre = m.streets[0]!.decisions[0]!;
    // L1 翻前没有 EV：只按频率评级，不换算 bb
    expect(pre.evLossChips).toBeNull();
    expect(pre.evLossBb100).toBeNull();
    expect(pre.grade).toBe("最佳");
  });

  it("打错时给出 EV 损失和每 100 手多输（explainDecision 口径）", () => {
    const rec = record();
    const flop = rec.decisions[1]!;
    // 玩家过牌但 GTO 只下注（EV 差 40 筹码 ≈ 7.3% 底池 → 失误 2–8%）
    rec.decisions[1] = {
      ...flop,
      advice: advice(
        spot(
          [
            { action: { kind: "check" }, freq: 0, ev: 60 },
            { action: { kind: "bet", potPct: 0.66, to: 363 }, freq: 1, ev: 100 },
          ],
          550,
        ),
      ),
    };
    const m = buildReplay(rec);
    const d = m.streets[1]!.decisions[0]!;
    expect(d.grade).toBe("失误");
    expect(d.evLossChips).toBeCloseTo(40, 6);
    // 40 筹码 = 0.4bb，单手 → 每 100 手 40bb（explainDecision 的 evLossBb100）
    expect(d.evLossBb100).toBeCloseTo(40, 6);
    expect(d.numbers["evLossBb100"]!.value).toBeCloseTo(40, 6);
    // 一句话原因来自 coach 的 reason 模板，不是空串
    expect(d.reasonText.length).toBeGreaterThan(0);
    expect(d.reasonSegs.length).toBeGreaterThan(0);
    expect(m.worstGrade).toBe("失误");
  });

  it("没有 advice 的决策点标「这一步没有建议」", () => {
    const rec = record();
    rec.decisions[1] = { ...rec.decisions[1]!, advice: null };
    const m = buildReplay(rec);
    const d = m.streets[1]!.decisions[0]!;
    expect(d.noAdvice).toBe(true);
    expect(d.grade).toBeNull();
    expect(d.note).toBe("这一步没有建议");
  });

  it("结果按起始/结束筹码算", () => {
    expect(buildReplay(record()).resultText).toBe("你 +350");
  });

  it("反事实数据点：翻后第一个面对下注的决策点", () => {
    const rec = record();
    const flop = rec.decisions[1]!;
    rec.decisions[1] = {
      ...flop,
      obs: { ...flop.obs, legal: { seat: 2, canFold: true, canCheck: false, callAmount: 275, betRange: null }, pot: 825 },
      action: { type: "fold" },
      advice: advice(
        spot([{ action: { kind: "fold" }, freq: 1, ev: null }], 825, "L3"),
      ),
    };
    rec.decisions[1] = {
      ...rec.decisions[1]!,
      advice: { ...rec.decisions[1]!.advice!, ranges: { 1: [{ cards: ["Jd", "4s"], weight: 0.5 }] } },
    };
    const m = buildReplay(rec);
    expect(m.counterfactual).not.toBeNull();
    expect(m.counterfactual!.pot).toBe(825);
    expect(m.counterfactual!.bet).toBe(275);
    expect(m.counterfactual!.villainRange).toHaveLength(1);
  });

  it("评级阈值来自 data/coach/grading.yaml（replay 不再自带常量）", () => {
    // best 段的边界：损失 0.5% 底池 = 最佳，2% 以内 = 可接受（阈值 0.5 / 2）。
    const rec = record();
    const flop = rec.decisions[1]!;
    const graded = (evLossChips: number): string => {
      rec.decisions[1] = {
        ...flop,
        advice: advice(
          spot(
            [
              { action: { kind: "check" }, freq: 0, ev: 100 - evLossChips },
              { action: { kind: "bet", potPct: 0.66, to: 363 }, freq: 1, ev: 100 },
            ],
            550,
          ),
        ),
      };
      return buildReplay(rec).streets[1]!.decisions[0]!.grade!;
    };
    expect(graded(0.5 * 0.005 * 100)).toBe("最佳"); // 0.5% × 550 = 2.75 筹码
    expect(graded(0.01 * 550)).toBe("可接受"); // 1% 底池
    expect(graded(0.05 * 550)).toBe("失误"); // 5% 底池
    expect(graded(0.2 * 550)).toBe("大错"); // 20% 底池
  });

  it("grade 英文 → 中文映射", () => {
    expect(GRADE_ZH.best).toBe("最佳");
    expect(GRADE_ZH.ok).toBe("可接受");
    expect(GRADE_ZH.mistake).toBe("失误");
    expect(GRADE_ZH.blunder).toBe("大错");
  });

  it("动作文案", () => {
    expect(actionLabelOf({ type: "bet", to: 300 })).toBe("下注 300");
    expect(actionLabelOf({ type: "raise", to: 900 })).toBe("加注 900");
    expect(actionLabelOf({ type: "fold" })).toBe("弃牌");
  });
});

describe("handSteps（复盘时间轴）", () => {
  it("决策步停在行动之前，其余步停在事件之后；最后一步是结果", async () => {
    const { handSteps, decisionEvents } = await import("../src/review/steps");
    const r = record();
    // 第 2 个决策的 obs.events 长度对不上（9 → award），按顺序回退到 hero 的第 2 个动作。
    expect(decisionEvents(r)).toEqual([3, 8]);
    const hs = handSteps(r);
    expect(hs.steps.map((s) => s.kind)).toEqual(["action", "action", "action", "board", "action", "action", "end"]);
    const dec = hs.steps.filter((s) => s.decision !== null);
    expect(dec.map((s) => s.decision)).toEqual([0, 1]);
    // 决策步：hero 的动作还没上桌（翻前还没加注，本街下注仍为 0）。
    const pre = dec[0]!.frame.seats.find((s) => s.seat === 2)!;
    expect(pre.bet).toBe(0);
    expect(pre.lastAct).toBeNull();
    // 对手的动作步：动作已经上桌。
    const fold = hs.steps[1]!.frame.seats.find((s) => s.seat === 0)!;
    expect(fold.folded).toBe(true);
    // 结果步 = 最后一帧，hero 赢下底池。
    const end = hs.steps[hs.steps.length - 1]!;
    expect(end.frame).toBe(hs.frames[hs.frames.length - 1]);
    expect(end.frame.seats.find((s) => s.seat === 2)!.won).toBe(550);
    // 对手底牌在没摊牌时不出现。
    expect(end.frame.seats.find((s) => s.seat === 1)!.cards).toBeNull();
  });
});

describe("review replay labels in English locale (no CJK)", () => {
  const CJK = /[\u3400-\u9fff]/;

  afterEach(() => {
    setLocale("zh");
  });

  it("grade, street, action, result, and no-advice labels contain no CJK", () => {
    setLocale("en");
    for (const st of STREETS) {
      expect(STREET_LABEL[st]).not.toMatch(CJK);
      expect(streetLabel(st)).toBe(STREET_LABEL[st]);
    }
    for (const g of ["best", "ok", "mistake", "blunder", "ungraded"] as const) {
      expect(GRADE_ZH[g]).not.toMatch(CJK);
      expect(gradeLabel(g)).toBe(GRADE_ZH[g]);
    }
    expect(actionLabelOf({ type: "fold" })).toBe("Fold");
    expect(actionLabelOf({ type: "check" })).toBe("Check");
    expect(actionLabelOf({ type: "call" })).toBe("Call");
    expect(actionLabelOf({ type: "bet", to: 300 })).toBe("Bet 300");
    expect(actionLabelOf({ type: "raise", to: 900 })).toBe("Raise 900");

    const rec = record();
    rec.decisions[1] = {
      ...rec.decisions[1]!,
      advice: advice(
        spot(
          [
            { action: { kind: "check" }, freq: 0, ev: 60 },
            { action: { kind: "bet", potPct: 0.66, to: 363 }, freq: 1, ev: 100 },
          ],
          550,
        ),
      ),
    };
    const m = buildReplay(rec);
    expect(m.resultText).toBe("You +350");
    expect(m.worstGrade).toBe("Mistake");
    for (const s of m.streets) {
      expect(s.label).not.toMatch(CJK);
      for (const e of s.events) expect(e.text).not.toMatch(CJK);
      for (const d of s.decisions) {
        expect(d.actionText).not.toMatch(CJK);
        if (d.grade) expect(d.grade).not.toMatch(CJK);
      }
    }

    const noAdv = record();
    noAdv.decisions[1] = { ...noAdv.decisions[1]!, advice: null };
    const m2 = buildReplay(noAdv);
    expect(m2.streets[1]!.decisions[0]!.note).not.toMatch(CJK);
  });

  it("handSteps fallback seat name contains no CJK", async () => {
    setLocale("en");
    const { handSteps } = await import("../src/review/steps");
    const r = record();
    r.decisions = [];
    r.history.events = r.history.events.filter((e) => e.type !== "hand-start");
    const hs = handSteps(r);
    for (const seat of hs.frames[0]!.seats) {
      expect(seat.name).not.toMatch(CJK);
    }
  });
});
