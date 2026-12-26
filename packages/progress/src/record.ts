// 写侧 API：实战决策 / 训练题 / Boss 战 / 入门测验 / 毕业样本的记录。
// 全部是纯函数：返回新状态，不修改入参（测试会对 state 做 freeze）。
// 熟练度不落库，由证据流水现算；记录时只追加证据、进错题本、推进受影响概念的自动档位。
import { conceptAncestors, type Grade } from "@pp/coach";
import { stepTier } from "./assist";
import { masteryOf } from "./mastery";
import type {
  AssistTier,
  EvalContext,
  MasteryEvent,
  ProgressState,
} from "./types";
import { addWrongItem } from "./wrongbook";

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

/** 实战决策输入：grade() 的输出 + 概念标签 + 定位信息。 */
export interface HandDecisionInput {
  at: number;
  grade: Grade;
  /** grade() 的 evLossPotPct；无 EV（L1/L4）为 null，按 gradeScore 表给分。 */
  evLossPotPct: number | null;
  conceptIds: string[];
  /** 错题本定位：hand:<handId>#<decisionId>；不给则不生成去重键（用事件 seq）。 */
  handId?: string;
  decisionId?: string;
}

/** 训练题结果输入（对 @pp/drills 的 grade() 输出的约定形状）。 */
export interface DrillResultInput {
  at: number;
  correct: boolean;
  /** 0..1 部分分，1 = 全对。 */
  score: number;
  conceptIds: string[];
  /** 错题本定位：drill:<drillId>。 */
  drillId?: string;
}

/** 受影响概念 = 每个标签 + 树内祖先（父概念由子概念汇总，档位也随子树更新）。 */
function affectedConcepts(conceptIds: readonly string[], ctx: EvalContext): string[] {
  const out = new Set<string>();
  for (const t of conceptIds) {
    out.add(t);
    for (const n of conceptAncestors(ctx.concepts, t)) out.add(n.id);
  }
  return [...out];
}

/** 记录后推进受影响概念的自动档位（以事件发生时刻评估熟练度）。 */
function updateAutoTiers(
  state: ProgressState,
  conceptIds: readonly string[],
  at: number,
  ctx: EvalContext,
): ProgressState["assist"] {
  const atCtx = { ...ctx, now: at };
  let auto = state.assist.auto;
  for (const id of affectedConcepts(conceptIds, ctx)) {
    const cur = auto[id] ?? "L3";
    const next: AssistTier = stepTier(cur, masteryOf(state, id, atCtx), ctx.config.assist);
    if (next !== cur) auto = { ...auto, [id]: next };
  }
  return { ...state.assist, auto };
}

function pushEvent(
  state: ProgressState,
  ev: Omit<MasteryEvent, "seq">,
  ctx: EvalContext,
): ProgressState {
  const events = [...state.mastery.events, { ...ev, seq: state.mastery.nextSeq }];
  const cap = Math.max(1, ctx.config.maxEvents);
  const trimmed = events.length > cap ? events.slice(events.length - cap) : events;
  return {
    ...state,
    mastery: { events: trimmed, nextSeq: state.mastery.nextSeq + 1 },
  };
}

/** 实战决策：喂熟练度；mistake/blunder 进错题本。 */
export function recordHandDecision(
  state: ProgressState,
  input: HandDecisionInput,
  ctx: EvalContext,
): ProgressState {
  // 不评级的决策（off-tree 全下、经验兜底局面）不进掌握度和错题本。
  if (input.grade === "ungraded") return state;
  const cfg = ctx.config;
  const s =
    input.evLossPotPct !== null
      ? clamp01(1 - input.evLossPotPct / cfg.evLossFullPotPct)
      : clamp01(cfg.gradeScore[input.grade]);
  const conceptIds = [...new Set(input.conceptIds)];
  let st = pushEvent(state, { kind: "hand", at: input.at, s, w: cfg.weightHand, conceptIds }, ctx);
  if (input.grade === "mistake" || input.grade === "blunder") {
    const ref =
      input.handId !== undefined
        ? `${input.handId}#${input.decisionId ?? "?"}`
        : `seq${st.mastery.nextSeq - 1}`;
    st = {
      ...st,
      wrongbook: addWrongItem(st.wrongbook, {
        kind: "hand",
        key: `hand:${ref}`,
        ref,
        conceptIds,
        at: input.at,
      }),
    };
  }
  return { ...st, assist: updateAutoTiers(st, conceptIds, input.at, ctx) };
}

/** 训练题：喂熟练度；答错进错题本。 */
export function recordDrillResult(
  state: ProgressState,
  input: DrillResultInput,
  ctx: EvalContext,
): ProgressState {
  const cfg = ctx.config;
  const conceptIds = [...new Set(input.conceptIds)];
  let st = pushEvent(
    state,
    { kind: "drill", at: input.at, s: clamp01(input.score), w: cfg.weightDrill, conceptIds },
    ctx,
  );
  if (!input.correct) {
    const ref = input.drillId ?? `seq${st.mastery.nextSeq - 1}`;
    st = {
      ...st,
      wrongbook: addWrongItem(st.wrongbook, {
        kind: "drill",
        key: `drill:${ref}`,
        ref,
        conceptIds,
        at: input.at,
      }),
    };
  }
  return { ...st, assist: updateAutoTiers(st, conceptIds, input.at, ctx) };
}

/**
 * Boss 战结果。通关标记是粘性的：won=true 置位；won=false 只记一次失败，
 * 不清除已有胜利（输给 Boss 不会撤销已通关章节）。
 */
export function recordBossResult(
  state: ProgressState,
  chapterId: number,
  won: boolean,
  at?: number,
): ProgressState {
  if (!won) return state;
  const key = String(chapterId);
  const prev = state.chapters[key] ?? { bossWon: false, bossWonAt: null, quizPassed: false, quizPassedAt: null };
  if (prev.bossWon) return state;
  return {
    ...state,
    chapters: { ...state.chapters, [key]: { ...prev, bossWon: true, bossWonAt: at ?? null } },
  };
}

/** 入门测验（第 0 章可跳过）。passed=true 置位且粘性；false 不清除。 */
export function recordQuizResult(
  state: ProgressState,
  chapterId: number,
  passed: boolean,
  at?: number,
): ProgressState {
  if (!passed) return state;
  const key = String(chapterId);
  const prev = state.chapters[key] ?? { bossWon: false, bossWonAt: null, quizPassed: false, quizPassedAt: null };
  if (prev.quizPassed) return state;
  return {
    ...state,
    chapters: { ...state.chapters, [key]: { ...prev, quizPassed: true, quizPassedAt: at ?? null } },
  };
}

/** 追加毕业考试样本（一批对 GTO Bot 的决策统计）。 */
export function recordGraduationSample(
  state: ProgressState,
  sample: { hands: number; decisions: number; evLossSumPotPct: number; blunders: number },
): ProgressState {
  const g = state.graduation;
  return {
    ...state,
    graduation: {
      hands: g.hands + sample.hands,
      decisions: g.decisions + sample.decisions,
      evLossSumPotPct: g.evLossSumPotPct + sample.evLossSumPotPct,
      blunders: g.blunders + sample.blunders,
    },
  };
}
