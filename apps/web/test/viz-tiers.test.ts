import { afterEach, describe, expect, it } from "vitest";
import { describeHand, type Card } from "@pp/evaluator";
import { setLocale } from "@pp/i18n";
import {
  POSTFLOP_TIERS,
  PREFLOP_TIERS,
  TIER_LABEL,
  postflopTierOf,
  preflopTierOf,
  tierBuckets,
  tierLabel,
  tierNoteFor,
  tierOf,
} from "../src/viz/tiers";
import { actionName, actionShort, freqText, naturalFreq } from "../src/viz/format";

describe("翻后档位（@pp/evaluator 牌型 → 6 档）", () => {
  it("同花、顺子、三条、两对、葫芦都归到超强牌/强牌", () => {
    const flush = postflopTierOf(["As", "Ks"], ["Qs", "Js", "9s", "2d", "3c"]);
    expect(flush).toBe("nuts");
    const straight = postflopTierOf(["9h", "8h"], ["Ts", "7d", "6c", "2d", "3c"]);
    expect(straight).toBe("nuts");
    const trips = postflopTierOf(["Ah", "Ad"], ["As", "Kd", "7c", "2d", "3c"]);
    expect(trips).toBe("strong");
    const twoPair = postflopTierOf(["Ah", "Kd"], ["As", "Kc", "7c", "2d", "3c"]);
    expect(twoPair).toBe("strong");
    const fullHouse = postflopTierOf(["Ah", "Ad"], ["As", "Kc", "Kd", "2d", "3c"]);
    expect(fullHouse).toBe("nuts");
  });

  it("一对必须拆成顶对和「中对及以下」", () => {
    // K 在 A K 7 的牌面上是第二对 → 中对及以下
    expect(postflopTierOf(["Kh", "Qd"], ["As", "Kc", "7c"])).toBe("pair");
    // 顶对：A 在 A 7 2 上
    expect(postflopTierOf(["Ah", "Qd"], ["As", "7c", "2c"])).toBe("topPair");
    // 超对（QQ 在 9 高牌面）也算顶对档
    expect(postflopTierOf(["Qh", "Qd"], ["9s", "7c", "2c"])).toBe("topPair");
    // 底对 → 中对及以下
    expect(postflopTierOf(["2h", "Qd"], ["9s", "7c", "2c"])).toBe("pair");
  });

  it("没成牌但有同花/顺子听牌 → 听牌；什么都没有 → 空气", () => {
    expect(postflopTierOf(["As", "Ks"], ["Qs", "7s", "2d"])).toBe("draw"); // 坚果同花听
    expect(postflopTierOf(["9h", "8h"], ["Ts", "7d", "2c"])).toBe("draw"); // 两头顺听
    expect(postflopTierOf(["Ah", "Qd"], ["9s", "7c", "2c"])).toBe("air");
  });

  it("河牌（5 张公共牌）不再有听牌", () => {
    expect(postflopTierOf(["As", "Ks"], ["Qs", "7s", "2d", "3c", "4h"])).toBe("air");
  });

  it("非法公共牌张数抛错", () => {
    expect(() => postflopTierOf(["As", "Ks"], [])).toThrow(/3-5 cards/);
  });
});

describe("翻前档位（按对随机手牌的权益）", () => {
  it("AA 是超强牌，72o 是弱牌", () => {
    expect(preflopTierOf(0.85)).toBe("premium");
    expect(preflopTierOf(0.3)).toBe("weak");
  });

  it("档位顺序和标签齐全（简明至少 5 档，一对拆两档）", () => {
    expect(POSTFLOP_TIERS).toHaveLength(6);
    expect(PREFLOP_TIERS).toHaveLength(5);
    for (const k of [...POSTFLOP_TIERS, ...PREFLOP_TIERS]) expect(TIER_LABEL[k]).toBeTruthy();
    expect(TIER_LABEL.topPair).toBe("顶对");
    expect(TIER_LABEL.pair).toBe("中对及以下");
  });
});

describe("tierBuckets", () => {
  const board: Card[] = ["As", "Kc", "7d"];

  it("按组合权重汇总，返回全部档位（没牌的那档 combos = 0）", () => {
    const entries = [
      { cards: ["Ac", "Ad"] as const, weight: 1, freqs: [0, 1] },
      { cards: ["2c", "3d"] as const, weight: 0.5, freqs: [1, 0] },
    ];
    const buckets = tierBuckets(entries, { board, actionCount: 2 });
    expect(buckets.map((b) => b.key)).toEqual(POSTFLOP_TIERS);
    const strong = buckets.find((b) => b.key === "strong")!;
    expect(strong.combos).toBeCloseTo(1, 10);
    expect(strong.mix).toEqual([0, 1]);
    const air = buckets.find((b) => b.key === "air")!;
    expect(air.combos).toBeCloseTo(0.5, 10);
    expect(air.mix).toEqual([1, 0]);
  });

  it("震荡牌面的听牌计入听牌档，且 mix 按权重归一", () => {
    // Ah Kh 在 Qh 7h 2d 上是坚果同花听牌（同样两张 h）。
    const flushDraw: [Card, Card] = ["Ah", "Kh"];
    const buckets = tierBuckets(
      [{ cards: flushDraw, weight: 1, freqs: [0.5, 0.5] }],
      { board: ["Qh", "7h", "2d"], actionCount: 2 },
    );
    const draw = buckets.find((b) => b.key === "draw")!;
    expect(draw.combos).toBeGreaterThan(0);
    expect(draw.mix![0]).toBeCloseTo(0.5, 10);
  });

  it("翻前用注入的权益表分档", () => {
    const buckets = tierBuckets(
      [
        { cards: ["As", "Ad"] as const, weight: 1, freqs: [] },
        { cards: ["7h", "2c"] as const, weight: 1, freqs: [] },
      ],
      { board: [], actionCount: 0, preflopEquity: (hc) => (hc === "AA" ? 0.85 : 0.3) },
    );
    expect(buckets.map((b) => b.key)).toEqual(PREFLOP_TIERS);
    expect(buckets.find((b) => b.key === "premium")!.combos).toBe(1);
    expect(buckets.find((b) => b.key === "weak")!.combos).toBe(1);
  });

  it("同一手牌用 evaluator 的 describeHand 的牌型（不是自己写的牌力）", () => {
    const cards: Card[] = ["As", "Ks", "Qs", "Js", "Ts"];
    expect(describeHand(cards).category).toBe("straight-flush");
    expect(postflopTierOf([cards[0]!, cards[1]!], cards.slice(2))).toBe("nuts");
  });

  it("tierOf 在没有权益表时退化为弱牌", () => {
    expect(tierOf(["As", "Ks"], [])).toBe("weak");
  });
});

describe("viz tiers & format in English locale (no CJK)", () => {
  const CJK = /[\u3400-\u9fff]/;

  afterEach(() => {
    setLocale("zh");
  });

  it("range tier labels, notes, and buckets contain no CJK", () => {
    setLocale("en");
    for (const k of [...POSTFLOP_TIERS, ...PREFLOP_TIERS]) {
      expect(TIER_LABEL[k]).not.toMatch(CJK);
      expect(tierLabel(k)).toBe(TIER_LABEL[k]);
    }
    expect(TIER_LABEL.topPair).toBe("Top pair");
    expect(TIER_LABEL.pair).toBe("Middle pair & below");

    const postBuckets = tierBuckets(
      [{ cards: ["As", "Kd"], weight: 1, freqs: [1] }],
      { board: ["Ac", "7d", "2h"], actionCount: 1 },
    );
    expect(tierNoteFor(postBuckets)).not.toMatch(CJK);
    for (const b of postBuckets) expect(b.label).not.toMatch(CJK);

    const preBuckets = tierBuckets(
      [{ cards: ["As", "Ad"], weight: 1, freqs: [] }],
      { board: [], actionCount: 0, preflopEquity: () => 0.85 },
    );
    expect(tierNoteFor(preBuckets)).not.toMatch(CJK);
    for (const b of preBuckets) expect(b.label).not.toMatch(CJK);
  });

  it("action names, short labels, and natural frequency contain no CJK", () => {
    setLocale("en");
    const samples = [
      { kind: "fold" as const },
      { kind: "check" as const },
      { kind: "call" as const },
      { kind: "bet" as const, to: 300, potPct: 0.75 },
      { kind: "bet" as const, potPct: 0.33 },
      { kind: "bet" as const },
      { kind: "raise" as const, to: 250 },
      { kind: "raise" as const, potPct: 0.5 },
      { kind: "raise" as const },
      { kind: "allin" as const },
    ];
    for (const a of samples) {
      expect(actionName(a, 100)).not.toMatch(CJK);
      expect(actionShort(a)).not.toMatch(CJK);
    }
    expect(actionName({ kind: "bet", potPct: 0.33 })).toBe("Bet 33% pot");
    expect(actionName({ kind: "raise", to: 250 }, 100)).toBe("Raise to 2.5bb");
    expect(naturalFreq(0.3)).not.toMatch(CJK);
    expect(freqText(0.3, "simple")).not.toMatch(CJK);
    expect(freqText(0.3, "pro")).not.toMatch(CJK);
  });
});
