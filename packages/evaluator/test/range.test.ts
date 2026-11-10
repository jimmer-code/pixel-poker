import { describe, expect, it } from "vitest";
import { parseRange, removeBlocked, type Card, type WeightedCombo } from "../src/index";

const cards = (r: WeightedCombo[]) => r.map((w) => w.cards.join(""));

describe("parseRange 基本类别", () => {
  it("对子 / 同花 / 不同花 / 不带后缀", () => {
    expect(parseRange("AA")).toHaveLength(6);
    expect(parseRange("AKs")).toHaveLength(4);
    expect(parseRange("AKo")).toHaveLength(12);
    expect(parseRange("AK")).toHaveLength(16); // = AKs + AKo
  });

  it("具体组合", () => {
    const r = parseRange("AhKh");
    expect(r).toEqual([{ cards: ["Ah", "Kh"], weight: 1 }]);
    // 顺序无关
    expect(parseRange("KhAh")).toEqual([{ cards: ["Ah", "Kh"], weight: 1 }]);
  });

  it("权重", () => {
    const r = parseRange("AKs:0.5");
    expect(r).toHaveLength(4);
    expect(r.every((w) => w.weight === 0.5)).toBe(true);
    const r2 = parseRange("AhKh:0.25");
    expect(r2[0]!.weight).toBe(0.25);
  });

  it("逗号和空格分隔", () => {
    expect(parseRange("AA, AKs")).toHaveLength(10);
    expect(parseRange("AA AKs")).toHaveLength(10);
    expect(parseRange("AA,\nAKs\tAKo")).toHaveLength(22);
  });
});

describe("parseRange + 和区间", () => {
  it("TT+ = TT 至 AA 的全部对子", () => {
    const r = parseRange("TT+");
    expect(r).toHaveLength(30); // 5 个对子 × 6
    expect(cards(r)).toContain("ThTs");
    expect(cards(r)).toContain("AhAs");
    expect(cards(r)).not.toContain("9c9d");
  });

  it("A2s+ = 全部 A 高同花", () => {
    const r = parseRange("A2s+");
    expect(r).toHaveLength(48); // 12 类 × 4
    expect(cards(r)).toContain("Ac2c");
    expect(cards(r)).toContain("AsKs");
    expect(cards(r)).not.toContain("KcQc");
  });

  it("KTo+ = KTo KJo KQo", () => {
    const r = parseRange("KTo+");
    expect(r).toHaveLength(36); // 3 类 × 12
    const cls = new Set(r.map((w) => w.cards.map((x) => x[0]).join("")));
    expect(cls).toEqual(new Set(["KT", "KJ", "KQ"]));
    expect(r.every((w) => w.cards[0]![1] !== w.cards[1]![1])).toBe(true); // 全部不同花
  });

  it("22-55 = 22 33 44 55", () => {
    const r = parseRange("22-55");
    expect(r).toHaveLength(24);
    expect(cards(r)).toContain("2c2d");
    expect(cards(r)).toContain("5h5s");
    expect(cards(r)).not.toContain("6c6d");
  });

  it("A5s-A2s = A2s A3s A4s A5s", () => {
    const r = parseRange("A5s-A2s");
    expect(r).toHaveLength(16);
    const firsts = new Set(r.map((w) => w.cards[1]![0])); // 第二张的点数
    expect(firsts).toEqual(new Set(["2", "3", "4", "5"]));
    expect(r.every((w) => w.cards[0]![1] === w.cards[1]![1])).toBe(true); // 同花：两张同花色
  });
});

describe("parseRange 去重与非法输入", () => {
  it("同一组合重复出现取最后一次权重", () => {
    const r = parseRange("AA:0.3 AhAs");
    const ahas = r.find((w) => w.cards.join("") === "AhAs");
    expect(ahas!.weight).toBe(1);
    const others = r.filter((w) => w.cards.join("") !== "AhAs");
    expect(others).toHaveLength(5);
    expect(others.every((w) => w.weight === 0.3)).toBe(true);
    // 反向顺序也一样
    const r2 = parseRange("AhAs AA:0.3");
    expect(r2.find((w) => w.cards.join("") === "AhAs")!.weight).toBe(0.3);
  });

  it("空串返回空范围", () => {
    expect(parseRange("")).toEqual([]);
    expect(parseRange("   ")).toEqual([]);
  });

  it("非法输入抛错", () => {
    const bad = [
      "XX", "AKss", "KAs", "KA", "A", "AKs-", "-", "AKs+QQ", "AA++",
      "AhAh", "AsAs:0.5", "AKs:0", "AKs:1.5", "AKs:-0.2", "AKs:abc",
      "AKs:0.5x", "A5s-A2o", "22-AK", "AsKdQh", "55-22x",
    ];
    for (const s of bad) {
      expect(() => parseRange(s), `parseRange("${s}")`).toThrow();
    }
  });
});

describe("removeBlocked", () => {
  it("去掉与 dead 冲突的组合", () => {
    const r = parseRange("AA");
    const out = removeBlocked(r, ["As" as Card, "Ad" as Card]);
    const keys = out.map((w) => w.cards.join(""));
    // AA 的 6 个组合里含 As 或 Ad 的有 5 个，只剩 AcAh
    expect(keys).toEqual(["AcAh"]);
    expect(out[0]!.weight).toBe(1);
    // dead 为空时原样返回（内容相同）
    expect(removeBlocked(r, [])).toHaveLength(6);
  });
});
