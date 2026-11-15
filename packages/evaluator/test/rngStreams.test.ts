// rngStreams 单测（T-41）：发牌流与 Bot 决策流分离、按 key 派生只读子流。
import { describe, expect, it } from "vitest";
import { cryptoRng, seededRng, type Rng } from "../src/rng";
import { deriveRng, splitRng } from "../src/rngStreams";

const draw = (rng: Rng, n: number): number[] => Array.from({ length: n }, () => rng.next());

/** 用一系列 key 派生并各自取 count 次，返回扁平序列（模拟「很多次 Bot 决策」）。 */
function drawDerived(decide: Rng, count: number, take: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(...draw(deriveRng(decide, "hand", 1, "seat", i % 6, "decision", i), take));
  return out;
}

describe("splitRng", () => {
  it("传入数字种子：两条流都由种子确定性派生（同种子同输出，不同种子不同）", () => {
    const a = splitRng(2026);
    const b = splitRng(2026);
    const c = splitRng(2027);
    expect(draw(a.deal, 20)).toEqual(draw(b.deal, 20));
    expect(drawDerived(a.decide, 10, 3)).toEqual(drawDerived(b.decide, 10, 3));
    expect(draw(c.deal, 20)).not.toEqual(draw(a.deal, 20));
  });

  it("传入 seededRng：同种子两次拆分完全一致", () => {
    const a = splitRng(seededRng(42));
    const b = splitRng(seededRng(42));
    expect(draw(a.deal, 64)).toEqual(draw(b.deal, 64));
    expect(drawDerived(a.decide, 20, 2)).toEqual(drawDerived(b.decide, 20, 2));
  });

  it("两条流互不影响：在决策流里取任意多次随机数，发牌流输出不变", () => {
    const baseline = splitRng(seededRng(7));
    const noisy = splitRng(seededRng(7));
    // 疯狂消耗决策流：直接取 + 大量派生子流各取 100 次
    draw(noisy.decide, 500);
    drawDerived(noisy.decide, 200, 100);
    expect(draw(noisy.deal, 64)).toEqual(draw(baseline.deal, 64));
  });

  it("两条流互不影响：在发牌流里取任意多次随机数，决策子流输出不变", () => {
    const baseline = splitRng(seededRng(8));
    const noisy = splitRng(seededRng(8));
    draw(noisy.deal, 500);
    expect(drawDerived(noisy.decide, 20, 4)).toEqual(drawDerived(baseline.decide, 20, 4));
  });
});

describe("deriveRng", () => {
  it("同 key 同子流；不同 key 得到不同序列", () => {
    const { decide } = splitRng(seededRng(11));
    const a1 = deriveRng(decide, "hand", 3, "seat", 1, "decision", 0);
    const a2 = deriveRng(decide, "hand", 3, "seat", 1, "decision", 0);
    const b = deriveRng(decide, "hand", 3, "seat", 1, "decision", 1);
    expect(draw(a1, 8)).toEqual(draw(a2, 8));
    expect(draw(b, 8)).not.toEqual(draw(a2, 8));
  });

  it("派生不消耗父流：先派生再取父流，与直接取父流一致", () => {
    const first = splitRng(seededRng(12));
    const second = splitRng(seededRng(12));
    drawDerived(first.decide, 300, 10); // 大量派生 + 消费
    expect(draw(first.decide, 16)).toEqual(draw(second.decide, 16));
  });

  it("子流被冻结、每次都是新对象：Bot 改不动也挂不上状态", () => {
    const { decide } = splitRng(seededRng(13));
    const a = deriveRng(decide, "hand", 1, "seat", 0, "decision", 0);
    const b = deriveRng(decide, "hand", 1, "seat", 0, "decision", 1);
    expect(Object.isFrozen(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(() => {
      (a as unknown as { next: () => number }).next = () => 0.5;
    }).toThrow();
    expect(() => {
      (a as unknown as Record<string, unknown>).extra = 1;
    }).toThrow();
  });

  it("普通 Rng（未经 splitRng）作为父流时也可确定性派生", () => {
    const a = deriveRng(seededRng(21), "hand", 2, "seat", 4, "decision", 7);
    const b = deriveRng(seededRng(21), "hand", 2, "seat", 4, "decision", 7);
    expect(draw(a, 8)).toEqual(draw(b, 8));
  });

  it("派生流可以继续派生：嵌套 key 同样确定", () => {
    const { decide } = splitRng(seededRng(22));
    const parent = deriveRng(decide, "hand", 9);
    const child1 = deriveRng(parent, "seat", 3, "decision", 0);
    const child2 = deriveRng(deriveRng(decide, "hand", 9), "seat", 3, "decision", 0);
    expect(draw(child1, 6)).toEqual(draw(child2, 6));
  });
});

describe("crypto 源", () => {
  it("传入 cryptoRng：发牌流仍是 CSPRNG（两次拆分输出不同）", () => {
    const a = splitRng(cryptoRng());
    const b = splitRng(cryptoRng());
    expect(draw(a.deal, 8)).not.toEqual(draw(b.deal, 8));
  });

  it("decisions: 'crypto' 时每次决策都是不可复现的新 CSPRNG 子流", () => {
    const streams = splitRng(cryptoRng(), { decisions: "crypto" });
    const a = deriveRng(streams.decide, "hand", 1, "seat", 0, "decision", 0);
    const b = deriveRng(streams.decide, "hand", 1, "seat", 0, "decision", 0);
    expect(Object.isFrozen(a)).toBe(true);
    expect(draw(a, 8)).not.toEqual(draw(b, 8));
  });

  it("默认 decisions: 'seeded'：crypto 源的决策子流可复现（种子来自源流熵）", () => {
    const streams = splitRng(cryptoRng());
    const a = deriveRng(streams.decide, "hand", 1, "seat", 0, "decision", 0);
    const b = deriveRng(streams.decide, "hand", 1, "seat", 0, "decision", 0);
    expect(draw(a, 8)).toEqual(draw(b, 8));
  });
});
