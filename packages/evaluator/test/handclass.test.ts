import { describe, expect, it } from "vitest";
import { combosOf, handClassOf, HAND_CLASSES, type Card } from "../src/index";

describe("HAND_CLASSES 169 网格", () => {
  it("长度为 169", () => {
    expect(HAND_CLASSES).toHaveLength(169);
    expect(new Set(HAND_CLASSES).size).toBe(169);
  });

  it("第 0 行是 AA + 全部 A 高同花", () => {
    expect(HAND_CLASSES.slice(0, 13)).toEqual([
      "AA", "AKs", "AQs", "AJs", "ATs", "A9s", "A8s", "A7s", "A6s", "A5s", "A4s", "A3s", "A2s",
    ]);
  });

  it("AKo 在第 1 行第 0 列，对角线是对子，末尾是 22", () => {
    expect(HAND_CLASSES[13]).toBe("AKo");
    expect(HAND_CLASSES[14]).toBe("KK");
    expect(HAND_CLASSES[13 + 12]).toBe("K2s");
    expect(HAND_CLASSES[26]).toBe("AQo"); // 第 2 行第 0 列
    expect(HAND_CLASSES[168]).toBe("22");
    // 对角线
    for (let i = 0; i < 13; i++) {
      const rank = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"][i]!;
      expect(HAND_CLASSES[i * 13 + i]).toBe(`${rank}${rank}`);
    }
  });
});

describe("handClassOf", () => {
  it("对子 / 同花 / 不同花", () => {
    expect(handClassOf("As" as Card, "Ah" as Card)).toBe("AA");
    expect(handClassOf("As" as Card, "Ks" as Card)).toBe("AKs");
    expect(handClassOf("As" as Card, "Kd" as Card)).toBe("AKo");
    expect(handClassOf("Kd" as Card, "Ac" as Card)).toBe("AKo"); // 顺序无关
    expect(handClassOf("7h" as Card, "2h" as Card)).toBe("72s");
    expect(handClassOf("7h" as Card, "2c" as Card)).toBe("72o");
  });
  it("非法输入抛错", () => {
    expect(() => handClassOf("As" as Card, "As" as Card)).toThrow();
    expect(() => handClassOf("Xx" as Card, "As" as Card)).toThrow();
  });
});

describe("combosOf", () => {
  it("对子 6、同花 4、不同花 12", () => {
    expect(combosOf("AA")).toHaveLength(6);
    expect(combosOf("AKs")).toHaveLength(4);
    expect(combosOf("AKo")).toHaveLength(12);
    const total = HAND_CLASSES.reduce((n, hc) => n + combosOf(hc).length, 0);
    expect(total).toBe(1326); // C(52,2)
  });
  it("组合内容正确", () => {
    expect(combosOf("AKs")).toEqual([["Ac", "Kc"], ["Ad", "Kd"], ["Ah", "Kh"], ["As", "Ks"]]);
    expect(combosOf("22")).toEqual([
      ["2c", "2d"], ["2c", "2h"], ["2c", "2s"], ["2d", "2h"], ["2d", "2s"], ["2h", "2s"],
    ]);
    const akos = combosOf("AKo");
    expect(akos).toHaveLength(12);
    expect(akos.every(([a, b]) => a[0] === "A" && b[0] === "K" && a[1] !== b[1])).toBe(true);
  });
  it("非法类别抛错", () => {
    expect(() => combosOf("AK" as never)).toThrow();
    expect(() => combosOf("AKd" as never)).toThrow();
    expect(() => combosOf("KA" as never)).toThrow(); // 网格里没有 KA，只有 AKo
    expect(() => combosOf("KAs" as never)).toThrow();
  });
});
