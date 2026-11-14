// 范围档位对比（PLAN 6.5.3 主动下注叙事：范围优势 / 坚果优势）。
// 每个组合按当前牌面分档：nuts（顺子及以上）/ strong（三条、两对）/ medium（对子）/
// draw（听牌，仅翻牌转牌）/ air。按权重算各档占比，比较 hero 与对手。
import {
  describeHand,
  rankIndex,
  type Card,
  type WeightedCombo,
} from "@pp/evaluator";
import { CATEGORY_RANK } from "./outs";

export type Tier = "nuts" | "strong" | "medium" | "draw" | "air";
export const TIERS: readonly Tier[] = ["nuts", "strong", "medium", "draw", "air"];

/** 一手牌在当前牌面上的档位。 */
export function boardTier(hole: readonly [Card, Card], board: readonly Card[]): Tier {
  const cat = describeHand([...hole, ...board]).category;
  if (CATEGORY_RANK[cat] >= CATEGORY_RANK["straight"]) return "nuts";
  if (cat === "trips" || cat === "two-pair") return "strong";
  if (cat === "pair") return "medium";
  if (board.length < 5 && (hasFlushDraw(hole, board) || hasStraightDraw(hole, board))) {
    return "draw";
  }
  return "air";
}

export function hasFlushDraw(hole: readonly Card[], board: readonly Card[]): boolean {
  const count = [0, 0, 0, 0];
  const suitIdx = (c: Card) => "cdhs".indexOf(c[1]!);
  for (const c of [...hole, ...board]) count[suitIdx(c)]!++;
  return count.some((n) => n >= 4);
}

// 顺子听牌：存在某个点数 r，把 r 塞进点数集合后凑成 5 连。
// 点数集合用 bitmask（A 同时参与 A-5 轮子：另查 {A,2,3,4,5} 窗口）。
const STRAIGHT_WINDOWS: readonly number[] = (() => {
  const wins: number[] = [];
  for (let w = 0; w + 4 <= 12; w++) wins.push(((1 << 5) - 1) << w);
  wins.push((1 << 12) | 0b1111); // 轮子 A-2-3-4-5（A=bit12，2..5=bit0..3）
  return wins;
})();

export function hasStraightDraw(hole: readonly Card[], board: readonly Card[]): boolean {
  let mask = 0;
  for (const c of [...hole, ...board]) mask |= 1 << rankIndex(c);
  for (let r = 0; r <= 12; r++) {
    const withR = mask | (1 << r);
    for (const win of STRAIGHT_WINDOWS) {
      // r 必须在窗口里，且窗口其它 4 个点数都在集合中 → r 补上即成顺
      if ((win & (1 << r)) !== 0 && popcount(withR & win) >= 5) return true;
    }
  }
  return false;
}

function popcount(x: number): number {
  let n = 0;
  while (x) {
    x &= x - 1;
    n++;
  }
  return n;
}

export interface TierShares {
  shares: Record<Tier, number>;
  combos: number;
  totalWeight: number;
}

/** 一个范围在当前牌面上的档位分布（按权重）。 */
export function tierShares(range: readonly WeightedCombo[], board: readonly Card[]): TierShares {
  const acc: Record<Tier, number> = { nuts: 0, strong: 0, medium: 0, draw: 0, air: 0 };
  let total = 0;
  for (const c of range) {
    const t = boardTier(c.cards, board);
    acc[t] += c.weight;
    total += c.weight;
  }
  const shares = {} as Record<Tier, number>;
  for (const t of TIERS) shares[t] = total > 0 ? acc[t] / total : 0;
  return { shares, combos: range.length, totalWeight: total };
}

/** 范围对比五档结论：强牌占比差 ≥5pp 判优/劣势，≥1.5pp 判「略」，其余判「差不多」。 */
export type RangeVerdict =
  | "heroAdvantage"
  | "heroSlight"
  | "even"
  | "villainSlight"
  | "villainAdvantage";

export interface RangeCompare {
  hero: TierShares;
  villain: TierShares;
  /** 范围优势：hero 强牌档（nuts+strong）占比更高（差 ≥ 5pp）。 */
  rangeAdvantage: boolean;
  /** 坚果优势：hero 超强档占比更高（差 ≥ 5pp）。 */
  nutAdvantage: boolean;
  /** 五档结论（与 rangeAdvantage 同阈值，另加「略」档）。 */
  verdict: RangeVerdict;
  heroStrong: number;
  villainStrong: number;
  heroNuts: number;
  villainNuts: number;
}

const ADV_MARGIN = 0.05;
const SLIGHT_MARGIN = 0.015;

export function compareRanges(
  heroRange: readonly WeightedCombo[],
  villainRange: readonly WeightedCombo[],
  board: readonly Card[],
): RangeCompare {
  const hero = tierShares(heroRange, board);
  const villain = tierShares(villainRange, board);
  const heroStrong = hero.shares.nuts + hero.shares.strong;
  const villainStrong = villain.shares.nuts + villain.shares.strong;
  const diff = heroStrong - villainStrong;
  const verdict: RangeVerdict =
    diff >= ADV_MARGIN
      ? "heroAdvantage"
      : diff <= -ADV_MARGIN
        ? "villainAdvantage"
        : diff >= SLIGHT_MARGIN
          ? "heroSlight"
          : diff <= -SLIGHT_MARGIN
            ? "villainSlight"
            : "even";
  return {
    hero,
    villain,
    heroStrong,
    villainStrong,
    heroNuts: hero.shares.nuts,
    villainNuts: villain.shares.nuts,
    rangeAdvantage: diff >= ADV_MARGIN,
    nutAdvantage: hero.shares.nuts - villain.shares.nuts >= ADV_MARGIN,
    verdict,
  };
}
