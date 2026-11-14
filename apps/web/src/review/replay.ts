// 复盘的数据整理（纯函数）：HandRecord（引擎历史 + hero 决策点）→ 逐街回放模型。
//
// 评级口径按 PLAN 6.5.7：用 @pp/coach 的 grade()（求解器 EV，基于按行动收窄后的范围），
// 混合策略按 grading.yaml 的阈值算「最佳」。explainDecision 抛错（T-28 未合并）时
// 一律退回 grade()，所以复盘不依赖 @pp/explain 的返回值。
import type { Advice } from "@pp/advisor";
import type { Card } from "@pp/evaluator";
import type { Action, HandHistory, Observation, PublicEvent, SeatIndex, Street } from "@pp/engine";
import type { GradingConfig, GradeResult, StrategyActionView } from "@pp/coach";
import { grade } from "@pp/coach";
import type { HandRecord } from "./record";

export type GradeZh = "最佳" | "可接受" | "失误" | "大错" | null;

const GRADE_ZH: Record<GradeResult["grade"], Exclude<GradeZh, null>> = {
  best: "最佳",
  ok: "可接受",
  mistake: "失误",
  blunder: "大错",
};

export const STREETS: readonly Street[] = ["preflop", "flop", "turn", "river"];

export const STREET_LABEL: Record<Street, string> = {
  preflop: "翻前",
  flop: "翻牌",
  turn: "转牌",
  river: "河牌",
};

/** 默认评级阈值（与 data/coach/grading.yaml 一致）。浏览器取不到 yaml 时的兜底。 */
export const DEFAULT_GRADING: GradingConfig = {
  bestEpsPotPct: 0.5,
  okMaxPotPct: 2,
  mistakeMaxPotPct: 8,
  mixedMinFreq: 0.1,
  l1: { lowFreqGrade: "ok", zeroFreqGrade: "mistake" },
};

export interface ReplayEvent {
  actor: "hero" | "villain";
  seat: SeatIndex;
  text: string;
  /** hero 动作对应到 decisions 的下标（对评级用）。 */
  decisionIndex: number | null;
}

export interface ReplayDecision {
  /** 在 HandRecord.decisions 里的下标。 */
  index: number;
  obs: Observation;
  advice: Advice | null;
  action: Action;
  actionText: string;
  grade: GradeZh;
  gradeResult: GradeResult | null;
  mixed: boolean;
  /** EV 损失（筹码）；无 EV（L1/L4）时为 null。 */
  evLossChips: number | null;
  /** 每 100 手多输多少 bb；无 EV 或翻前时为 null。 */
  evLossBb100: number | null;
  /** 这个决策点没有建议（advisor 当时不可用）。 */
  noAdvice: boolean;
  note: string;
}

export interface ReplayStreet {
  street: Street;
  label: string;
  board: Card[];
  /** 该街开始时的底池（用 hero 该街第一个决策点的 obs.pot 减掉本街已下注）。 */
  potBefore: number;
  /** 该街结束时的底池（最后一个决策点 + 之后的动作）。 */
  potAfter: number;
  events: ReplayEvent[];
  decisions: ReplayDecision[];
  /** hero 在这一街的观测（取范围用）。 */
  heroObs: Observation | null;
}

export interface ReplayModel {
  record: HandRecord;
  heroSeat: SeatIndex;
  heroCards: [Card, Card] | null;
  streets: ReplayStreet[];
  /** 结果一句话（"你 +450"）。 */
  resultText: string;
  /** 这手牌里最差的评级（列表页显示）。 */
  worstGrade: GradeZh;
  /** 反事实滑条的数据点：hero 翻后第一个「面对下注」的决策。 */
  counterfactual: CounterfactualPoint | null;
}

export interface CounterfactualPoint {
  decisionIndex: number;
  street: Street;
  /** 面对下注后、跟注前的底池（对手下注已算进 obs.pot）。 */
  pot: number;
  /** 对手的下注额（要跟的量）。 */
  bet: number;
  /** 对手这个决策点的范围（已扣公共牌与 hero 底牌）。 */
  villainRange: import("@pp/evaluator").WeightedCombo[];
}

export function actionLabelOf(action: Action): string {
  switch (action.type) {
    case "fold":
      return "弃牌";
    case "check":
      return "过牌";
    case "call":
      return "跟注";
    case "bet":
      return `下注 ${action.to}`;
    case "raise":
      return `加注 ${action.to}`;
  }
}

function gradeOf(advice: Advice | null, action: Action, cfg: GradingConfig): GradeResult | null {
  if (!advice) return null;
  const playerAction =
    action.type === "bet" || action.type === "raise"
      ? { kind: action.type, to: action.to }
      : { kind: action.type };
  try {
    return grade(advice.spot, playerAction, cfg);
  } catch {
    return null;
  }
}

/** 把一手记录整理成逐街回放模型。 */
export function buildReplay(record: HandRecord, grading: GradingConfig = DEFAULT_GRADING): ReplayModel {
  const h = record.history;
  const heroSeat = record.heroSeat;
  const heroCards = h.holeCards[heroSeat] ?? null;

  // hero 的 action 事件按出现顺序 → decisions 下标（T-29 记录时点的顺序一致）。
  const heroActionIdx = new Map<number, number>();
  let heroSeen = 0;
  h.events.forEach((e, i) => {
    if (e.type === "action" && e.seat === heroSeat) {
      if (heroSeen < record.decisions.length) heroActionIdx.set(i, heroSeen);
      heroSeen++;
    }
  });

  const decisions: ReplayDecision[] = record.decisions.map((d, index) => {
    const g = gradeOf(d.advice, d.action, grading);
    const pot = d.advice?.spot.pot ?? d.obs.pot;
    const evLossChips =
      g && g.evLossPotPct !== null ? (g.evLossPotPct / 100) * pot : null;
    // 是否混合：只看 grade() 的判定（≥2 个动作频率 ≥ 阈值），不要用「这手牌的最高频率」冒充。
    const mixed = g?.mixed === true;
    return {
      index,
      obs: d.obs,
      advice: d.advice,
      action: d.action,
      actionText: actionLabelOf(d.action),
      // 混合策略下玩家动作的频率 ≥ 阈值就算最佳（PLAN 6.5.7），不要显示成红的。
      grade: g ? (g.mixed ? "最佳" : GRADE_ZH[g.grade]) : null,
      gradeResult: g,
      mixed,
      evLossChips,
      // 每 100 手多输：单手的 EV 损失（bb）× 100；翻前表没有 EV，换算出来是假的，不给。
      evLossBb100:
        g && g.evLossBb !== null && d.obs.street !== "preflop" ? g.evLossBb * 100 : null,
      noAdvice: d.advice === null,
      note: g ? g.notes.join("；") : d.advice ? "" : "这一步没有建议",
    };
  });

  // 该街之后的空街（例如翻前结束的手牌）不出现在回放里。
  const playedStreets = new Set<Street>();
  for (const e of h.events) {
    if (e.type === "board") playedStreets.add(e.street);
    else if (e.type === "action") playedStreets.add(e.street);
  }
  const maxStreetIdx = Math.max(
    0,
    ...STREETS.map((st, i) => (playedStreets.has(st) ? i : -1)),
  );

  const eventsByStreet = new Map<Street, ReplayEvent[]>();
  for (const st of STREETS) eventsByStreet.set(st, []);
  h.events.forEach((e, i) => {
    if (e.type !== "action") return;
    eventsByStreet.get(e.street)!.push({
      actor: e.seat === heroSeat ? "hero" : "villain",
      seat: e.seat,
      text: actionLabelOf(e.action),
      decisionIndex: heroActionIdx.get(i) ?? null,
    });
  });

  const streets: ReplayStreet[] = STREETS.map((st) => {
    const decs = decisions.filter((d) => d.obs.street === st);
    const heroObs = decs[0]?.obs ?? null;
    const board = boardAtStreet(h, st);
    return {
      street: st,
      label: STREET_LABEL[st],
      board,
      potBefore: heroObs ? potBeforeStreet(heroObs) : 0,
      potAfter: potAfterStreet(h, st),
      events: eventsByStreet.get(st)!,
      decisions: decs,
      heroObs,
    };
  }).filter((s) => STREETS.indexOf(s.street) <= maxStreetIdx);

  return {
    record,
    heroSeat,
    heroCards,
    streets,
    resultText: resultOf(h, heroSeat),
    worstGrade: worstGradeOf(decisions),
    counterfactual: pickCounterfactual(streets),
  };
}

/** hero 该街第一个决策点的底池 − 该街自己的已下注 = 该街开始时的底池。 */
function potBeforeStreet(obs: Observation): number {
  const seat = obs.seats.find((s) => s.seat === obs.seat);
  return Math.max(0, obs.pot - (seat?.committedThisStreet ?? 0));
}

/**
 * 某街结束时的底池 = 之前各街的投入 + 这一街每个座位的最大投入。
 * `committed` 是「动作后该座位本街总下注」，所以同一街同一座位取最大值，
 * 跨街则各街分别累加；未跟注退回（uncalled-return）从底池里扣掉。
 */
function potAfterStreet(h: HandHistory, st: Street): number {
  const upto = STREETS.indexOf(st);
  const maxByStreetSeat = new Map<string, number>();
  const blind = new Map<SeatIndex, number>();
  for (const e of h.events) {
    if (e.type === "post-blind") {
      blind.set(e.seat, (blind.get(e.seat) ?? 0) + e.amount);
    } else if (e.type === "action" && STREETS.indexOf(e.street) <= upto) {
      const k = `${e.street}:${e.seat}`;
      maxByStreetSeat.set(k, Math.max(maxByStreetSeat.get(k) ?? 0, e.committed));
    }
  }
  let pot = 0;
  for (const v of blind.values()) pot += v;
  for (const [k, v] of maxByStreetSeat) {
    // 翻前：committed 已包含盲注，别重复加。
    if (k.startsWith("preflop:")) {
      const seat = Number(k.split(":")[1]);
      pot += v - (blind.get(seat) ?? 0);
    } else {
      pot += v;
    }
  }
  for (const e of h.events) {
    if (e.type === "uncalled-return") pot -= e.amount;
  }
  return pot;
}

function boardAtStreet(h: HandHistory, st: Street): Card[] {
  if (st === "preflop") return [];
  const want = st === "flop" ? 3 : st === "turn" ? 4 : 5;
  return h.board.slice(0, want);
}

function resultOf(h: HandHistory, heroSeat: SeatIndex): string {
  const start = h.startingStacks[heroSeat] ?? 0;
  const end = h.finalStacks[heroSeat] ?? start;
  const delta = Math.round(end - start);
  if (delta === 0) return "这手不输不赢";
  return delta > 0 ? `你 +${delta}` : `你 ${delta}`;
}

function worstGradeOf(decisions: readonly ReplayDecision[]): GradeZh {
  const order: Exclude<GradeZh, null>[] = ["大错", "失误", "可接受", "最佳"];
  for (const g of order) if (decisions.some((d) => d.grade === g)) return g;
  return null;
}

function pickCounterfactual(streets: readonly ReplayStreet[]): CounterfactualPoint | null {
  for (const st of streets) {
    if (st.street === "preflop") continue;
    for (const d of st.decisions) {
      const call = d.obs.legal?.callAmount ?? 0;
      if (call <= 0) continue;
      const villainRange = villainRangeOf(d);
      if (villainRange.length === 0) continue;
      return {
        decisionIndex: d.index,
        street: st.street,
        pot: d.obs.pot,
        bet: call,
        villainRange,
      };
    }
  }
  return null;
}

/** 当前决策点的主要对手范围（不是 hero 的座位里，第一个没弃牌且范围非空的）。 */
export function villainRangeOf(d: ReplayDecision): import("@pp/evaluator").WeightedCombo[] {
  if (!d.advice) return [];
  const heroSeat = d.obs.seat;
  for (const s of d.obs.seats) {
    if (s.seat === heroSeat || s.folded || !s.inHand) continue;
    const r = d.advice.ranges[s.seat];
    if (r && r.length > 0) return r;
  }
  return [];
}

/** 决策点里频率最高的动作（"GTO 最常选"）。 */
export function bestActionOf(actions: readonly StrategyActionView[]): StrategyActionView | null {
  let best: StrategyActionView | null = null;
  let bestFreq = -Infinity;
  for (const a of actions) {
    const f = (a as StrategyActionView & { freq?: number }).freq ?? 0;
    if (f > bestFreq) {
      best = a;
      bestFreq = f;
    }
  }
  return best;
}
