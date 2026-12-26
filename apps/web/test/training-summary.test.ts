import { describe, expect, it } from "vitest";
import type { DecisionReview, NumberRef } from "@pp/explain";
import type { Observation } from "@pp/engine";
import { summaryFrom } from "../src/training/SpotTrainer";
import { summarizeDailyLogs } from "../src/training/DailyScreen";
import type { DecisionLog, TrainingSpot } from "../src/training/types";

const obs: Observation = {
  handId: 1,
  seat: 0,
  holeCards: ["As", "Kd"],
  board: [],
  street: "preflop",
  button: 0,
  smallBlind: 1,
  bigBlind: 2,
  seats: [
    { seat: 0, playerId: "hero", name: "Hero", stack: 100, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
    { seat: 1, playerId: "villain", name: "Villain", stack: 100, committedThisStreet: 2, folded: false, allIn: false, inHand: true },
  ],
  pot: 3,
  toAct: 0,
  legal: { seat: 0, canFold: true, canCheck: false, callAmount: 2, betRange: { kind: "raise", min: 4, max: 100 } },
  events: [],
};

function spot(id: string): TrainingSpot {
  return { id, obs, heroSeat: 0, origin: "preflop", conceptIds: [], label: id };
}

function num(id: string, unit: NumberRef["unit"], value: number): NumberRef {
  return { id, value, unit, display: { simple: String(value), pro: String(value) }, source: "test" };
}

function review(grade: DecisionReview["grade"], evBb: number | null, evPotPct: number | null = evBb): DecisionReview {
  return {
    grade,
    mixed: false,
    heroAction: { kind: "call", label: "跟注" },
    bestLabel: "弃牌",
    reason: [],
    evLossBb: evBb === null ? null : num("evLossBb", "bb", evBb),
    evLossBb100: evBb === null ? null : num("evLossBb100", "bb100", evBb * 100),
    evLossPotPct: evPotPct === null ? null : num("evLossPotPct", "potPct", evPotPct),
    numbers: {},
    notes: [],
  };
}

function log(patch: Partial<DecisionLog>): DecisionLog {
  return {
    at: 1000,
    kind: "table",
    spotId: "s",
    street: "preflop",
    conceptIds: [],
    source: "L1",
    grade: "mistake",
    evLossPotPct: null,
    evLossBb: null,
    ...patch,
  };
}

describe("SpotTrainer summaryFrom", () => {
  it("2 个翻前失误（无 EV）→ evKnown=false，mistakes=2，不报假 0.00bb", () => {
    const spots = [spot("a"), spot("b")];
    const s = summaryFrom(spots, [
      { spot: spots[0]!, review: review("mistake", null) },
      { spot: spots[1]!, review: review("mistake", null) },
    ]);
    expect(s.evKnown).toBe(false);
    expect(s.mistakes).toBe(2);
    expect(s.totalEvLossBb).toBe(0);
  });

  it("翻牌有 EV + 翻前无 EV 混合 → evKnown=false", () => {
    const spots = [spot("a"), spot("b")];
    const s = summaryFrom(spots, [
      { spot: spots[0]!, review: review("best", 0) },
      { spot: spots[1]!, review: review("mistake", null) },
    ]);
    expect(s.evKnown).toBe(false);
    expect(s.mistakes).toBe(1);
  });

  it("全部有 EV → evKnown=true，合计准确", () => {
    const spots = [spot("a"), spot("b")];
    const s = summaryFrom(spots, [
      { spot: spots[0]!, review: review("ok", 0.4, 2) },
      { spot: spots[1]!, review: review("mistake", 1.8, 7.8) },
    ]);
    expect(s.evKnown).toBe(true);
    expect(s.totalEvLossBb).toBeCloseTo(2.2, 6);
    expect(s.totalEvLossPotPct).toBeCloseTo(9.8, 6);
  });

  it("ungraded 兜底题不拉低 evKnown，也不进入 worst", () => {
    const spots = [spot("a"), spot("b")];
    const s = summaryFrom(spots, [
      { spot: spots[0]!, review: review("best", 0) },
      { spot: spots[1]!, review: { ...review("ungraded", null), ungradedReason: "heuristic" } },
    ]);
    expect(s.evKnown).toBe(true);
    expect(s.worst).toHaveLength(0);
  });

  it("全部是 ungraded 兜底题 → evKnown=false，worst 为空", () => {
    const spots = [spot("a")];
    const s = summaryFrom(spots, [
      { spot: spots[0]!, review: { ...review("ungraded", null), ungradedReason: "heuristic" } },
    ]);
    expect(s.evKnown).toBe(false);
    expect(s.worst).toHaveLength(0);
  });
});

describe("DailyScreen summarizeDailyLogs", () => {
  it("有翻前无 EV 失误 → evKnown=false，不编造 0.5/1.5bb", () => {
    const out = summarizeDailyLogs(
      [
        log({ at: 200, source: "L1", grade: "mistake", evLossBb: null }),
        log({ at: 201, source: "L1", grade: "blunder", evLossBb: null }),
      ],
      100,
      0,
    );
    expect(out.decisions).toBe(2);
    expect(out.mistakes).toBe(2);
    expect(out.evKnown).toBe(false);
    expect(out.avg).toBeNull();
    expect(out.comparison).toBe("—");
  });

  it("全部有 EV 且排除 ungraded → evKnown=true，计算准确", () => {
    const out = summarizeDailyLogs(
      [
        log({ at: 50, source: "L2", grade: "mistake", evLossBb: 2.0 }),
        log({ at: 200, source: "L2", grade: "best", evLossBb: 0 }),
        log({ at: 201, source: "L2", grade: "mistake", evLossBb: 1.0 }),
        log({ at: 202, source: "L2", grade: "ungraded", evLossBb: null }),
      ],
      100,
      0,
    );
    expect(out.decisions).toBe(2);
    expect(out.mistakes).toBe(1);
    expect(out.evKnown).toBe(true);
    expect(out.loss).toBeCloseTo(1.0, 6);
    expect(out.avg).toBeCloseTo(0.5, 6);
    expect(out.comparison).toBe("↓ 1.50bb");
  });
});
