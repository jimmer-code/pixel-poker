import { describe, expect, it } from "vitest";
import { leakReport } from "../src/training/leaks";
import type { DecisionLog } from "../src/training/types";

function log(patch: Partial<DecisionLog>): DecisionLog {
  return {
    at: 0,
    kind: "table",
    spotId: "spot",
    street: "preflop",
    conceptIds: ["preflop.rfi", "preflop.rfi.BTN", "preflop.position"],
    source: "L1",
    grade: "mistake",
    evLossPotPct: null,
    evLossBb: null,
    ...patch,
  };
}

describe("leakReport", () => {
  it("每个决策只进一个具体漏洞桶，桶的亏损总和与日志一致", () => {
    const logs = [
      log({ at: 90, spotId: "rfi-a" }),
      log({ at: 80, spotId: "rfi-b", grade: "blunder" }),
      log({ at: 70, spotId: "vs-rfi", conceptIds: ["preflop", "preflop.vs-rfi"] }),
      log({ at: 60, spotId: "dry-cbet", street: "flop", conceptIds: ["flop", "flop.cbet", "flop.cbet.dry"], source: "L2", evLossBb: 4 }),
      log({ at: 50, spotId: "l4", source: "L4" }),
      log({ at: -200_000_000, spotId: "old" }),
    ];
    const rows = leakReport(logs, { now: 100, windowDays: 1, top: 10 });
    expect(rows.map((row) => row.name)).toEqual(["翻牌持续下注（干燥）", "BTN 开池", "面对开池"]);
    expect(rows.every((row) => row.decisions === 1 || row.decisions === 2)).toBe(true);
    expect(rows.reduce((sum, row) => sum + row.evLostBb, 0)).toBe(6.5);
    expect(rows.find((row) => row.name === "BTN 开池")?.conceptIds).toEqual(["preflop.rfi.BTN"]);
    expect(rows.find((row) => row.name === "面对开池")?.conceptIds).toEqual(["preflop.vs-rfi"]);
  });

  it("L2/L3 使用真实 bb，L1 使用保守当量", () => {
    const rows = leakReport(
      [
        log({ at: 100, street: "flop", conceptIds: ["flop", "flop.vs-cbet"], source: "L2", evLossBb: 4 }),
        log({ at: 100, street: "flop", conceptIds: ["flop", "flop.vs-cbet"], source: "L3", evLossBb: 2 }),
        log({ at: 100, street: "flop", conceptIds: ["flop", "flop.vs-cbet"], source: "L1", evLossBb: null, grade: "mistake" }),
      ],
      { now: 100, windowDays: 1 },
    );
    expect(rows[0]?.name).toBe("面对持续下注");
    expect(rows[0]?.evLostBb).toBe(6.5);
    expect(rows[0]?.decisions).toBe(3);
  });

  it("ungraded 决策不计入漏洞报告或决策数", () => {
    const rows = leakReport(
      [
        log({ at: 100, street: "flop", conceptIds: ["flop", "flop.vs-cbet"], source: "L2", grade: "ungraded", evLossBb: null, evLossPotPct: null }),
        log({ at: 100, street: "flop", conceptIds: ["flop", "flop.vs-cbet"], source: "L2", grade: "ok", evLossBb: 0.2, evLossPotPct: 1 }),
      ],
      { now: 100, windowDays: 1 },
    );
    expect(rows[0]?.decisions).toBe(1);
    expect(rows[0]?.evLostBb).toBe(0);
  });
});
