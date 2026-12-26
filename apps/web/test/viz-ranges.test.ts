import { afterEach, describe, expect, it } from "vitest";
import { seededRng, type Card, type WeightedCombo } from "@pp/evaluator";
import { setLocale } from "@pp/i18n";
import { classCellsFromRange, classMapOf, equityDistribution } from "../src/viz/ranges";
import type { RangeStrategy } from "@pp/advisor";

const rangeStrategy: RangeStrategy = {
  actions: [
    { kind: "check" },
    { kind: "bet", to: 300, potPct: 0.75 },
  ],
  hands: [
    { combo: "AhKh", weight: 1, freqs: [0.2, 0.8], evs: [10, 20] },
    { combo: "AsKs", weight: 0.5, freqs: [0.6, 0.4], evs: [8, 12] },
    { combo: "7d2c", weight: 1, freqs: [1, 0], evs: [0, 0] },
    // 与牌面冲突的组合必须被剔除
    { combo: "QdJd", weight: 1, freqs: [1, 0], evs: [0, 0] },
  ],
};

describe("classMapOf（按 weight 加权的 13×13 聚合）", () => {
  it("同一类别的几个组合按权重平均频率与 EV", () => {
    const cm = classMapOf(rangeStrategy, []);
    const aks = cm.cell("AKs");
    expect(aks.inRange).toBe(true);
    expect(aks.combos).toBeCloseTo(1.5, 10);
    // (0.2×1 + 0.6×0.5) / 1.5 = 0.333…；bet 同理
    expect(aks.freqs[0]).toBeCloseTo((0.2 * 1 + 0.6 * 0.5) / 1.5, 10);
    expect(aks.freqs[1]).toBeCloseTo((0.8 * 1 + 0.4 * 0.5) / 1.5, 10);
    expect(aks.evs![1]).toBeCloseTo((20 * 1 + 12 * 0.5) / 1.5, 10);
    expect(aks.combosDetail).toHaveLength(2);
    // 组合详情按权重降序
    expect(aks.combosDetail[0]!.combo).toBe("AhKh");
  });

  it("牌面挡掉的组合不进格子；不在范围的格子 inRange=false", () => {
    const cm = classMapOf(rangeStrategy, ["Qd", "Jd"]);
    expect(cm.cell("QJs").inRange).toBe(false);
    expect(cm.cell("72o").inRange).toBe(true);
    expect(cm.cell("AA").inRange).toBe(false);
    expect(cm.cell("AA").freqs).toEqual([0, 0]);
  });
});

describe("classCellsFromRange（只有范围、没有逐组合策略）", () => {
  it("按类别内权重占比着色，组合数 = 占比 × 该类理论组合数", () => {
    const range: WeightedCombo[] = [
      { cards: ["Ah", "Kh"], weight: 1 },
      { cards: ["As", "Ks"], weight: 0.5 },
    ];
    const cm = classCellsFromRange(range, []);
    const aks = cm.cell("AKs");
    // AKs 理论 4 个组合，权重 1.5 → 占比 0.375
    expect(aks.inRange).toBe(true);
    expect(aks.freqs[0]).toBeCloseTo(0.375, 10);
    expect(aks.combos).toBeCloseTo(1.5, 10);
    expect(cm.cell("AA").inRange).toBe(false);
  });
});

describe("equityDistribution（PLAN 6.5.7：每手牌对对手范围的权益，20 个 5% 桶）", () => {
  const board: Card[] = ["Ah", "Kd", "7c"];
  const hero: WeightedCombo[] = [
    { cards: ["As", "Ac"], weight: 1 },
    { cards: ["Qs", "Jd"], weight: 1 },
  ];
  const villain: WeightedCombo[] = [{ cards: ["Kh", "Qc"], weight: 1 }];

  it("返回 20 个桶、均值在 0..1、报告进度", async () => {
    const progress: number[] = [];
    const dist = await equityDistribution(hero, villain, board, {
      rng: seededRng(7),
      iterations: 200,
      chunk: 1,
      onProgress: (p) => progress.push(p.done),
    });
    expect(dist.bins).toHaveLength(20);
    expect(dist.bins.map((b) => b.from)).toEqual(
      Array.from({ length: 20 }, (_, i) => i / 20),
    );
    expect(dist.mean).toBeGreaterThan(0);
    expect(dist.mean).toBeLessThan(1);
    expect(dist.combos).toBe(2);
    expect(dist.samples).toBe(400);
    // 分片：每片一次进度回调（0 + 2 片）
    expect(progress).toEqual([0, 1, 2]);
  });

  it("AA 在 A 高牌面上权益明显高于 QJs，两个组合落在不同的桶", async () => {
    const dist = await equityDistribution(hero, villain, board, {
      rng: seededRng(7),
      iterations: 400,
    });
    // AA 对 KhQc 在 A K 7 上 ≈ 94%，QJs ≈ 42%：两个组合一定落在不同桶，
    // 且各占 1 个权重。
    const nonEmpty = dist.bins.filter((b) => b.weight > 0);
    expect(nonEmpty.length).toBeGreaterThanOrEqual(2);
    for (const b of nonEmpty) expect(b.weight).toBeCloseTo(1, 10);
    const weightedFrom = nonEmpty.reduce((s, b) => s + b.from * b.weight, 0) / 2;
    expect(weightedFrom).toBeGreaterThan(0.3);
  });

  it("对手范围为空时返回空分布而不抛错", async () => {
    const dist = await equityDistribution(hero, [], board, { rng: seededRng(1) });
    expect(dist.combos).toBe(0);
    expect(dist.mean).toBe(0);
    expect(dist.bins).toHaveLength(20);
  });

  it("中途取消抛错（分片之间检查）", async () => {
    const signal = { aborted: true };
    await expect(
      equityDistribution(hero, villain, board, { rng: seededRng(1), signal }),
    ).rejects.toThrow(/aborted/);
  });

  describe("English locale (no CJK)", () => {
    const CJK = /[\u3400-\u9fff]/;

    afterEach(() => {
      setLocale("zh");
    });

    it("equityDistribution method text contains no CJK", async () => {
      setLocale("en");
      const empty = await equityDistribution(hero, [], board, { rng: seededRng(1) });
      expect(empty.method).not.toMatch(CJK);
      const dist = await equityDistribution(hero, villain, board, {
        rng: seededRng(7),
        iterations: 50,
      });
      expect(dist.method).not.toMatch(CJK);
    });
  });
});
