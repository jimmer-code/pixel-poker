// 训练场题库（PLAN 6.1D）：题型、难度、题目与判分结果的共享类型。
// 所有随机性通过 generate 的 rng 注入：同种子出同样的题。
import type { Card } from "@pp/evaluator";

/** 题型（对应 PLAN 6.1D 表格的全部七种） */
export type DrillKind =
  | "preflop"      // 翻前范围：给位置和行动，选加注/跟注/弃牌
  | "outs"         // 数 outs：排除脏 outs
  | "equity"       // 估胜率：2/4 法则，±5 个百分点算对
  | "pot-odds"     // 底池赔率：面对下注算所需胜率
  | "mdf-bluff"    // MDF / 极化范围诈唬占比
  | "texture"      // 牌面纹理：谁有范围优势、谁有坚果优势
  | "blockers";    // 阻断牌：选阻断效果最好的诈唬手牌

export type Difficulty = "easy" | "medium" | "hard";

export interface Drill {
  kind: DrillKind;
  difficulty: Difficulty;
  /** 中文题干（markdown） */
  prompt: string;
  /** choice 题的选项文本，顺序与下标对应 */
  options?: string[];
  answerKind: "choice" | "number";
  /**
   * 标准答案。choice：所有算对的选项下标（升序，翻前混合频率里
   * ≥25% 的动作都收）；number：参考答案（outs 为张数，其余为百分数）。
   */
  answer: number[] | number;
  /** 判分与自洽校验用的内部数据（不展示给玩家） */
  meta: Record<string, number | string>;
}

export interface GradeResult {
  correct: boolean;
  /** 0–100 */
  score: number;
  /** 中文讲解，一到三句话，带具体数字 */
  explanation: string;
}

/** 数值题的判分容差：equity ±5 个百分点，pot-odds / mdf-bluff ±1 个百分点，outs 必须精确 */
export const NUM_TOLERANCE: Partial<Record<DrillKind, number>> = {
  equity: 5,
  "pot-odds": 1,
  "mdf-bluff": 1,
};

/** 河牌情境下的候选诈唬手牌（blockers 题选项）就是两张底牌 */
export type HoleCards = [Card, Card];
