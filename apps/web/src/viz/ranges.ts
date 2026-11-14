// 范围相关的纯逻辑（热力图 / 档位条 / 范围对比共用）：
// - 按 HandClass（169 类）聚合组合级策略，按组合权重加权（PLAN 6.5.3）；
// - 从 advice.ranges 得到 169 类的「在范围里的权重」；
// - 权益分布（PLAN 6.5.7：范围内每手牌对对手范围的权益，20 个 5% 桶，分片异步 + 缓存）。
// 牌力/权益一律来自 @pp/evaluator，随机性只走注入的 Rng。
import {
  HAND_CLASSES,
  combosOf,
  equityVsRanges,
  handClassOf,
  type Card,
  type HandClass,
  type Rng,
  type WeightedCombo,
} from "@pp/evaluator";
import type { RangeStrategy } from "@pp/advisor";
import type { StrategyActionView } from "@pp/coach";
import type { TierEntry } from "./tiers";

/** 13×13 网格的一格：某个起手牌类别在当前节点的聚合策略。 */
export interface ClassCell {
  /** 在范围内（加权组合数 > 0）。 */
  inRange: boolean;
  /** 加权组合数（被公共牌挡掉的组合不计）。 */
  combos: number;
  /** 与 RangeStrategy.actions 对齐的加权频率（和为 1；不在范围内为 0）。 */
  freqs: number[];
  /** 与 RangeStrategy.actions 对齐的加权平均 EV；没有 EV 时为 null。 */
  evs: number[] | null;
  /** 具体组合（点开格子看每个组合的频率和 EV）。 */
  combosDetail: {
    combo: string;
    weight: number;
    freqs: number[];
    evs: number[] | null;
  }[];
}

export interface ClassMap {
  actions: StrategyActionView[];
  cells: Record<HandClass, ClassCell>;
  /** 取某格（noUncheckedIndexedAccess 下 cells[hc] 可能是 undefined，这里统一兜底）。 */
  cell: (hc: HandClass) => ClassCell;
  /** 加权组合总数。 */
  totalCombos: number;
  /** 档位条数据源：每个具体组合 + 它的频率（有策略时）。 */
  handsForTiers: () => TierEntry[];
}

function emptyCell(n: number): ClassCell {
  return { inRange: false, combos: 0, freqs: new Array<number>(n).fill(0), evs: null, combosDetail: [] };
}

/** 范围 → 169 类的权重（同一类别内各组合权重求和）。 */
export function classWeightsOf(range: readonly WeightedCombo[]): Map<HandClass, number> {
  const out = new Map<HandClass, number>();
  for (const wc of range) {
    if (!(wc.weight > 0)) continue;
    const hc = handClassOf(wc.cards[0], wc.cards[1]);
    out.set(hc, (out.get(hc) ?? 0) + wc.weight);
  }
  return out;
}

/** 范围相对「满组合」的比例（组合数 / 该类别的理论组合数）。 */
export function classShareOf(range: readonly WeightedCombo[]): Map<HandClass, number> {
  const weights = classWeightsOf(range);
  const out = new Map<HandClass, number>();
  for (const hc of HAND_CLASSES) {
    const n = combosOf(hc).length;
    out.set(hc, Math.min(1, (weights.get(hc) ?? 0) / n));
  }
  return out;
}

/**
 * RangeStrategy（组合级）→ 13×13 类的聚合视图，**按 weight 加权**。
 * freqs 是该类别下所有组合频率的权重平均（weight 用节点上的到达权重）。
 */
export function classMapOf(
  strategy: RangeStrategy,
  board: readonly Card[] = [],
): ClassMap {
  const n = strategy.actions.length;
  const cells: Record<HandClass, ClassCell> = {};
  for (const hc of HAND_CLASSES) cells[hc] = emptyCell(n);
  const boardSet = new Set<Card>(board);
  let totalCombos = 0;
  for (const h of strategy.hands) {
    if (h.combo.length !== 4) continue;
    const c1 = h.combo.slice(0, 2) as Card;
    const c2 = h.combo.slice(2, 4) as Card;
    if (boardSet.has(c1) || boardSet.has(c2)) continue;
    if (!(h.weight > 0)) continue;
    const hc = handClassOf(c1, c2);
    const cell = cells[hc] ?? emptyCell(n);
    const w = h.weight;
    cell.inRange = true;
    cell.combos += w;
    totalCombos += w;
    for (let i = 0; i < n; i++) cell.freqs[i] = (cell.freqs[i] ?? 0) + w * (h.freqs[i] ?? 0);
    if (h.evs) {
      cell.evs ??= new Array<number>(n).fill(0);
      for (let i = 0; i < n; i++) cell.evs[i] = (cell.evs[i] ?? 0) + w * (h.evs[i] ?? 0);
    }
    cell.combosDetail.push({
      combo: h.combo,
      weight: w,
      freqs: [...h.freqs],
      evs: h.evs ? [...h.evs] : null,
    });
  }
  for (const hc of HAND_CLASSES) {
    const cell = cells[hc]!;
    if (cell.combos > 0) {
      cell.freqs = cell.freqs.map((v) => v / cell.combos);
      if (cell.evs) cell.evs = cell.evs.map((v) => v / cell.combos);
    }
    cell.combosDetail.sort((a, b) => b.weight - a.weight || a.combo.localeCompare(b.combo));
  }
  const handsForTiers = (): TierEntry[] =>
    strategy.hands
      .filter((h) => h.combo.length === 4 && h.weight > 0)
      .filter((h) => {
        const c1 = h.combo.slice(0, 2) as Card;
        const c2 = h.combo.slice(2, 4) as Card;
        return !boardSet.has(c1) && !boardSet.has(c2);
      })
      .map((h) => ({
        cards: [h.combo.slice(0, 2) as Card, h.combo.slice(2, 4) as Card] as const,
        weight: h.weight,
        freqs: h.freqs,
      }));
  return {
    actions: strategy.actions,
    cells,
    cell: (hc: HandClass) => cells[hc] ?? emptyCell(n),
    totalCombos,
    handsForTiers,
  };
}

/**
 * advice.ranges（组合级加权范围）→ 169 类的「到达比例」。
 * 没有逐组合策略时，热力图退化为单色显示「在范围里的强度」（按权重）。
 */
export function classCellsFromRange(
  range: readonly WeightedCombo[],
  board: readonly Card[],
): ClassMap {
  const boardSet = new Set<Card>(board);
  const shares = classShareOf(range.filter((w) => !boardSet.has(w.cards[0]) && !boardSet.has(w.cards[1])));
  const cells: Record<HandClass, ClassCell> = {};
  for (const hc of HAND_CLASSES) {
    const share = shares.get(hc) ?? 0;
    cells[hc] = {
      inRange: share > 1e-9,
      combos: share * combosOf(hc).length,
      freqs: [share, 1 - share],
      evs: null,
      combosDetail: [],
    };
  }
  return {
    actions: [{ kind: "call" }, { kind: "fold" }],
    cells,
    cell: (hc: HandClass) => cells[hc] ?? emptyCell(2),
    totalCombos: sum(range),
    handsForTiers: () =>
      range
        .filter((wc) => wc.weight > 0 && !boardSet.has(wc.cards[0]) && !boardSet.has(wc.cards[1]))
        .map((wc) => ({
          cards: wc.cards,
          weight: wc.weight,
          // 只有范围没有策略：按「在范围里 / 不在」两态给档位条，不冒充频率。
          freqs: [1, 0],
        })),
  };
}

function sum(range: readonly WeightedCombo[]): number {
  let s = 0;
  for (const wc of range) if (wc.weight > 0) s += wc.weight;
  return s;
}

/** 两个范围里「两者都在」的组合数（对比用）。 */
export function overlapCombos(a: readonly WeightedCombo[], b: readonly WeightedCombo[]): number {
  const key = (wc: WeightedCombo): string => `${wc.cards[0]}${wc.cards[1]}`;
  const setB = new Set(b.map(key));
  let n = 0;
  for (const wc of a) if (wc.weight > 0 && setB.has(key(wc))) n += wc.weight;
  return n;
}

// ───────────────────────── 权益分布（PLAN 6.5.7）─────────────────────────

export interface EquityBin {
  /** 桶的下界（0, 0.05, …, 0.95）。 */
  from: number;
  /** 桶内组合权重。 */
  weight: number;
}

export interface EquityDistribution {
  bins: EquityBin[];
  /** 按权重加权的平均权益。 */
  mean: number;
  /** 参与计算的组合数（权重和）。 */
  combos: number;
  /** 抽样总数（iters × 组合数）。 */
  samples: number;
  /** 数据来源说明。 */
  method: string;
}

export interface EquityProgress {
  done: number;
  total: number;
}

const BIN_COUNT = 20;

function binIndexOf(equity: number): number {
  return Math.min(BIN_COUNT - 1, Math.max(0, Math.floor(equity * BIN_COUNT)));
}

/**
 * 权益分布：范围内**每一手牌**对对手范围的权益（PLAN 6.5.7 口径），按组合权重
 * 放进 20 个 5% 宽的桶。分片异步（每片若干组合，片间让出事件循环）避免卡住页面，
 * 通过 onProgress 报告进度；结果由调用方缓存。
 */
export async function equityDistribution(
  heroRange: readonly WeightedCombo[],
  villainRange: readonly WeightedCombo[],
  board: readonly Card[],
  opts: {
    rng: Rng;
    /** 每个组合的蒙特卡洛迭代数（默认 400）。 */
    iterations?: number;
    /** 每片处理多少个组合后让出事件循环（默认 8）。 */
    chunk?: number;
    onProgress?: (p: EquityProgress) => void;
    signal?: { aborted: boolean };
  },
): Promise<EquityDistribution> {
  const iterations = opts.iterations ?? 400;
  const chunk = Math.max(1, opts.chunk ?? 8);
  const boardSet = new Set<Card>(board);
  const villains = villainRange.filter((wc) => wc.weight > 0);
  const heroes = heroRange.filter(
    (wc) => wc.weight > 0 && !boardSet.has(wc.cards[0]) && !boardSet.has(wc.cards[1]),
  );
  const weightSum = heroes.reduce((s, wc) => s + wc.weight, 0);
  const binWeights = new Array<number>(BIN_COUNT).fill(0);
  let weightedEquity = 0;
  let done = 0;
  opts.onProgress?.({ done: 0, total: heroes.length });

  if (heroes.length === 0 || villains.length === 0) {
    return {
      bins: Array.from({ length: BIN_COUNT }, (_, i) => ({ from: i / BIN_COUNT, weight: 0 })),
      mean: 0,
      combos: 0,
      samples: 0,
      method: "对手范围为空，无法计算权益分布。",
    };
  }

  for (let i = 0; i < heroes.length; i += chunk) {
    if (opts.signal?.aborted) throw new Error("equityDistribution: aborted");
    const slice = heroes.slice(i, i + chunk);
    for (const wc of slice) {
      // 固定种子，保证同一局面每次算出的分布一致（缓存/截图像素稳定）。
      const res = equityVsRanges(wc.cards, [villains], board, {
        rng: opts.rng,
        iterations,
        exactWhenUnder: 0,
      });
      const eq = res.equity[0] ?? 0;
      binWeights[binIndexOf(eq)] = (binWeights[binIndexOf(eq)] ?? 0) + wc.weight;
      weightedEquity += eq * wc.weight;
    }
    done += slice.length;
    opts.onProgress?.({ done, total: heroes.length });
    // 让出事件循环：让 React 先渲染进度，再做下一片。
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  const mean = weightSum > 0 ? weightedEquity / weightSum : 0;
  return {
    bins: binWeights.map((weight, i) => ({ from: i / BIN_COUNT, weight })),
    mean,
    combos: weightSum,
    samples: heroes.length * iterations,
    method: `对 ${heroes.length} 个组合各抽 ${iterations} 次发完剩余公共牌，用 @pp/evaluator 算对对手范围的胜率，按组合权重放进 20 个 5% 宽的桶。`,
  };
}

/** 权益分布的缓存键：局面 + 双方范围指纹 + 公共牌。 */
export function equityCacheKey(
  heroRange: readonly WeightedCombo[],
  villainRange: readonly WeightedCombo[],
  board: readonly Card[],
): string {
  const fp = (r: readonly WeightedCombo[]): string => {
    let h = 2166136261;
    for (const wc of r) {
      if (!(wc.weight > 0)) continue;
      const s = `${wc.cards[0]}${wc.cards[1]}:${wc.weight.toFixed(3)}`;
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
    }
    return (h >>> 0).toString(36);
  };
  return `${board.join("")}|${fp(heroRange)}|${fp(villainRange)}`;
}
