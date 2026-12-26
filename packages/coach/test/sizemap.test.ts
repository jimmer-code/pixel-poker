// 伪谐波尺度映射的边界与性质测试（Ganzfried & Sandholm, IJCAI 2013）。
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import { abstractSizesOf, mapBetSize } from "../src/index";

describe("mapBetSize", () => {
  const sizes = [0.33, 0.75, 1.5];

  it("恰好等于某个尺度 → 权重 1，不算近似", () => {
    for (const s of sizes) {
      const m = mapBetSize(s, sizes);
      expect(m.mapped).toEqual([s]);
      expect(m.weights).toEqual([1]);
      expect(m.approximated).toBe(false);
      expect(m.note).toBe("");
    }
  });

  it("小于最小尺度 → 钳到最小，标注近似", () => {
    const m = mapBetSize(0.1, sizes);
    expect(m.mapped).toEqual([0.33]);
    expect(m.weights).toEqual([1]);
    expect(m.approximated).toBe(true);
    expect(m.note).toContain("尺度近似");
  });

  it("大于最大尺度 → 钳到最大（含没打到全下的超大注）", () => {
    const m = mapBetSize(5, sizes);
    expect(m.mapped).toEqual([1.5]);
    expect(m.weights).toEqual([1]);
    expect(m.approximated).toBe(true);
  });

  it("相邻两尺度之间 → 伪谐波权重，期望 MDF 1/(1+x) 不变", () => {
    const x = 0.5;
    const m = mapBetSize(x, sizes);
    expect(m.mapped).toEqual([0.33, 0.75]);
    const [wA, wB] = m.weights;
    // Ganzfried & Sandholm 2013：f(x) = (B−x)(1+A) / ((B−A)(1+x))
    expect(wA).toBeCloseTo(((0.75 - x) * 1.33) / (0.42 * (1 + x)), 10);
    expect(wA! + wB!).toBeCloseTo(1, 10);
    // 核心性质：E[1/(1+mapped)] = 1/(1+x)（期望意义下 MDF 不变）
    expect(wA! / 1.33 + wB! / 1.75).toBeCloseTo(1 / (1 + x), 10);
    expect(m.approximated).toBe(true);
    expect(m.note).toContain("33%/75%");
  });

  it("映射结果偏向较近一侧的尺度", () => {
    const near = mapBetSize(0.4, sizes); // 0.4 靠近 0.33
    expect(near.weights[0]!).toBeGreaterThan(near.weights[1]!);
    const far = mapBetSize(0.7, sizes); // 0.7 靠近 0.75
    expect(far.weights[1]!).toBeGreaterThan(far.weights[0]!);
  });

  it("全下作为一个尺度：实际全下精确命中，小于全下的大注映射到全下", () => {
    // 底池 100，有效筹码 400 → 全下尺度按 4.0 放入
    const withAllin = [0.5, 1.0, 4.0];
    const jam = mapBetSize(4.0, withAllin);
    expect(jam.mapped).toEqual([4.0]);
    expect(jam.approximated).toBe(false);
    const big = mapBetSize(2.0, withAllin);
    expect(big.mapped).toEqual([1.0, 4.0]);
    expect(big.weights[0]! + big.weights[1]!).toBeCloseTo(1, 10);
    expect(big.weights[0]! / 2.0 + big.weights[1]! / 5.0).toBeCloseTo(1 / 3.0, 10);
  });

  it("非法输入抛错", () => {
    expect(() => mapBetSize(0, sizes)).toThrow();
    expect(() => mapBetSize(-1, sizes)).toThrow();
    expect(() => mapBetSize(0.5, [])).toThrow();
    expect(() => mapBetSize(0.5, [0.33, -1])).toThrow();
  });

  it("sizes 乱序也能用（内部排序）", () => {
    const m = mapBetSize(0.5, [1.5, 0.33, 0.75]);
    expect(m.mapped).toEqual([0.33, 0.75]);
  });

  describe("English locale", () => {
    afterEach(() => setLocale("zh"));

    it("notes contain no CJK across low, high, and split mappings", () => {
      setLocale("en");
      for (const x of [0.1, 0.5, 5]) {
        const m = mapBetSize(x, sizes);
        expect(m.approximated).toBe(true);
        expect(m.note).toContain("Approximated to");
        expect(m.note).not.toMatch(/[\u3400-\u9fff]/);
      }
    });
  });
});

describe("abstractSizesOf", () => {
  it("抽取去重升序的 potPct", () => {
    expect(
      abstractSizesOf([{ potPct: 0.75 }, {}, { potPct: 0.33 }, { potPct: 0.75 }]),
    ).toEqual([0.33, 0.75]);
  });
});
