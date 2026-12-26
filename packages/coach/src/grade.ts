// EV 损失与评级（PLAN 7.4、6.1B）。
// - EV 损失 = 该节点 GTO 最优动作 EV − 玩家所选动作 EV，以底池百分比为主，同时给 bb。
// - 混合策略：频率 ≥ 混合阈值（默认 10%）的动作都算「最佳」。
// - 阈值写在 data/coach/grading.yaml，代码读配置（本文件只负责消费 GradingConfig）。
// - L1 局面没有 EV：按频率评级（规则见 GradingConfig.l1 与下方注释）。
import { tr } from "@pp/i18n";
import { abstractSizesOf, mapBetSize } from "./sizemap";
import type {
  ActionStat,
  Grade,
  GradeResult,
  PlayerAction,
  SpotStrategy,
  StrategyActionView,
} from "./types";

/** data/coach/grading.yaml 对应的配置结构。 */
export interface GradingConfig {
  /** 「最佳（≈0）」的 EV 损失上限（底池百分比数值），例如 0.5。 */
  bestEpsPotPct: number;
  /** 「可接受」上限（不含），例如 2。 */
  okMaxPotPct: number;
  /** 「失误」上限（含），例如 8；超过即「大错」。 */
  mistakeMaxPotPct: number;
  /** 混合阈值：频率 ≥ 该值的动作都算「最佳」，例如 0.10。 */
  mixedMinFreq: number;
  /** 没有 EV 的局面（L1）按频率评级的规则。 */
  l1: {
    /** 0 < 频率 < 混合阈值：范围里偶尔这么打 → 该档评级（默认 ok）。 */
    lowFreqGrade: Grade;
    /** 频率 = 0（不在范围里）→ 该档评级（默认 mistake；无 EV 无法区分失误/大错）。 */
    zeroFreqGrade: Grade;
  };
}

/** 动作的中文短标签（reason 参数 / 日志用）。 */
export function actionLabel(a: StrategyActionView): string {
  switch (a.kind) {
    case "fold":
      return tr("Fold", "弃牌");
    case "check":
      return tr("Check", "过牌");
    case "call":
      return tr("Call", "跟注");
    case "allin":
      return tr("All-in", "全下");
    case "bet":
      return a.potPct !== undefined
        ? tr(`Bet ${Math.round(a.potPct * 100)}% pot`, `下注 ${Math.round(a.potPct * 100)}%`)
        : tr(`Bet to ${a.to ?? "?"}`, `下注到 ${a.to ?? "?"}`);
    case "raise":
      return a.potPct !== undefined
        ? tr(`Raise (${Math.round(a.potPct * 100)}% pot)`, `加注（${Math.round(a.potPct * 100)}% 底池）`)
        : tr(`Raise to ${a.to ?? "?"}`, `加注到 ${a.to ?? "?"}`);
  }
}

interface MatchResult {
  /** 命中的动作（1 个精确，或伪谐波映射的 2 个；未命中为空）。 */
  stats: ActionStat[];
  weights: number[];
  /** 尺度映射说明（无近似为 null）。 */
  note: string | null;
}

/**
 * 离树全下判定阈值：策略树里没有 allin 节点时，玩家全下金额超过
 * 「最大抽象下注/加注额 × 1.5」或「当前底池 × 2」任意一条，即视为远超解树尺度，
 * 返回 grade: "ungraded"、ungradedReason: "off-tree"、EV 损失为 null，不冒充最大尺度评级。
 * 小幅超推（两项都在阈值内）保持原有映射行为。
 */
export const OFF_TREE_ALLIN_MAX_SIZE_RATIO = 1.5;
export const OFF_TREE_ALLIN_MAX_POT_RATIO = 2;

function maxSizedBetTo(spot: SpotStrategy): number {
  let maxTo = 0;
  for (const s of spot.actions) {
    if (s.action.kind !== "bet" && s.action.kind !== "raise") continue;
    const t =
      s.action.to ??
      (s.action.potPct !== undefined && spot.pot > 0
        ? s.action.potPct * spot.pot
        : 0);
    if (t > maxTo) maxTo = t;
  }
  return maxTo;
}

/**
 * 判断玩家动作是否为「超出解树的全下」：
 * - 玩家动作是 allin 且带明确 to；
 * - 策略视图里没有 allin 动作，但有至少一个带尺度的 bet/raise 动作；
 * - 全下额 > 最大尺度 × OFF_TREE_ALLIN_MAX_SIZE_RATIO，或 > 底池 × OFF_TREE_ALLIN_MAX_POT_RATIO。
 */
function isOffTreeAllIn(spot: SpotStrategy, pa: PlayerAction): boolean {
  if (pa.kind !== "allin" || pa.to === undefined || pa.to <= 0) return false;
  if (spot.actions.some((s) => s.action.kind === "allin")) return false;
  const maxTo = maxSizedBetTo(spot);
  if (maxTo <= 0) return false;
  return (
    pa.to > maxTo * OFF_TREE_ALLIN_MAX_SIZE_RATIO ||
    (spot.pot > 0 && pa.to > spot.pot * OFF_TREE_ALLIN_MAX_POT_RATIO)
  );
}

/**
 * 把玩家动作对到 spot.actions 里的条目。
 * - fold/check/call：按 kind 精确匹配；
 * - bet/raise/allin：先按 to / potPct 精确匹配；匹配不上时把实际尺度
 *   （to/pot）伪谐波映射到该节点的全部尺度动作（含 allin）上。
 * - 远超解树尺度的全下（无 allin 节点且超过阈值）返回空 stats，不映射到最大下注。
 * 返回空 stats 表示这个动作不在策略视图里（freq 视为 0）。
 */
export function matchPlayerAction(spot: SpotStrategy, pa: PlayerAction): MatchResult {
  const sized = (a: ActionStat): number | undefined =>
    a.action.potPct ?? (a.action.to !== undefined && spot.pot > 0 ? a.action.to / spot.pot : undefined);

  if (pa.kind === "fold" || pa.kind === "check" || pa.kind === "call") {
    const hit = spot.actions.filter((s) => s.action.kind === pa.kind);
    return { stats: hit, weights: hit.map(() => 1), note: null };
  }

  if (isOffTreeAllIn(spot, pa)) {
    return { stats: [], weights: [], note: null };
  }

  // 尺度动作的映射域：bet → bet+allin；raise → raise+allin；
  // allin → allin 优先，没有 allin 动作时退化到全部尺度动作（全下≈最大注）。
  // 不同 kind 不互相吸收：树里只有 bet 的节点上玩家「raise」算 freq 0。
  const sizedAll = spot.actions.filter((s) => sized(s) !== undefined);
  const allins = sizedAll.filter((s) => s.action.kind === "allin");
  const exactKind =
    pa.kind === "allin"
      ? allins.length > 0
        ? allins
        : sizedAll
      : pa.kind === "bet"
        ? sizedAll.filter((s) => s.action.kind === "bet" || s.action.kind === "allin")
        : sizedAll.filter((s) => s.action.kind === "raise" || s.action.kind === "allin");

  // 精确 to 匹配
  if (pa.to !== undefined) {
    const hit = exactKind.filter((s) => s.action.to === pa.to);
    if (hit.length > 0) return { stats: hit, weights: hit.map(() => 1), note: null };
    // 精确 potPct 匹配 / 伪谐波映射
    if (spot.pot > 0) {
      const x = pa.to / spot.pot;
      const sizes = exactKind.map((s) => sized(s)!);
      if (sizes.length > 0) {
        const m = mapBetSize(x, sizes);
        const stats: ActionStat[] = [];
        const weights: number[] = [];
        m.mapped.forEach((sz, i) => {
          const idx = sizes.findIndex((v) => Math.abs(v - sz) <= 1e-6 * Math.max(1, v));
          if (idx >= 0) {
            stats.push(exactKind[idx]!);
            weights.push(m.weights[i]!);
          }
        });
        if (stats.length > 0) {
          return { stats, weights, note: m.approximated ? m.note : null };
        }
      }
    }
  }

  // 没有给 to：按 kind 匹配；多个候选时按各自频率加权
  if (exactKind.length > 0) {
    const total = exactKind.reduce((s, a) => s + a.freq, 0);
    const weights = total > 0 ? exactKind.map((a) => a.freq / total) : exactKind.map(() => 1 / exactKind.length);
    return { stats: exactKind, weights, note: null };
  }
  return { stats: [], weights: [], note: null };
}

/** 判断 spot 是否携带 EV 数据（任一动作 ev 非 null）。 */
export function hasEv(spot: SpotStrategy): boolean {
  return spot.actions.some((s) => s.ev !== null);
}

function blended(stat: { stats: ActionStat[]; weights: number[] }, pick: (s: ActionStat) => number | null): number | null {
  let sum = 0;
  let wSum = 0;
  let sawValue = false;
  stat.stats.forEach((s, i) => {
    const v = pick(s);
    if (v === null) return;
    sawValue = true;
    sum += v * stat.weights[i]!;
    wSum += stat.weights[i]!;
  });
  return sawValue && wSum > 0 ? sum / wSum : null;
}

/**
 * 评级（PLAN 7.4 / 6.1B）。
 *
 * 规则：
 * - 混合：该节点 ≥2 个动作频率 ≥ mixedMinFreq 即混合策略；玩家动作频率 ≥ 阈值
 *   直接算「best」（reasonKey = "grade.mixed"，L1 用 "l1.freq.mixed"）。
 * - 有 EV：evLoss ≤ bestEps → best；< okMax → ok；≤ mistakeMax → mistake；否则 blunder。
 * - 无 EV（L1 / L4）：频率 ≥ 阈值 → best；0 < 频率 < 阈值 → l1.lowFreqGrade；
 *   频率 = 0（含动作不在视图里）→ l1.zeroFreqGrade。
 */
export function grade(spot: SpotStrategy, playerAction: PlayerAction, cfg: GradingConfig): GradeResult {
  const notes: string[] = [...spot.approximations];
  if (spot.fallback) {
    return {
      evLossPotPct: null,
      evLossBb: null,
      grade: "ungraded",
      ungradedReason: "heuristic",
      mixed: false,
      reasonKey: "l4.fallback",
      params: { action: actionLabel({ kind: playerAction.kind, to: playerAction.to }) },
      notes,
    };
  }
  if (isOffTreeAllIn(spot, playerAction)) {
    const params: Record<string, string | number> = {
      action: actionLabel({ kind: playerAction.kind, to: playerAction.to }),
      freq: 0,
    };
    const bestStat = spot.actions.reduce<ActionStat | null>(
      (best, s) => (best === null || (s.ev ?? -Infinity) > (best.ev ?? -Infinity) ? s : best),
      null,
    );
    if (bestStat) params.best = actionLabel(bestStat.action);
    return {
      evLossPotPct: null,
      evLossBb: null,
      grade: "ungraded",
      ungradedReason: "off-tree",
      mixed: false,
      reasonKey: "grade.offTree",
      params,
      notes,
    };
  }

  const match = matchPlayerAction(spot, playerAction);
  const freq = blended(match, (s) => s.freq) ?? 0;
  const playerEv = blended(match, (s) => s.ev);
  const mixed = spot.actions.filter((s) => s.freq >= cfg.mixedMinFreq).length >= 2;
  if (match.note) notes.push(match.note);

  const l1Mode = playerEv === null;
  const params: Record<string, string | number> = {
    action: actionLabel({ kind: playerAction.kind, to: playerAction.to }),
    freq: Math.round(freq * 100),
  };
  const bestStat = spot.actions.reduce<ActionStat | null>(
    (best, s) => (best === null || (s.ev ?? -Infinity) > (best.ev ?? -Infinity) ? s : best),
    null,
  );
  if (bestStat) params.best = actionLabel(bestStat.action);

  const finalize = (res: GradeResult): GradeResult => {
    // 启发式（L4）不是求解结果：只给建议和理由，不评级（DESIGN.md）。
    if (spot.source === "L4") return { ...res, grade: "ungraded", ungradedReason: "heuristic" };
    if (!spot.disputed) return res;
    const capped: Grade =
      res.grade === "mistake" || res.grade === "blunder" ? "ok" : res.grade;
    const note = tr("Table data disputed", "翻前表数据有争议");
    const nextNotes = res.notes.includes(note) ? res.notes : [...res.notes, note];
    return { ...res, grade: capped, disputed: true, notes: nextNotes };
  };

  const finish = (g: Grade, reasonKey: string): GradeResult =>
    finalize({
      evLossPotPct: null,
      evLossBb: null,
      grade: g,
      mixed,
      reasonKey,
      params,
      notes,
    });

  // —— 无 EV：按频率评级 ——
  if (l1Mode) {
    if (freq >= cfg.mixedMinFreq) {
      return finish("best", mixed ? "l1.freq.mixed" : "l1.freq.best");
    }
    if (freq > 0) return finish(cfg.l1.lowFreqGrade, "l1.freq.low");
    return finish(cfg.l1.zeroFreqGrade, "l1.freq.zero");
  }

  // —— 有 EV：先算实际损失，再判频率 ——
  const bestEv = spot.actions.reduce<number | null>(
    (m, s) => (s.ev === null ? m : m === null ? s.ev : Math.max(m, s.ev)),
    null,
  );
  if (bestEv === null || spot.pot <= 0 || spot.bigBlind <= 0) {
    // EV 数据不完整（部分动作缺 EV），退化为频率规则
    return finish(freq > 0 ? cfg.l1.lowFreqGrade : cfg.l1.zeroFreqGrade, freq > 0 ? "l1.freq.low" : "l1.freq.zero");
  }
  const evLoss = Math.max(0, bestEv - playerEv);
  const evLossPotPct = (evLoss / spot.pot) * 100;
  const evLossBb = evLoss / spot.bigBlind;
  params.lossPct = Math.round(evLossPotPct * 10) / 10;
  params.lossBb = Math.round(evLossBb * 10) / 10;

  // 混合策略：玩家动作精确落在混合里（单匹配、频率 ≥ 阈值、该点本身是混合）→ best。
  // 伪谐波映射出来的双动作不走这条：玩家选的是两个尺度之间的值，EV 损失按混合 EV 如实评。
  if (mixed && match.stats.length === 1 && freq >= cfg.mixedMinFreq) {
    return finalize({ evLossPotPct, evLossBb, grade: "best", mixed, reasonKey: "grade.mixed", params, notes });
  }

  let g: Grade;
  let key: string;
  if (evLossPotPct <= cfg.bestEpsPotPct) {
    g = "best";
    key = "grade.best";
  } else if (evLossPotPct < cfg.okMaxPotPct) {
    g = "ok";
    key = "grade.ok";
  } else if (evLossPotPct <= cfg.mistakeMaxPotPct) {
    g = "mistake";
    key = "grade.mistake";
  } else {
    g = "blunder";
    key = "grade.blunder";
  }
  return finalize({ evLossPotPct, evLossBb, grade: g, mixed, reasonKey: key, params, notes });
}
