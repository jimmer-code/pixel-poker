// @pp/progress：能力模型 + 错题本 + 课程进度（PLAN 6.1A/6.1D/6.2/6.3/7.4）的公开类型。
// 纯逻辑 + 数据包：概念树类型复用 @pp/coach；不依赖 UI，不 import @pp/drills（T-13 未合并，
// 只定义适配约定 DrillOutcome）。
import type { ConceptIndex, Grade } from "@pp/coach";

export type { ConceptIndex, ConceptNode, Grade } from "@pp/coach";

/** 辅助档位（PLAN 6.1A）：L3 全辅助 / L2 半辅助 / L1 无辅助。 */
export type AssistTier = "L1" | "L2" | "L3";

/** 一条能力证据（存在状态里的最小单元；概念熟练度由它按时间衰减现算）。 */
export interface MasteryEvent {
  /** 单调递增序号。 */
  seq: number;
  /** 发生时间（epoch ms）。 */
  at: number;
  /** 表现分 0..1（1 = 完美）。 */
  s: number;
  /** 来源权重（实战/训练题在 mastery.yaml 里配）。 */
  w: number;
  /** 来源。 */
  kind: "hand" | "drill";
  /** 直接命中的概念 id；祖先概念在聚合时自动纳入（父概念由子概念汇总）。 */
  conceptIds: string[];
}

export interface MasteryState {
  events: MasteryEvent[];
  nextSeq: number;
}

/** 错题本条目（SM-2 间隔重复）。 */
export interface WrongItem {
  /** "w<seq>"，稳定 id，review() 用它定位。 */
  id: string;
  /** 去重键（如 drill:<drillId> / hand:<handId>#<decisionId>）；同键重复进本只重置排程。 */
  key: string;
  kind: "hand" | "drill";
  /** 原始引用（drillId 或 handId#decisionId）。 */
  ref: string;
  conceptIds: string[];
  addedAt: number;
  /** 连续答对次数（q<3 归零）。 */
  reps: number;
  /** 难度因子 EF（SM-2），初值 2.5、下限 1.3。 */
  ef: number;
  /** 当前间隔（天）。 */
  intervalDays: number;
  /** 下次到期时间（epoch ms）。 */
  dueAt: number;
  lastReviewAt: number | null;
  lastQuality: number | null;
}

export interface WrongbookState {
  items: WrongItem[];
  nextSeq: number;
}

/** 单章进度。 */
export interface ChapterProgress {
  bossWon: boolean;
  bossWonAt: number | null;
  /** 第 0 章入门测验通过（跳过本章）。 */
  quizPassed: boolean;
  quizPassedAt: number | null;
}

/** 毕业考试累计统计（对 GTO Bot 的决策样本，PLAN 7.4）。 */
export interface GraduationAcc {
  hands: number;
  decisions: number;
  evLossSumPotPct: number;
  blunders: number;
}

/** 整个进度状态：可 JSON 序列化，浏览器端存 IndexedDB。 */
export interface ProgressState {
  schema: number;
  mastery: MasteryState;
  assist: {
    /** 自动档位（按熟练度算出，带滞回；默认 L3）。 */
    auto: Record<string, AssistTier>;
    /** 手动覆盖（存在即优先）。 */
    manual: Record<string, AssistTier>;
  };
  wrongbook: WrongbookState;
  /** key 为章节号字符串。 */
  chapters: Record<string, ChapterProgress>;
  graduation: GraduationAcc;
}

// ── 配置（data/curriculum/mastery.yaml）─────────────────────

export interface AssistConfig {
  /** 熟练度 ≥ l2At → L2，≥ l1At → L1。 */
  l2At: number;
  l1At: number;
  /** 滞回带：跌回阈值减 hysteresis 以下才上调辅助。 */
  hysteresis: number;
}

export interface GraduationConfig {
  minHands: number;
  maxAvgEvLossPotPct: number;
  maxBlunderRate: number;
}

export interface RadarGroupConfig {
  id: string;
  label: string;
  labelEn?: string;
  roots: string[];
}

export interface MasteryConfig {
  /** 证据半衰期（天）。 */
  halfLifeDays: number;
  /** 先验伪样本权重（个等效事件）。 */
  priorWeight: number;
  /** 先验分 0..1（0 = 未证明能力，证据少时熟练度被压低）。 */
  priorScore: number;
  weightHand: number;
  weightDrill: number;
  /** 证据流水上限（超出裁最旧）。 */
  maxEvents: number;
  /** 实战事件表现分：s = 1 − evLossPotPct/evLossFullPotPct。 */
  evLossFullPotPct: number;
  /** 没有 EV 时按评级取表现分。 */
  gradeScore: Record<Exclude<Grade, "ungraded">, number>;
  assist: AssistConfig;
  /** 默认通关熟练度阈值（章可用 passMastery 覆盖）。 */
  chapterPassMastery: number;
  graduation: GraduationConfig;
  /** 雷达图大类（6–8 个），roots 为概念树根。 */
  radar: RadarGroupConfig[];
}

// ── 课程（data/curriculum/chapters.yaml）────────────────────

/** 关卡桌 / Boss 桌的合法对手名（@pp/bots persona + gto 基准）。 */
export const PERSONAS = ["novice", "rock", "maniac", "fish", "reg", "gto"] as const;
export type Persona = (typeof PERSONAS)[number];

export interface ChapterTableConfig {
  opponents: string[];
  /** 是否训练发牌（关卡桌专用，界面需标注）。 */
  trainingDeal: boolean;
}

export interface BossConfig {
  opponents: string[];
  /** 最少手数。 */
  hands: number;
  /** true = 毕业考试章：通关条件看 graduation 累计而不是 bossWon 标记。 */
  exam: boolean;
  description?: string;
  descriptionEn?: string;
}

export interface ChapterConfig {
  id: number;
  name: string;
  nameEn?: string;
  title: string;
  titleEn?: string;
  /** 入门测验可跳过的章（第 0 章）。 */
  skippable: boolean;
  /** 本章考察的概念 id（含子孙聚合）。 */
  concepts: string[];
  /** 讲解卡占位 id。 */
  cards: string[];
  /** 训练题题型。 */
  drillTypes: string[];
  table: ChapterTableConfig;
  boss: BossConfig;
  /** 通关熟练度阈值覆盖；null 用 mastery.yaml 默认。 */
  passMastery: number | null;
}

// ── 求值上下文 ─────────────────────────────────────────────

/** 读侧 API 的公共入参：概念树 + 配置 + 当前时间（显式传入保证纯函数）。 */
export interface EvalContext {
  concepts: ConceptIndex;
  config: MasteryConfig;
  now: number;
}

export interface CurriculumContext extends EvalContext {
  chapters: ChapterConfig[];
}

// ── 与 @pp/drills（T-13）的适配约定 ─────────────────────────
// 那边的 grade(drill, answer) 返回 { correct, score }；调用方填进 DrillResultInput
// （score 约定 0..1 部分分，1 = 全对）即可喂给能力模型与错题本。
export interface DrillOutcome {
  correct: boolean;
  score: number;
}

export interface DrillAdapterLike<D = unknown, A = unknown> {
  grade(drill: D, answer: A): DrillOutcome;
}
