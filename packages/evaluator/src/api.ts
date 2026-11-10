// 共享约定：@pp/evaluator 对外 API 的签名。T2 负责实现，签名不要改。
import type { Card } from "./cards";

/**
 * 牌力值：数值越大牌越强，相等即平局。适用于 5～7 张牌（取最佳 5 张）。
 * 只保证同一进程内可比较，不要持久化。
 */
export type HandValue = number;

export type HandCategory =
  | "high-card" | "pair" | "two-pair" | "trips" | "straight"
  | "flush" | "full-house" | "quads" | "straight-flush";

export interface HandEvaluation {
  value: HandValue;
  category: HandCategory;
  /** 组成最佳 5 张的牌 */
  best5: Card[];
  /** 中文描述，例如 "两对，A 和 8" */
  label: string;
}

export type EvaluateFn = (cards: readonly Card[]) => HandValue;
