// 复盘的数据整理（纯函数）：HandRecord（引擎历史 + hero 决策点）→ 逐街回放模型。
//
// 评级与讲解一律来自 @pp/explain 的 explainDecision()（T-28 实现，PLAN 6.5.1–6.5.7）：
// 评级、一句话原因（TextSeg）、EV 损失（筹码 / 每 100 手 bb）、混合时「混合，正常」。
// 这里不再自带评级阈值 —— 阈值来自 data/coach/grading.yaml。
// 浏览器端调用前必须 `ensureExplainData()`（viz/explainData.ts）把讲解数据注册好。
import { explainDecision, segsToText, type DecisionReview, type NumberRef } from "@pp/explain";
import type { Advice } from "@pp/advisor";
import type { Card } from "@pp/evaluator";
import type { Action, HandHistory, Observation, SeatIndex, Street } from "@pp/engine";
import type { StrategyActionView } from "@pp/coach";
import type { HandRecord } from "./record";
import { tr } from "../i18n";

export type GradeZh = string | null;

const GRADE_PAIRS: Record<DecisionReview["grade"], readonly [string, string]> = {
  best: ["Best", "最佳"],
  ok: ["OK", "可接受"],
  mistake: ["Mistake", "失误"],
  blunder: ["Blunder", "大错"],
  ungraded: ["Not graded", "未评级"],
};

export function gradeLabel(grade: DecisionReview["grade"]): string {
  const [en, zh] = GRADE_PAIRS[grade];
  return tr(en, zh);
}

/** @pp/explain 的 Grade（best/ok/mistake/blunder/ungraded）→ 当前语言文案。 */
export const GRADE_ZH: Record<DecisionReview["grade"], Exclude<GradeZh, null>> = {
  get best() { return gradeLabel("best"); },
  get ok() { return gradeLabel("ok"); },
  get mistake() { return gradeLabel("mistake"); },
  get blunder() { return gradeLabel("blunder"); },
  get ungraded() { return gradeLabel("ungraded"); },
};

export const STREETS: readonly Street[] = ["preflop", "flop", "turn", "river"];

const STREET_PAIRS: Record<Street, readonly [string, string]> = {
  preflop: ["Preflop", "翻前"],
  flop: ["Flop", "翻牌"],
  turn: ["Turn", "转牌"],
  river: ["River", "河牌"],
};

export function streetLabel(street: Street): string {
  const [en, zh] = STREET_PAIRS[street];
  return tr(en, zh);
}

export const STREET_LABEL: Record<Street, string> = {
  get preflop() { return streetLabel("preflop"); },
  get flop() { return streetLabel("flop"); },
  get turn() { return streetLabel("turn"); },
  get river() { return streetLabel("river"); },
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
  /** explainDecision() 的结果（没有 advice 或讲解数据缺失时为 null）。 */
  review: DecisionReview | null;
  /** 一句话原因（TextSeg 渲染后的纯文本，用于 aria/tooltip）。 */
  reasonText: string;
  /** 一句话原因的分段：num 段可点开看公式/来源，term 段先显示白话。 */
  reasonSegs: DecisionReview["reason"];
  mixed: boolean;
  /** EV 损失（筹码）；无 EV（L1/L4）时为 null。 */
  evLossChips: number | null;
  /** 每 100 手多输多少 bb（explainDecision 的 evLossBb100）；无 EV 时为 null。 */
  evLossBb100: number | null;
  /** 本视图里所有可点开的数字（EV 损失 / 频率等）。 */
  numbers: Record<string, NumberRef>;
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
      return tr("Fold", "弃牌");
    case "check":
      return tr("Check", "过牌");
    case "call":
      return tr("Call", "跟注");
    case "bet":
      return tr(`Bet ${action.to}`, `下注 ${action.to}`);
    case "raise":
      return tr(`Raise ${action.to}`, `加注 ${action.to}`);
  }
}

/**
 * 一个决策点的讲解视图。advisor 没给建议 → null。
 * explainDecision 的 EV 是筹码（决策点视角），与 advice.spot.actions[].ev 同源。
 */
function reviewOf(advice: Advice | null, obs: Observation, action: Action): DecisionReview | null {
  if (!advice) return null;
  return explainDecision(advice, obs, action);
}

/** 把 TextSeg 渲染成纯文本（num 用 pro 显示，term 用白话）。 */
function reasonPlainText(d: DecisionReview): string {
  return segsToText(d.reason, d.numbers, "pro");
}

/** 把一手记录整理成逐街回放模型。 */
export function buildReplay(record: HandRecord): ReplayModel {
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
    const review = reviewOf(d.advice, d.obs, d.action);
    // 混合策略下按 PLAN 6.5.7 显示「最佳」+「混合，正常」；EV 损失由 explainDecision 置 0。
    const grade: GradeZh = review ? (review.mixed ? GRADE_ZH.best : GRADE_ZH[review.grade]) : null;
    // 没有 EV（L1/L4）时 explainDecision 的 evLossPotPct 为 null → evLossChips 也是 null；
    // 混合策略时它给 0（PLAN 6.5.7：混合内的动作损失按 0 显示）。
    const evLossChips =
      review?.evLossPotPct == null
        ? null
        : (review.evLossPotPct.value / 100) * (d.advice?.spot.pot ?? d.obs.pot);
    return {
      index,
      obs: d.obs,
      advice: d.advice,
      action: d.action,
      actionText: actionLabelOf(d.action),
      grade,
      review,
      reasonText: review ? reasonPlainText(review) : "",
      reasonSegs: review ? review.reason : [],
      mixed: review?.mixed === true,
      evLossChips,
      evLossBb100: review?.evLossBb100 ? review.evLossBb100.value : null,
      numbers: review?.numbers ?? {},
      noAdvice: d.advice === null,
      note: review ? review.notes.join(tr("; ", "；")) : d.advice ? "" : tr("No advice for this step", "这一步没有建议"),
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
    return {
      street: st,
      label: STREET_LABEL[st],
      board: boardAtStreet(h, st),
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
  if (delta === 0) return tr("Break-even", "这手不输不赢");
  return delta > 0 ? tr(`You +${delta}`, `你 +${delta}`) : tr(`You ${delta}`, `你 ${delta}`);
}

function worstGradeOf(decisions: readonly ReplayDecision[]): GradeZh {
  const order: DecisionReview["grade"][] = ["blunder", "mistake", "ok", "best"];
  for (const g of order) if (decisions.some((d) => d.grade === GRADE_ZH[g])) return GRADE_ZH[g];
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
