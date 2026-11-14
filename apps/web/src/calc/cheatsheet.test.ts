// 速查卡数字核对：同花听牌 9 outs 翻牌到河牌 34.97%、满池需要 33.3%、AhAs vs KdKc 81.26%。
import { describe, expect, it } from "vitest";
import { drawRows, evExample, preflopRows, sizingRows } from "./compute";

describe("速查卡已知值", () => {
  it("同花听牌 9 outs 翻牌到河牌精确 34.97%", () => {
    const flush = drawRows().find((r) => r.outs === 9)!;
    expect(flush.exactTwo).toBeCloseTo(0.3497, 4);
    expect(flush.estTwo).toBeCloseTo(0.35, 10); // outs>8：×4−(outs−8) = 35%
    expect(flush.exactOne).toBeCloseTo(9 / 47, 10);
  });
  it("满池需要的胜率 = 33.3%、诈唬弃牌率 = 50%", () => {
    const full = sizingRows().find((r) => r.label === "满池")!;
    expect(full.need).toBeCloseTo(1 / 3, 3);
    expect(full.foldNeed).toBeCloseTo(0.5, 3);
  });
  it("AhAs vs KdKc 翻前 = 81.26%", () => {
    const row = preflopRows().find((r) => r.label.includes("AA vs KK"))!;
    expect(row.equity).toBeCloseTo(0.8126, 3);
  });
  it("EV 例题自洽：ev = e×(p+b) − (1−e)×b", () => {
    const { p, b, equity, ev } = evExample();
    expect(ev).toBeCloseTo(equity * (p + b) - (1 - equity) * b, 10);
    expect(equity).toBeCloseTo(0.3497, 3);
  });
});
