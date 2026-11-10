import { describe, expect, it } from "vitest";
import {
  equityExact,
  equityVsRanges,
  parseRange,
  rangeVsRange,
  seededRng,
  type Card,
  type WeightedCombo,
} from "../src/index";

const hole = (a: string, b: string): [Card, Card] => [a as Card, b as Card];
const board = (...cs: string[]) => cs as Card[];

describe("equityExact 已知胜率", () => {
  it("AhAs vs KdKc 翻前 ≈ 0.813（精确值；已用独立实现 phe 逐 runout 复核一致）", () => {
    // 具体两手牌的精确值；同类别随机组合的公开均值约 0.82（pokerstove / cardplayer 计算器）
    const r = equityExact([hole("Ah", "As"), hole("Kd", "Kc")]);
    expect(r.exact).toBe(true);
    expect(r.samples).toBe(1712304); // C(48,5)
    expect(r.equity[0]!).toBeCloseTo(0.8126, 3);
    expect(r.equity[1]!).toBeCloseTo(0.1874, 3);
    expect(r.win[0]! + r.tie[0]!).toBeCloseTo(r.equity[0]!, 10);
  });

  it("AA vs KK 范围对打翻前 ≈ 0.8195（公开值 ≈81.9%，PLAN M0 验收值）", () => {
    const r = rangeVsRange(parseRange("AA"), parseRange("KK"), [], { rng: seededRng(1), iterations: 200000 });
    expect(r.equity[0]!).toBeGreaterThan(0.815);
    expect(r.equity[0]!).toBeLessThan(0.825);
    expect(r.equity[1]!).toBeCloseTo(1 - r.equity[0]!, 10);
  });

  it("AKs vs QQ 翻前 ≈ 0.428（公开值 ~42.8%，phe 逐 runout 复核 0.4283515）", () => {
    const r = equityExact([hole("Ah", "Ks"), hole("Qd", "Qc")]);
    expect(r.samples).toBe(1712304);
    expect(r.equity[0]!).toBeCloseTo(0.4284, 3);
    expect(r.equity[1]!).toBeCloseTo(0.5716, 3);
  });

  it("AKs vs QQ 翻牌圈 JsTs2c ≈ 0.315（已用独立实现 phe 逐 runout 复核一致）", () => {
    const r = equityExact([hole("Ah", "Ks"), hole("Qd", "Qc")], board("Js", "Ts", "2c"));
    expect(r.samples).toBe(990); // C(45,2)
    expect(r.equity[0]!).toBeCloseTo(0.3152, 3);
    expect(r.equity[1]!).toBeCloseTo(0.6848, 3);
  });

  it("河牌 nuts 同花顺必赢", () => {
    const r = equityExact([hole("As", "Ks"), hole("2c", "3d")], board("Qs", "Js", "Ts", "2h", "4h"));
    // 公共牌 Qs Js Ts 2h 4h：hero As Ks 成皇家同花顺，villain 只有 Q 高
    expect(r.samples).toBe(1);
    expect(r.equity).toEqual([1, 0]);
    expect(r.win).toEqual([1, 0]);
  });

  it("公共牌自己成顺子：双方平分", () => {
    const r = equityExact(
      [hole("7c", "2d"), hole("3h", "4s")],
      board("8h", "9d", "Tc", "Jc", "Qh"), // 8-9-T-J-Q 顺子
    );
    // 双方底牌都接不上更好的牌 → 都打公共牌 → 平分
    expect(r.equity).toEqual([0.5, 0.5]);
    expect(r.win).toEqual([0, 0]);
    expect(r.tie).toEqual([0.5, 0.5]);
  });

  it("三家底池：两对 > 一对，踢脚分胜负", () => {
    const r = equityExact(
      [hole("Ah", "Kd"), hole("Ac", "Qc"), hole("Ad", "Jd")],
      board("As", "Ks", "2c", "3d", "4h"),
    );
    // 公共牌 A K 2 3 4：p1 成两对 AA+KK；p2/p3 都是一对 A，踢脚 K>Q>J
    expect(r.equity).toEqual([1, 0, 0]);
    expect(r.win).toEqual([1, 0, 0]);
  });

  it("同花成花：有花色阻断的一家成花", () => {
    const r = equityExact(
      [hole("As", "Kd"), hole("2c", "3d")],
      board("Qs", "Js", "Ts", "9s", "4h"),
    );
    // 公共牌四张黑桃：hero As 成 A 高同花，villain 无黑桃只有 Q 高
    expect(r.equity).toEqual([1, 0]);
  });
});

describe("equityExact 非法输入", () => {
  it("重复牌 / 牌数错误抛错", () => {
    expect(() => equityExact([hole("Ah", "As"), hole("As", "Kd")])).toThrow();
    expect(() => equityExact([hole("Ah", "As")])).toThrow();
    expect(() => equityExact([hole("Ah", "As"), hole("Kd", "Kc")], board("Ah"))).toThrow();
    expect(() =>
      equityExact([hole("Ah", "As"), hole("Kd", "Kc")], board("2c", "3d", "4h", "5s", "6c", "7d")),
    ).toThrow();
    expect(() => equityExact([hole("Ah", "As"), hole("Kd", "Kc")], [], ["Xx" as Card])).toThrow();
  });
});

describe("equityVsRanges 蒙特卡洛 vs 精确", () => {
  it("默认参数蒙特卡洛误差 ≤0.5%（组合空间超阈值时走 MC）", () => {
    const hero = hole("Ah", "As");
    // 两个对手范围：有效组合 ~25 × ~70 × C(45,2)=990 ≈ 1.7M > 200000 → MC
    const vils = [parseRange("TT+,AKs,AKo"), parseRange("22+")];
    const flop = board("Ks", "Qd", "2c");
    const mc = equityVsRanges(hero, vils, flop, { rng: seededRng(42), iterations: 50000 });
    const exact = equityVsRanges(hero, vils, flop, { rng: seededRng(1), exactWhenUnder: 1e12 });
    expect(mc.exact).toBe(false);
    expect(exact.exact).toBe(true);
    expect(Math.abs(mc.equity[0]! - exact.equity[0]!)).toBeLessThan(0.005);
  });

  it("带权组合范围：MC 与精确枚举一致（条件归一化权重）", () => {
    const hero = hole("Ah", "As");
    const vil1 = parseRange("TT+,AKs,AKo");
    // vil2 手工加权组合，避开 hero AhAs 与公共牌 KsQd2c
    const vil2: WeightedCombo[] = [
      { cards: ["Kd", "Kc"], weight: 0.3 },
      { cards: ["Jh", "Jc"], weight: 1 },
      { cards: ["9h", "9d"], weight: 0.7 },
      { cards: ["7s", "7d"], weight: 0.5 },
    ];
    const flop = board("Ks", "Qd", "2c");
    // space ≈ 25×4×990 ≈ 99k：exactWhenUnder=1000 强制走 MC，1e12 强制精确
    const mc = equityVsRanges(hero, [vil1, vil2], flop, {
      rng: seededRng(9),
      iterations: 50000,
      exactWhenUnder: 1000,
    });
    const exact = equityVsRanges(hero, [vil1, vil2], flop, { rng: seededRng(1), exactWhenUnder: 1e12 });
    expect(mc.exact).toBe(false);
    expect(exact.exact).toBe(true);
    for (let i = 0; i < 3; i++) {
      expect(Math.abs(mc.equity[i]! - exact.equity[i]!)).toBeLessThan(0.005);
    }
  });

  it("小组合空间自动精确枚举", () => {
    const flop = board("2c", "3d", "4h");
    const r = equityVsRanges(hole("Ah", "As"), [parseRange("KK")], flop, { rng: seededRng(1) });
    // runouts = C(45,2) = 990；space = 6 × 990 = 5940 < 200000 → 精确
    expect(r.exact).toBe(true);
    expect(r.samples).toBe(5940);
    expect(r.equity[0]!).toBeGreaterThan(0.9); // AA 在干燥翻牌面对 KK 压倒性
  });

  it("大组合空间默认走 MC", () => {
    const r = equityVsRanges(hole("Ah", "As"), [parseRange("KK")], [], { rng: seededRng(1) });
    // space = 6 × C(48,5) ≈ 10.3M > 200000 → MC
    expect(r.exact).toBe(false);
    expect(r.samples).toBe(20000);
    expect(r.equity[0]!).toBeCloseTo(0.8195, 1);
  });

  it("与底牌/公共牌冲突的组合被跳过，全阻挡的对手每次弃牌", () => {
    const vil: WeightedCombo[] = [
      { cards: ["Ah", "Ad"], weight: 1 },
      { cards: ["As", "Ac"], weight: 1 },
    ];
    const r = equityVsRanges(hole("Ah", "As"), [vil], board("2c", "3d", "4h"), { rng: seededRng(1) });
    expect(r.equity[0]!).toBeCloseTo(1, 10);
    expect(r.equity[1]!).toBeCloseTo(0, 10);
  });

  it("单组合范围的 MC 结果收敛到精确值", () => {
    const vil: WeightedCombo[] = [{ cards: ["Ah", "As"], weight: 1 }];
    const mc = equityVsRanges(hole("Kd", "Kc"), [vil], [], { rng: seededRng(5) });
    const exact = equityExact([hole("Kd", "Kc"), hole("Ah", "As")]);
    expect(Math.abs(mc.equity[0]! - exact.equity[0]!)).toBeLessThan(0.005);
  });
});

describe("rangeVsRange", () => {
  it("AA vs KK 翻前 ≈ 0.82", () => {
    const r = rangeVsRange(parseRange("AA"), parseRange("KK"), [], { rng: seededRng(11), iterations: 100000 });
    expect(r.equity[0]!).toBeGreaterThan(0.80);
    expect(r.equity[0]!).toBeLessThan(0.84);
    expect(r.equity[1]!).toBeCloseTo(1 - r.equity[0]!, 10);
    expect(r.exact).toBe(false);
    expect(r.samples).toBe(100000);
  });

  it("翻牌圈范围对打", () => {
    const r = rangeVsRange(parseRange("AA"), parseRange("KK"), board("2c", "3d", "4h"), {
      rng: seededRng(3),
    });
    expect(r.equity[0]!).toBeGreaterThan(0.75); // AA 在干燥面仍大优
    expect(r.equity[0]!).toBeLessThan(0.95);
  });
});
