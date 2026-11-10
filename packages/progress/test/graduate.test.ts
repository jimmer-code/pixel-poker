// 毕业判定（PLAN 7.4）：手数下限 + 平均 EV 损失 < 1%pot + 大错率 < 2%，严格小于。
import { describe, expect, it } from "vitest";
import {
  createProgressState,
  graduationStatus,
  recordGraduationSample,
} from "../src/index";
import { testConfig } from "./helpers";

const CFG = testConfig();

function acc(hands: number, decisions: number, evSum: number, blunders: number) {
  return recordGraduationSample(createProgressState(), {
    hands,
    decisions,
    evLossSumPotPct: evSum,
    blunders,
  });
}

describe("毕业判定边界", () => {
  it("空累计不达标；手数不足不达标", () => {
    expect(graduationStatus(createProgressState(), CFG).eligible).toBe(false);
    const s = acc(999, 200, 100, 2); // 平均 0.5%pot、大错率 1%，但 999 手
    expect(graduationStatus(s, CFG).eligible).toBe(false);
    expect(graduationStatus(s, CFG).hands).toBe(999);
  });

  it("1000 手 + 平均损失 <1% + 大错率 <2% → 达标", () => {
    const s = acc(1000, 200, 199.9, 3); // avg 0.9995，rate 0.015
    const g = graduationStatus(s, CFG);
    expect(g.eligible).toBe(true);
    expect(g.avgEvLossPotPct).toBeCloseTo(0.9995, 6);
    expect(g.blunderRate).toBeCloseTo(0.015, 6);
  });

  it("恰好等于阈值不算：avg=1.0 或 rate=0.02 都不达标（严格小于）", () => {
    const avgEq = acc(1000, 200, 200, 3); // avg=1.0 整
    expect(graduationStatus(avgEq, CFG).eligible).toBe(false);
    const rateEq = acc(1000, 200, 100, 4); // rate=0.02 整
    expect(graduationStatus(rateEq, CFG).eligible).toBe(false);
    // 各自另一个条件放宽也没救
    const bothEq = acc(1000, 200, 200, 4);
    expect(graduationStatus(bothEq, CFG).eligible).toBe(false);
  });

  it("无决策样本（decisions=0）即使手数够也不达标", () => {
    const s = acc(2000, 0, 0, 0);
    const g = graduationStatus(s, CFG);
    expect(g.avgEvLossPotPct).toBeNull();
    expect(g.blunderRate).toBeNull();
    expect(g.eligible).toBe(false);
  });

  it("样本累计：多次 record 求和", () => {
    let s = createProgressState();
    s = recordGraduationSample(s, { hands: 600, decisions: 100, evLossSumPotPct: 100, blunders: 1 });
    s = recordGraduationSample(s, { hands: 400, decisions: 100, evLossSumPotPct: 80, blunders: 2 });
    const g = graduationStatus(s, CFG);
    expect(g.hands).toBe(1000);
    expect(g.decisions).toBe(200);
    expect(g.avgEvLossPotPct).toBeCloseTo(0.9, 10);
    expect(g.blunderRate).toBeCloseTo(0.015, 10);
    expect(g.eligible).toBe(true);
  });
});
