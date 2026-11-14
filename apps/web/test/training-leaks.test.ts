import { describe, expect, it } from "vitest";
import { leakReport } from "../src/training/leaks";
import type { DecisionLog } from "../src/training/types";

function log(patch: Partial<DecisionLog>): DecisionLog {
  return {
    at: 0,
    kind: "table",
    spotId: "spot",
    street: "preflop",
    conceptIds: ["preflop.rfi.BTN"],
    source: "L1",
    grade: "mistake",
    evLossPotPct: null,
    evLossBb: null,
    ...patch,
  };
}

describe("leakReport", () => {
  it("按窗口过滤、聚合到第二层并统一排序", () => {
    const rows = leakReport(
      [
        log({ at: 90, spotId: "a" }),
        log({ at: 80, spotId: "b", grade: "blunder" }),
        log({ at: 90, spotId: "c", source: "L4" }),
        log({ at: -200_000_000, spotId: "old" }),
      ],
      { now: 100, windowDays: 1, top: 3 },
    );
    expect(rows[0]).toMatchObject({ conceptId: "preflop.rfi", name: "开池加注（RFI）", decisions: 2, mistakes: 2, evLostBb: 2 });
    expect(rows[0]?.sampleSpotIds).toEqual(["a", "b"]);
  });

  it("L2/L3 使用真实 bb，L1 使用保守当量", () => {
    const rows = leakReport(
      [
        log({ at: 100, source: "L2", conceptIds: ["flop.vs-cbet"], evLossBb: 4 }),
        log({ at: 100, source: "L3", conceptIds: ["flop.vs-cbet"], evLossBb: 2 }),
        log({ at: 100, source: "L1", conceptIds: ["flop.vs-cbet"], evLossBb: null, grade: "mistake" }),
      ],
      { now: 100, windowDays: 1 },
    );
    expect(rows[0]?.evLostBb).toBe(6.5);
    expect(rows[0]?.decisions).toBe(3);
  });
});
