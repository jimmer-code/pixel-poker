// Advice.rangeStrategy 的填充（T-28）：行动方整段范围在当前节点的逐组合策略。
// - L1：翻前表 strategy 全部类别 × 具体组合，weight = reach，freqs 对齐 spot.actions，evs = null。
// - L2：解库节点 hands（代表翻牌花色口径），按花色置换映回实际组合；
//   近似翻牌用 suitPermutationLoose 的按位对齐（与 tracker 收窄同一口径）。
// - L3：实时求解快照节点 hands（已是实际花色）。
// - L4：不填（启发式没有逐组合策略）。
import { combosOf, type Card, type HandClass, type Suit, type WeightedCombo } from "@pp/evaluator";
import type { SpotStrategy } from "@pp/coach";
import {
  applySuitPermutation,
  suitPermutation,
  type NodeStrategy,
} from "@pp/solver";
import type { PreflopActionName, PreflopTable } from "@pp/strategy";
import { comboKey } from "./ranges";
import { suitPermutationLoose } from "./tracker";
import type { RangeStrategy } from "./types";

function parseCombo(name: string): [Card, Card] | null {
  const s = name.split(":")[0]!;
  if (s.length !== 4) return null;
  return [s.slice(0, 2) as Card, s.slice(2, 4) as Card];
}

/** L1：翻前表 → rangeStrategy（与 spotFromPreflop 同一调用点使用，表即 spot 的来源）。 */
export function rangeStrategyFromPreflop(
  table: PreflopTable,
  spot: SpotStrategy,
): RangeStrategy {
  const actions = spot.actions.map((s) => s.action);
  const freqKey = (kind: string): PreflopActionName | null =>
    kind === "fold" || kind === "call" || kind === "raise" || kind === "allin"
      ? (kind as PreflopActionName)
      : null;
  const hands: RangeStrategy["hands"] = [];
  for (const [hc, freqs] of Object.entries(table.strategy)) {
    const w = table.reach?.[hc as HandClass] ?? 1;
    if (w <= 0) continue;
    const fv = actions.map((a) => {
      const k = freqKey(a.kind);
      return k ? (freqs[k] ?? 0) : 0;
    });
    for (const [c1, c2] of combosOf(hc as HandClass)) {
      hands.push({ combo: `${c1}${c2}`, weight: w, freqs: fv, evs: null });
    }
  }
  return { actions, hands };
}

/**
 * L2/L3：决策节点 → rangeStrategy。
 * - repSuit=true（L2）：node.hands 的牌是代表翻牌花色，需 perm（rep→actual）映回；
 *   近似翻牌时调用方传 loose 置换。
 * - 权重 = 行动方（hero）追踪范围里该组合的权重；查不到时用 ":w" 后缀，再兜底 1。
 * - freqs/evs 取节点中非 chance/none 动作，与 spot.actions 同序。
 */
export function rangeStrategyFromNode(
  node: NodeStrategy,
  spot: SpotStrategy,
  opts: {
    repSuit: boolean;
    /** rep→actual 的花色置换（repSuit=true 时必传）。 */
    perm?: Record<Suit, Suit>;
    /** 行动方当前加权范围（实际花色口径）。 */
    actingRange: readonly WeightedCombo[];
    /** 节点 EV 的筹码单位换算；解库为 1bb=100，实战按盲注换回。 */
    valueScale?: number;
  },
): RangeStrategy {
  const actions = spot.actions.map((s) => s.action);
  const idxOf: number[] = [];
  (node.actions ?? []).forEach((a, i) => {
    if (a.kind !== "chance" && a.kind !== "none") idxOf.push(i);
  });
  const weightOf = new Map<string, number>();
  for (const wc of opts.actingRange) {
    weightOf.set(comboKey(wc.cards[0], wc.cards[1]), wc.weight);
  }
  const hands: RangeStrategy["hands"] = [];
  for (const h of node.hands ?? []) {
    const raw = h.hand.split(":")[0]!;
    const comboName =
      opts.repSuit && opts.perm ? applySuitPermutation(raw, opts.perm) : raw;
    const cards = parseCombo(comboName);
    if (!cards) continue;
    const suffix = h.hand.includes(":")
      ? Number.parseFloat(h.hand.split(":")[1]!)
      : NaN;
    const weight =
      weightOf.get(comboKey(cards[0], cards[1])) ??
      (Number.isFinite(suffix) ? suffix : 1);
    const freqs = idxOf.map((i) => h.freqs[i] ?? 0);
    const evs =
      h.evs && h.evs.length > 0
        ? idxOf.map((i) => (h.evs![i] ?? 0) * (opts.valueScale ?? 1))
        : null;
    hands.push({ combo: comboName, weight, freqs, evs });
  }
  return { actions, hands };
}

/**
 * L2 解库节点用的 rep→actual 花色置换：同构走精确 suitPermutation，
 * 近似翻牌退回 suitPermutationLoose（与 tracker.remapHands 口径一致）。
 */
export function repToActualPerm(
  repFlop: readonly Card[],
  actualFlop: readonly Card[],
): Record<Suit, Suit> {
  try {
    return suitPermutation(repFlop, actualFlop);
  } catch {
    return suitPermutationLoose(repFlop, actualFlop);
  }
}
