// 教学公式库（PLAN 附录 A）单测：覆盖附录表里的每个例子和公式恒等式。
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import * as fc from "fast-check";
import {
  alpha,
  evCall,
  impliedNeeded,
  mdf,
  outsEquityOne,
  outsEquityTwo,
  polarizedBluffShare,
  polarizedValueShare,
  potOdds,
  ruleOf24,
  spr,
} from "../src/index";

describe("附录 A 例子", () => {
  // PLAN 附录 A 统一用 p=100、b=50。
  it("底池赔率 50/(100+2×50) = 25%", () => {
    expect(potOdds(100, 50)).toBeCloseTo(0.25, 10);
  });
  it("MDF 100/150 ≈ 66.7%", () => {
    expect(mdf(100, 50)).toBeCloseTo(2 / 3, 3);
  });
  it("alpha 50/150 ≈ 33.3%", () => {
    expect(alpha(100, 50)).toBeCloseTo(1 / 3, 3);
  });
  it("河牌极化诈唬占比 = 25%", () => {
    expect(polarizedBluffShare(100, 50)).toBeCloseTo(0.25, 10);
  });
  it("2/4 法则：9 outs → 36% / 18%", () => {
    expect(ruleOf24(9, 4)).toBeCloseTo(0.36, 10);
    expect(ruleOf24(9, 2)).toBeCloseTo(0.18, 10);
  });
  it("隐含赔率：胜率 18%、跟注 50 → 还需 50/0.18 − 200 ≈ 78", () => {
    // pot 参数是含对手下注、不含自己跟注的当前底池：100 + 50 = 150
    expect(impliedNeeded(50, 0.18, 150)).toBeCloseTo(77.78, 1);
  });
  it("SPR = 有效筹码 / 翻牌圈底池", () => {
    expect(spr(300, 60)).toBeCloseTo(5, 10);
    expect(spr(1000, 100)).toBeCloseTo(10, 10);
  });
});

describe("outs 精确胜率", () => {
  it("一张牌：outs / 剩余牌数", () => {
    expect(outsEquityOne(15, 46)).toBeCloseTo(15 / 46, 10);
    expect(outsEquityOne(9, 46)).toBeCloseTo(9 / 46, 10);
    expect(outsEquityOne(0, 46)).toBe(0);
    expect(outsEquityOne(46, 46)).toBe(1);
  });
  it("两张牌：1 − C(剩余−outs,2)/C(剩余,2)", () => {
    // 翻牌圈 47 张未知牌
    expect(outsEquityTwo(8, 47)).toBeCloseTo(0.31452, 4);
    expect(outsEquityTwo(9, 47)).toBeCloseTo(0.34968, 4);
    expect(outsEquityTwo(15, 47)).toBeCloseTo(0.54116, 4);
    expect(outsEquityTwo(0, 47)).toBe(0);
    expect(outsEquityTwo(47, 47)).toBe(1);
  });
  it("两张牌的机会恒不小于一张牌", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 47 }), fc.integer({ min: 2, max: 47 }), (o, u) => {
        fc.pre(o <= u);
        expect(outsEquityTwo(o, u)).toBeGreaterThanOrEqual(outsEquityOne(o, u) - 1e-12);
      }),
    );
  });
  it("2/4 法则在 ±5% 内逼近精确值（1–15 outs）", () => {
    for (let o = 1; o <= 15; o++) {
      expect(Math.abs(ruleOf24(o, 2) - outsEquityOne(o, 46))).toBeLessThan(0.05);
      expect(Math.abs(ruleOf24(o, 4) - outsEquityTwo(o, 47))).toBeLessThan(0.06);
    }
  });
});

describe("恒等式与取值范围", () => {
  const pos = () => fc.double({ min: 0.0001, max: 1e6, noNaN: true });
  it("MDF + alpha = 1", () => {
    fc.assert(
      fc.property(pos(), pos(), (p, b) => {
        expect(mdf(p, b) + alpha(p, b)).toBeCloseTo(1, 10);
      }),
    );
  });
  it("极化诈唬占比 = 底池赔率；价值占比 + 诈唬占比 = 1", () => {
    fc.assert(
      fc.property(pos(), pos(), (p, b) => {
        expect(polarizedBluffShare(p, b)).toBeCloseTo(potOdds(p, b), 12);
        expect(polarizedValueShare(p, b) + polarizedBluffShare(p, b)).toBeCloseTo(1, 10);
      }),
    );
  });
  it("赔率、MDF、alpha、诈唬占比都在 (0,1)", () => {
    fc.assert(
      fc.property(pos(), pos(), (p, b) => {
        for (const v of [potOdds(p, b), mdf(p, b), alpha(p, b), polarizedBluffShare(p, b)]) {
          expect(v).toBeGreaterThan(0);
          expect(v).toBeLessThan(1);
        }
      }),
    );
  });
});

describe("evCall", () => {
  it("equity=0 时等于 −call，equity=1 时等于 +pot，equity 等于底池赔率时为 0", () => {
    expect(evCall(0, 350, 150)).toBeCloseTo(-150, 10);
    expect(evCall(1, 350, 150)).toBeCloseTo(350, 10);
    // pot 含对手下注：p + b = 350 → b = 150，底池赔率 150/(200+300)=0.3
    expect(evCall(0.3, 350, 150)).toBeCloseTo(0, 10);
  });
});

describe("非法输入抛错", () => {
  it("负数、零、非整数 outs、超出范围", () => {
    expect(() => potOdds(-1, 50)).toThrow();
    expect(() => potOdds(100, 0)).toThrow();
    expect(() => mdf(0, 50)).toThrow();
    expect(() => impliedNeeded(50, 0, 150)).toThrow();
    expect(() => impliedNeeded(50, 1.5, 150)).toThrow();
    expect(() => ruleOf24(9, 3 as 2)).toThrow();
    expect(() => outsEquityOne(47, 46)).toThrow();
    expect(() => outsEquityOne(1.5, 46)).toThrow();
    expect(() => outsEquityTwo(9, 1)).toThrow();
    expect(() => spr(-1, 60)).toThrow();
    expect(() => spr(300, 0)).toThrow();
    expect(() => evCall(1.1, 100, 50)).toThrow();
  });
});

describe("English locale", () => {
  afterEach(() => setLocale("zh"));

  it("formulas outputs and error messages contain no CJK", () => {
    setLocale("en");
    expect(potOdds(100, 50)).toBeCloseTo(0.25, 10);
    expect(mdf(100, 50)).toBeCloseTo(2 / 3, 3);
    expect(alpha(100, 50)).toBeCloseTo(1 / 3, 3);
    try {
      potOdds(-1, 50);
      expect.fail("expected throw");
    } catch (e) {
      expect(String(e)).not.toMatch(/[\u3400-\u9fff]/);
    }
  });
});
