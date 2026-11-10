// 学习模式的共享类型（T-16）：只放 UI 层自己的状态，能力模型 / 错题本类型直接用 @pp/progress。
import type { Difficulty, DrillKind } from "@pp/drills";

/** 学习模式四个页面（PLAN 6.1D / 6.6 / 6.3）。 */
export type LearnTab = "arena" | "wrongbook" | "handbook" | "ability";

/** 简明 / 专业开关（PLAN 6.5.1 / 6.5.5）。 */
export type Mode = "simple" | "pro";

/** 一册手册的阅读位置（存 IndexedDB，不属于 ProgressState）。 */
export interface HandbookPosition {
  sectionId: string;
  scrollTop: number;
  at: number;
}

/** 学习模式的本地偏好与阅读进度。 */
export interface LearnMeta {
  mode: Mode;
  handbook: Record<string, HandbookPosition>;
}

export const DEFAULT_LEARN_META: LearnMeta = { mode: "simple", handbook: {} };

/** 题目的可重建参数：同 kind + difficulty + seed → 同一道题。 */
export interface DrillRef {
  kind: DrillKind;
  difficulty: Difficulty;
  seed: number;
}

/** 当前打开的一道题。 */
export interface LiveDrill {
  drill: import("@pp/drills").Drill;
  ref: DrillRef;
  /** 错题本去重键 / 进度事件定位，如 d:outs:easy:123。 */
  id: string;
}
