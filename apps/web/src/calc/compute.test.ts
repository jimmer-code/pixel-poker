// compute.ts 单测：需要的胜率 / 跟注 EV / 诈唬弃牌率 / outs 估算与精确值 / 范围预设。
// 已知值与 PLAN 附录 A、@pp/evaluator 自测一致。
import { describe, expect, it } from "vitest";
import { parseRange, seededRng } from "@pp/evaluator";
import {
  bluffFoldNeeded,
  callEv,
  equityVsHand,
  equityVsRange,
  outsEstimate,
  outsInfo,
  parseVillainRange,
  RANGE_PRESETS,
  requiredEquity,
} from "./compute";

describe("requiredEquity 需要的胜率", () => {
  it("底池 100、下注 50 → 25%", () => {
    expect(requiredEquity(100, 50)).toBeCloseTo(0.25, 10);
  });
  it("满池 → 33.3%", () => {
    expect(requiredEquity(10, 10)).toBeCloseTo(1 / 3, 10);
  });
  it("半池 → 25%", () => {
    expect(requiredEquity(10, 5)).toBeCloseTo(0.25, 10);
  });
  it("1/3 池 → 20%", () => {
    expect(requiredEquity(12, 4)).toBeCloseTo(0.2, 10);
  });
  it("2 倍池 → 40%", () => {
    expect(requiredEquity(10, 20)).toBeCloseTo(0.4, 10);
  });
  it("边界：下注 0 → 0；底池 0 下注 >0 → 50%", () => {
    expect(requiredEquity(10, 0)).toBe(0);
    expect(requiredEquity(0, 5)).toBe(0.5);
    expect(requiredEquity(0, 0)).toBe(0);
  });
});

describe("callEv 跟注 EV", () => {
  it("必胜 → 赢 p+b", () => {
    expect(callEv(1, 10, 5)).toBeCloseTo(15, 10);
  });
  it("必输 → 亏 b", () => {
    expect(callEv(0, 10, 5)).toBeCloseTo(-5, 10);
  });
  it("e×(p+b) − (1−e)×b", () => {
    // 0.35×15 − 0.65×5 = 5.25 − 3.25 = 2
    expect(callEv(0.35, 10, 5)).toBeCloseTo(2, 10);
  });
  it("下注 0 时 EV = 胜率 × 底池", () => {
    expect(callEv(0.6, 10, 0)).toBeCloseTo(6, 10);
  });
});

describe("bluffFoldNeeded 诈唬弃牌率", () => {
  it("半池 → 1/3；满池 → 1/2；2 倍池 → 2/3", () => {
    expect(bluffFoldNeeded(10, 5)).toBeCloseTo(1 / 3, 10);
    expect(bluffFoldNeeded(10, 10)).toBeCloseTo(0.5, 10);
    expect(bluffFoldNeeded(10, 20)).toBeCloseTo(2 / 3, 10);
  });
  it("边界：下注 0 → 0", () => {
    expect(bluffFoldNeeded(10, 0)).toBe(0);
  });
});

describe("outsEstimate 心算估法 vs 精确值", () => {
  it("9 outs 下一张：估 18%，精确 19.1%", () => {
    const r = outsEstimate(9, 47, "one");
    expect(r.estimate).toBeCloseTo(0.18, 10);
    expect(r.exact).toBeCloseTo(9 / 47, 10);
  });
  it("9 outs 到河牌：outs>8 触发修正，估 36−1=35%，精确 34.97%", () => {
    const r = outsEstimate(9, 47, "two");
    expect(r.estimate).toBeCloseTo(0.35, 10);
    expect(r.exact).toBeCloseTo(0.3497, 3);
  });
  it("15 outs 到河牌用修正：估 60−7=53%，精确 ≈54.1%", () => {
    const r = outsEstimate(15, 47, "two");
    expect(r.estimate).toBeCloseTo(0.53, 10);
    expect(r.exact).toBeCloseTo(1 - (32 * 31) / (47 * 46), 10);
    expect(Math.abs(r.estimate - r.exact)).toBeLessThan(0.02);
  });
  it("8 outs 不触发修正：估 32%", () => {
    expect(outsEstimate(8, 47, "two").estimate).toBeCloseTo(0.32, 10);
  });
  it("0 outs → 0", () => {
    expect(outsEstimate(0, 47, "two").exact).toBe(0);
    expect(outsEstimate(0, 46, "one").exact).toBe(0);
  });
});

describe("outsInfo 枚举 outs", () => {
  it("同花听牌 9 outs；6x/7x 成对仍输 = 6 张脏 outs", () => {
    const r = outsInfo(["6h", "7h"], ["As", "Ad"], ["2h", "3h", "Qd"])!;
    expect(r.behind).toBe(true);
    expect(r.outs).toHaveLength(9);
    expect(r.dirty).toHaveLength(6);
    expect(r.live).toBe(45);
  });
  it("公共牌不足 3 张 → null", () => {
    expect(outsInfo(["Ah", "Kd"], ["Qh", "Qd"], [])).toBeNull();
  });
  it("河牌没有 outs", () => {
    const r = outsInfo(["6h", "7h"], ["As", "Ad"], ["2h", "3h", "Qd", "5c", "9s"])!;
    expect(r.outs).toHaveLength(0);
    expect(r.behind).toBe(true);
  });
  it("领先时 behind=false（调用方反查对手 outs）", () => {
    const r = outsInfo(["As", "Ad"], ["6h", "7h"], ["2h", "3h", "Qd"])!;
    expect(r.behind).toBe(false);
  });
});

describe("范围预设（parseRange 语法 + 组合数标定）", () => {
  it("四个预设都能解析，组合数 ≈ 10/20/35/50%", () => {
    const counts = RANGE_PRESETS.map((p) => parseRange(p.text).length);
    expect(counts[0]! / 1326).toBeGreaterThanOrEqual(0.08);
    expect(counts[0]! / 1326).toBeLessThanOrEqual(0.12);
    expect(counts[1]! / 1326).toBeGreaterThanOrEqual(0.17);
    expect(counts[1]! / 1326).toBeLessThanOrEqual(0.23);
    expect(counts[2]! / 1326).toBeGreaterThanOrEqual(0.32);
    expect(counts[2]! / 1326).toBeLessThanOrEqual(0.38);
    expect(counts[3]! / 1326).toBeGreaterThanOrEqual(0.45);
    expect(counts[3]! / 1326).toBeLessThanOrEqual(0.55);
  });
  it("空文本 → 空组合；坏语法 → 抛错", () => {
    expect(parseVillainRange("  ")).toHaveLength(0);
    expect(() => parseVillainRange("ZZ")).toThrow();
  });
});

describe("胜率（精确 / 抽样标注）", () => {
  it("AhAs vs KdKc 翻前 = 81.26%", () => {
    const r = equityVsHand(["Ah", "As"], ["Kd", "Kc"], []);
    expect(r.equity).toBeCloseTo(0.8126, 3);
    expect(r.exact).toBe(true);
  });
  it("手牌 vs 范围：翻牌圈组合少时精确枚举", () => {
    const range = parseRange("QQ+,AKs,AQo");
    const r = equityVsRange(["Ah", "As"], range, ["2c", "7d", "Jh"], seededRng(1));
    expect(r.exact).toBe(true);
    expect(r.equity).toBeGreaterThan(0.6);
    expect(r.marginPct).toBe(0);
  });
  it("手牌 vs 范围：翻前组合多时抽样并给出误差", () => {
    const range = parseRange(RANGE_PRESETS[1]!.text);
    const r = equityVsRange(["Ah", "As"], range, [], seededRng(1));
    expect(r.exact).toBe(false);
    expect(r.samples).toBe(20000);
    expect(r.marginPct).toBeGreaterThan(0);
    expect(r.marginPct).toBeLessThan(1);
    expect(r.equity).toBeGreaterThan(0.7);
  });
});
