// SpotStrategy 适配器：从不同策略来源构造统一的策略视图。
// - spotFromPreflop：L1 翻前表（只有频率，EV 记 null）
// - spotFromNode：L2/L3（@pp/solver 的 NodeStrategy 决策节点取指定组合）
// - spotFromActions：手工/启发式（L4）构造
import type { Card } from "@pp/evaluator";
import { handClassOf, type HandClass } from "@pp/evaluator";
import type { NodeStrategy } from "@pp/solver";
import { getPreflopTable, isPreflopCellSuspect, type PreflopSpot } from "@pp/strategy";
import { tr } from "@pp/i18n";
import type { ActionStat, SpotStrategy, StrategyActionView, StrategySource } from "./types";

/** 构造 SpotStrategy 必需的局面上下文。 */
export interface SpotContext {
  /** 决策点底池（整数筹码）。 */
  pot: number;
  bigBlind: number;
}

/** 手工构造 SpotStrategy（各适配器的公共出口）。 */
export function spotFromActions(
  source: StrategySource,
  actions: ActionStat[],
  ctx: SpotContext,
  opts: { approximations?: string[]; fallback?: boolean } = {},
): SpotStrategy {
  const approximations = opts.approximations ?? [];
  return {
    source,
    approximate: approximations.length > 0 || opts.fallback === true,
    approximations: approximations.slice(),
    ...(opts.fallback ? { fallback: true } : {}),
    actions: actions.slice(),
    pot: ctx.pot,
    bigBlind: ctx.bigBlind,
  };
}

/**
 * L1：翻前范围表 → SpotStrategy。表里没有 EV，全部记 null（评级走频率规则）。
 * 没查到的表返回 null；类别未出现的动作 freq = 0（表里未列的类别按 100% fold）。
 * `hand` 接受起手牌类别（"AKs"）或两张底牌。
 */
export function spotFromPreflop(
  spot: PreflopSpot,
  hand: HandClass | readonly [Card, Card],
  ctx: SpotContext,
): SpotStrategy | null {
  const table = getPreflopTable(spot);
  if (!table) return null;
  const hc: HandClass = typeof hand === "string" ? hand : handClassOf(hand[0], hand[1]);
  const freqs = table.strategy[hc] ?? { fold: 1 };
  const actions: ActionStat[] = [];
  const push = (kind: StrategyActionView["kind"], freq: number, extra: Partial<StrategyActionView> = {}) => {
    if (freq <= 0) return;
    actions.push({ action: { kind, ...extra }, freq, ev: null });
  };
  push("fold", freqs.fold ?? 0);
  push("call", freqs.call ?? 0);
  push(
    "raise",
    freqs.raise ?? 0,
    table.raiseSizeBb !== undefined ? { to: Math.round(table.raiseSizeBb * ctx.bigBlind) } : {},
  );
  push("allin", freqs.allin ?? 0);
  const disputed = isPreflopCellSuspect(spot, hc);
  const sp = spotFromActions("L1", actions, ctx, {
    approximations: disputed ? [tr("Table data disputed", "翻前表数据有争议")] : [],
  });
  return disputed ? { ...sp, disputed: true } : sp;
}

/**
 * 两张底牌 → 求解器 hand 字符串候选（两种牌序；"AhKs"）。
 * 解库/实时求解返回的 hands 里组合顺序不保证，匹配时两个顺序都试。
 */
export function solverHandCandidates(cards: readonly [Card, Card]): string[] {
  return [`${cards[0]}${cards[1]}`, `${cards[1]}${cards[0]}`];
}

function findHandIndex(node: NodeStrategy, hand: string | readonly [Card, Card]): number {
  const hands = node.hands ?? [];
  const candidates = typeof hand === "string" ? [hand] : solverHandCandidates(hand);
  for (const c of candidates) {
    const i = hands.findIndex((h) => h.hand === c || h.hand.split(":")[0] === c);
    if (i >= 0) return i;
  }
  return -1;
}

/**
 * L2/L3：NodeStrategy 决策节点 → SpotStrategy。
 * `hand` 是求解器 hand 字符串（"AhKs"，可带 ":weight"）或两张底牌。
 * node 必须是 decision 节点且含该组合，否则抛错。
 * `source` 由调用方标明（解库查表 = L2，浏览器实时求解 = L3）。
 */
export function spotFromNode(
  node: NodeStrategy,
  hand: string | readonly [Card, Card],
  ctx: SpotContext,
  opts: { source: "L2" | "L3"; approximations?: string[] },
): SpotStrategy {
  if (node.kind !== "decision" || !node.actions || !node.hands) {
    throw new Error("spotFromNode: node is not a decision node");
  }
  const idx = findHandIndex(node, hand);
  if (idx < 0) {
    throw new Error(`spotFromNode: hand ${String(hand)} not found in node`);
  }
  const hs = node.hands[idx]!;
  const actions: ActionStat[] = [];
  node.actions.forEach((a, i) => {
    if (a.kind === "chance" || a.kind === "none") return;
    const view: StrategyActionView = { kind: a.kind };
    if (a.amount !== undefined) {
      view.to = a.amount;
      if (ctx.pot > 0) view.potPct = a.amount / ctx.pot;
    }
    actions.push({
      action: view,
      freq: hs.freqs[i] ?? 0,
      ev: hs.evs[i] ?? null,
    });
  });
  return spotFromActions(opts.source, actions, ctx, {
    approximations: opts.approximations,
  });
}
