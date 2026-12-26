import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import { compareHands, describeHand, evaluate, type Card } from "../src/index";

const c = (...cards: string[]) => cards as Card[];

describe("evaluate 牌型顺序", () => {
  // 每类一手，按强度从强到弱
  const hands: [string, Card[]][] = [
    ["straight-flush", c("As", "Ks", "Qs", "Js", "Ts")],
    ["quads", c("As", "Ah", "Ac", "Ad", "Ks")],
    ["full-house", c("As", "Ah", "Ac", "Kd", "Kc")],
    ["flush", c("As", "Ks", "9s", "7s", "4s")],
    ["straight", c("As", "Kd", "Qh", "Jc", "Ts")],
    ["trips", c("As", "Ah", "Ac", "Kd", "Qh")],
    ["two-pair", c("As", "Ah", "Kd", "Kc", "Qh")],
    ["pair", c("As", "Ah", "Kd", "Qc", "Jh")],
    ["high-card", c("As", "Kd", "Qh", "Jc", "9s")],
  ];
  it("九类牌型严格递减", () => {
    // compareHands 要求两手不共享牌，这里用 evaluate 直接比牌力值
    for (let i = 0; i < hands.length; i++) {
      for (let j = i + 1; j < hands.length; j++) {
        expect(evaluate(hands[i]![1]), `${hands[i]![0]} vs ${hands[j]![0]}`).toBeGreaterThan(
          evaluate(hands[j]![1]),
        );
      }
    }
  });

  it("A-5 轮子顺子 > K 高牌，且弱于 6 高顺子", () => {
    const wheel = c("2s", "3d", "4h", "5c", "As");
    const sixHigh = c("2d", "3c", "4d", "5h", "6s");
    const kingHigh = c("Kd", "9c", "7h", "4s", "2h");
    expect(compareHands(wheel, sixHigh)).toBeLessThan(0);
    expect(compareHands(sixHigh, wheel)).toBeGreaterThan(0);
    expect(compareHands(wheel, kingHigh)).toBeGreaterThan(0);
  });

  it("同花顺 A-5（轮子同花顺）是最弱同花顺", () => {
    const wheelSf = c("2s", "3s", "4s", "5s", "As");
    const fiveHighSf = c("2d", "3d", "4d", "5d", "6d");
    const kingHighSf = c("Ks", "Qs", "Js", "Ts", "9s");
    const quads = c("Kh", "Kc", "Kd", "Ks", "7d");
    expect(compareHands(fiveHighSf, wheelSf)).toBeGreaterThan(0);
    expect(compareHands(kingHighSf, wheelSf)).toBeGreaterThan(0);
    expect(compareHands(wheelSf, quads)).toBeGreaterThan(0);
  });

  it("同花 > 顺子", () => {
    const flush = c("Ah", "Kh", "9h", "7h", "4h");
    const straight = c("Ad", "Kc", "Qh", "Jd", "Ts");
    expect(compareHands(flush, straight)).toBeGreaterThan(0);
  });

  it("踢脚牌决定同点数牌型", () => {
    const aK = c("As", "Ah", "Kd", "8c", "2h");
    const aQ = c("Ac", "Ad", "Qh", "Jd", "3s");
    expect(compareHands(aK, aQ)).toBeGreaterThan(0);
  });

  it("两对被公共牌冲掉：7 张里选最佳 5 张，与公共牌本身平局", () => {
    // 底牌 72，公共牌 AA KK Q：公共牌自带两对 A 和 K，底牌打不出来 → 平局
    const hero = c("7c", "2d", "Ah", "Ad", "Kh", "Kd", "Qc");
    const boardOnly = c("Ah", "Ad", "Kh", "Kd", "Qc");
    const d = describeHand(hero);
    expect(d.category).toBe("two-pair");
    expect(d.best5.sort()).toEqual(boardOnly.slice().sort());
    expect(evaluate(hero)).toBe(evaluate(boardOnly));
  });

  it("7 张取最佳 5 张：皇家同花顺优先于暗刻", () => {
    // 底牌 AA，公共牌 KQJT 全黑桃 + 杂牌：同花顺碾压四条
    const sf = c("As", "Ah", "Ks", "Qs", "Js", "Ts", "2c");
    const quads = c("9c", "9d", "9h", "9s", "Td", "2d", "3h");
    expect(compareHands(sf, quads)).toBeGreaterThan(0);
    const d = describeHand(c("As", "Ah", "Ks", "Qs", "Js", "Ts", "2c"));
    expect(d.category).toBe("straight-flush");
    expect(d.best5.sort()).toEqual(c("As", "Ks", "Qs", "Js", "Ts").sort());
  });

  it("完全平局：不同花色的同点顺子", () => {
    const a = c("As", "Kd", "Qh", "Jc", "Ts");
    const b = c("Ah", "Kc", "Qd", "Js", "Th");
    expect(compareHands(a, b)).toBe(0);
    expect(evaluate(a)).toBe(evaluate(b));
  });

  it("evaluate 非法输入抛错", () => {
    expect(() => evaluate(c("As", "Ah"))).toThrow();
    expect(() => evaluate(c("As", "Ah", "Ac", "Ad", "As", "Ks", "Qs", "Js"))).toThrow();
    expect(() => evaluate(c("As", "Ah", "Ac", "Ad", "As"))).toThrow(); // 重复 As
    expect(() => evaluate(c("As", "Ah", "Ac", "Ad", "Xx" as Card))).toThrow();
    expect(() => evaluate(Object.freeze(c("As", "Ks", "Qs", "Js", "Ts")))).not.toThrow();
  });

  it("compareHands 牌数不等或跨手重复牌抛错", () => {
    expect(() => compareHands(c("As", "Ks", "Qs", "Js", "Ts"), c("As", "Ks", "Qs", "Js", "Ts", "9c", "8d"))).toThrow();
    expect(() => compareHands(c("As", "Ks", "Qs", "Js", "Ts"), c("As", "Kd", "Qh", "Jc", "9s"))).toThrow();
  });
});

describe("describeHand 中文描述", () => {
  const cases: [Card[], string, string][] = [
    [c("2c", "7d", "9h", "Js", "Kc", "3d", "5s"), "高牌，K 高", "high-card"],
    [c("Ah", "Ad", "Ks", "Qc", "Jh", "2s", "3d"), "一对，A", "pair"],
    [c("As", "Ah", "Kd", "Kc", "Qh", "2s", "3d"), "两对，A 和 K", "two-pair"],
    [c("Ah", "Ad", "Ac", "Ks", "Qs", "2c", "3d"), "三条，A", "trips"],
    [c("5s", "6d", "7h", "8c", "9s", "2c", "3d"), "顺子，5 到 9", "straight"],
    [c("2s", "3d", "4h", "5c", "As", "Kc", "Qd"), "顺子，A 到 5", "straight"],
    [c("Ah", "Ks", "Qs", "Js", "Ts", "9c", "8d"), "顺子，T 到 A", "straight"],
    [c("As", "Ks", "9s", "7s", "4s", "2c", "3d"), "同花，A 高", "flush"],
    [c("As", "Ah", "Ac", "Kd", "Kc", "2s", "3d"), "葫芦，A 满 K", "full-house"],
    [c("As", "Ah", "Ac", "Ad", "Ks", "2c", "3d"), "四条，A", "quads"],
    [c("Ks", "Qs", "Js", "Ts", "9s", "2c", "3d"), "同花顺，K 高", "straight-flush"],
    [c("2s", "3s", "4s", "5s", "As", "Kc", "Qd"), "同花顺，5 高", "straight-flush"],
    [c("As", "Ks", "Qs", "Js", "Ts", "2c", "3d"), "皇家同花顺", "straight-flush"],
  ];
  it.each(cases)("%s → %s", (cards, label, category) => {
    const d = describeHand(cards);
    expect(d.label).toBe(label);
    expect(d.category).toBe(category);
    expect(d.best5).toHaveLength(5);
    expect(d.value).toBe(evaluate(cards));
  });
});

describe("describeHand English", () => {
  afterEach(() => {
    setLocale("zh");
  });

  const cases: [Card[], string, string][] = [
    [c("2c", "7d", "9h", "Js", "Kc", "3d", "5s"), "King high", "high-card"],
    [c("Ah", "Ad", "Ks", "Qc", "Jh", "2s", "3d"), "Pair of Aces", "pair"],
    [c("As", "Ah", "Kd", "Kc", "Qh", "2s", "3d"), "Two pair, Aces and Kings", "two-pair"],
    [c("Kd", "Kc", "Js", "Jh", "9d", "2c", "3s"), "Two pair, Kings and Jacks", "two-pair"],
    [c("Ah", "Ad", "Ac", "Ks", "Qs", "2c", "3d"), "Three of a kind, Aces", "trips"],
    [c("3s", "4d", "5h", "6c", "7s", "Kc", "Qd"), "Straight, Three to Seven", "straight"],
    [c("5s", "6d", "7h", "8c", "9s", "2c", "3d"), "Straight, Five to Nine", "straight"],
    [c("2s", "3d", "4h", "5c", "As", "Kc", "Qd"), "Straight, Ace to Five", "straight"],
    [c("Ah", "Ks", "Qs", "Js", "Ts", "9c", "8d"), "Straight, Ten to Ace", "straight"],
    [c("As", "Ks", "9s", "7s", "4s", "2c", "3d"), "Flush, Ace high", "flush"],
    [c("As", "Ah", "Ac", "Kd", "Kc", "2s", "3d"), "Full house, Aces full of Kings", "full-house"],
    [c("As", "Ah", "Ac", "Ad", "Ks", "2c", "3d"), "Four of a kind, Aces", "quads"],
    [c("Ks", "Qs", "Js", "Ts", "9s", "2c", "3d"), "Straight flush, King high", "straight-flush"],
    [c("2s", "3s", "4s", "5s", "As", "Kc", "Qd"), "Straight flush, Five high", "straight-flush"],
    [c("As", "Ks", "Qs", "Js", "Ts", "2c", "3d"), "Royal flush", "straight-flush"],
  ];

  it.each(cases)("%s → %s", (cards, label, category) => {
    setLocale("en");
    const d = describeHand(cards);
    expect(d.label).toBe(label);
    expect(d.label).not.toMatch(/[\u3400-\u9fff]/);
    expect(d.category).toBe(category);
    expect(d.best5).toHaveLength(5);
    expect(d.value).toBe(evaluate(cards));
  });
});
