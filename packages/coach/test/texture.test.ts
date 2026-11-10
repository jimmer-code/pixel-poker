// 牌面纹理分类：A 高干燥、连张湿润、对子面、单色面、三条面。
import { describe, expect, it } from "vitest";
import type { Card } from "@pp/evaluator";
import { classifyTexture } from "../src/index";

const B = (...cs: string[]): Card[] => cs as Card[];

describe("classifyTexture", () => {
  it("A 高干燥：A72 彩虹面（点数分散无顺子面）", () => {
    const t = classifyTexture(B("Ah", "7d", "2c"));
    expect(t.label).toBe("ace-high-dry");
    expect(t.dry).toBe(true);
    expect(t.aceHigh).toBe(true);
    expect(t.suitPattern).toBe("rainbow");
    expect(t.straightPossible).toBe(false);
    expect(t.tags).toContain("ace-high");
  });

  it("K/Q 高干燥、中低干燥", () => {
    expect(classifyTexture(B("Kd", "7h", "2c")).label).toBe("high-dry");
    expect(classifyTexture(B("Qd", "8h", "2c")).label).toBe("high-dry");
    expect(classifyTexture(B("Jd", "7h", "2c")).label).toBe("mid-dry");
    expect(classifyTexture(B("7d", "4h", "2c")).label).toBe("low-dry");
  });

  it("连张湿润：JT9 彩虹也算湿润（5 连窗口 ≥3 点数）", () => {
    const t = classifyTexture(B("Jd", "Ts", "9c"));
    expect(t.label).toBe("connected-wet");
    expect(t.straightPossible).toBe(true);
    expect(t.dry).toBe(false);
    const t2 = classifyTexture(B("Ts", "8d", "3h")); // T83 不连通 → 干燥
    expect(t2.straightPossible).toBe(false);
    expect(t2.dry).toBe(true);
  });

  it("A-2-3 轮子窗口也算连通", () => {
    const t = classifyTexture(B("Ad", "3h", "2c"));
    expect(t.straightPossible).toBe(true); // A 作 -1：-1,0,1 三连
    expect(t.dry).toBe(false);
  });

  it("同花听牌面（two-tone 但不连通）→ flushy-wet", () => {
    const t = classifyTexture(B("Kd", "7h", "2h"));
    expect(t.label).toBe("flushy-wet");
    expect(t.suitPattern).toBe("two-tone");
    expect(t.flushDrawPossible).toBe(true);
    expect(t.flushPossible).toBe(false);
  });

  it("单色面：三张及以上同花", () => {
    const t = classifyTexture(B("Kh", "7h", "2h"));
    expect(t.label).toBe("monotone");
    expect(t.suitPattern).toBe("monotone");
    expect(t.flushPossible).toBe(true);
    const t4 = classifyTexture(B("Kh", "7h", "2h", "5d"));
    expect(t4.suitPattern).toBe("monotone");
  });

  it("对子面：干湿按同花/连张区分", () => {
    const dry = classifyTexture(B("Kd", "Kh", "2c"));
    expect(dry.label).toBe("paired-dry");
    expect(dry.paired).toBe(true);
    const wet = classifyTexture(B("Kh", "Kd", "2h"));
    expect(wet.label).toBe("paired-wet");
  });

  it("三条面单独成类", () => {
    const t = classifyTexture(B("Kd", "Kh", "Ks"));
    expect(t.label).toBe("trips");
    expect(t.trips).toBe(true);
    expect(t.paired).toBe(true);
  });

  it("转牌河牌（4/5 张）也能分类", () => {
    const t = classifyTexture(B("Ah", "7d", "2c", "9s"));
    expect(t.n).toBe(4);
    expect(t.label).toBe("ace-high-dry");
  });

  it("非法输入抛错", () => {
    expect(() => classifyTexture(B("Ah", "Kd"))).toThrow();
    expect(() => classifyTexture(B("Ah", "Kd", "Qc", "Js", "Ts", "9h"))).toThrow();
  });
});
