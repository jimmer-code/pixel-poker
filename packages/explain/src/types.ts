// @pp/explain 共享约定（2026-11-14，T-28/T-29/T-30 共用，只读：不能改已有字段含义，可以新增可选字段）。
// 把 advisor 的 Advice 翻译成「讲解视图」（PLAN 6.5.1–6.5.5）：结论一句话 + 频率条 + 口诀 +
// 推理链 + 账本 + 反事实；每个数字都带「公式 + 代入 + 来源」。UI 只渲染，不自己算任何数字。
import type { ActionKind, Grade, StrategyActionView, StrategySource, UngradedReason } from "@pp/coach";

/** 简明 / 专业（PLAN 6.5.1 全局开关）。 */
export type ExplainMode = "simple" | "pro";

/**
 * 一个可点开的数字（PLAN 6.5.5「每个数字都可以点开看怎么算出来的」）。
 * simple 用自然频数（"10 次里约 3 次"），pro 用百分比一位小数或精确筹码。
 */
export interface NumberRef {
  id: string;
  /** 原始数值（概率 0..1、筹码整数或小数、张数）。 */
  value: number;
  /**
   * prob=概率（simple 自然频数/pro 百分比）；probShort=概率简写（simple "3 次"/pro 百分比，比较式右项用）；
   * chips=筹码；bb=大盲倍数；bb100=每 100 手的 bb 损失；count=张数/次数；potPct=底池百分比数值。
   */
  unit: "prob" | "probShort" | "chips" | "bb" | "bb100" | "count" | "potPct";
  display: { simple: string; pro: string };
  /** 公式（符号形式），例如 "b / (p + 2b)"。 */
  formula?: string;
  /** 代入当前局面后的式子，例如 "150 ÷ (200 + 2×150)"。 */
  substituted?: string;
  /** 来源说明，例如 "@pp/strategy potOdds"、"求解器 L3（可剥削度 0.4%）"、"Leakproof 翻前表"。 */
  source: string;
}

/** 一段文字：纯文本，或引用 numbers 里的一个数字（UI 渲染成可点开的数字），或一个术语（链接手册）。 */
export type TextSeg =
  | { t: "text"; text: string }
  | { t: "num"; id: string }
  | { t: "term"; conceptId: string; text: string };

/** 账本（PLAN 6.5.4 B）：「跟注 10 次」的钱数推演；只算当前这一张牌/这一街，界面要标注口径。 */
export interface Ledger {
  trials: number;
  wins: number;
  losses: number;
  winAmount: number;
  loseAmount: number;
  /** wins×winAmount、losses×loseAmount、两者之差、平均每次。 */
  plus: number;
  minus: number;
  net: number;
  perTrial: number;
  /** 口径说明，例如 "只算河牌这一张，不含后续下注"。 */
  scope: string;
}

/** outs 分组（PLAN 6.5.3）：按用途分组的具体牌，脏 outs 单列。 */
export interface OutsGroup {
  key: string;
  label: string;
  cards: string[];
  dirty: string[];
}

/** 推理链一步的可展开细节。 */
export type StepDetail =
  | { kind: "ledger"; ledger: Ledger }
  | { kind: "outs"; groups: OutsGroup[]; unseen: number }
  | { kind: "text"; text: TextSeg[] };

/** 推理链一步（PLAN 6.5.4 A）：一行话，数字嵌在句子里。 */
export interface ChainStep {
  id: string;
  text: TextSeg[];
  /** 这一步是不是结论步（UI 可加强调）。 */
  verdict?: boolean;
  detail?: StepDetail;
}

/** 频率条的一段。 */
export interface FreqSegment {
  action: StrategyActionView;
  kind: ActionKind;
  /** 按钮/图例文字，例如 "加注到 450"。 */
  label: string;
  freq: number;
  /** 该动作 EV（筹码）；L1/L4 为 null。 */
  ev: number | null;
  /** 同一个 EV 换算成 bb（界面显示用）；L1/L4 为 null。 */
  evBb: number | null;
}

/** 实时 HUD 的讲解视图（explain() 输出）。 */
export interface Explanation {
  /** ① 结论一句话，例如 "跟注为主，偶尔加注，别弃牌。" */
  headline: string;
  /** ① 原因一句话，例如 "15 张 outs 让你的胜算高于需要的胜算。" */
  reason: string;
  freqBar: FreqSegment[];
  /** 是否混合策略（≥2 个动作频率 ≥ grading.yaml 的 mixedMinFreq）。 */
  mixed: boolean;
  /** D 口诀；没有匹配的口诀时省略。 */
  mantra?: { id: string; text: string };
  /** A 推理链；简明模式默认折叠在「为什么 ▸」里（2026-11-14 拍板）。 */
  chain: ChainStep[];
  /** C 反事实，一行。 */
  counterfactual?: TextSeg[];
  /** 本视图里出现的所有数字。 */
  numbers: Record<string, NumberRef>;
  /** 策略来源层与近似说明（UI 显示 L1–L4 角标和「近似」提示）。 */
  source: StrategySource;
  approx: boolean;
  approximations: string[];
  /** 固定兜底局面（非解库/范围表/具体规则）：UI 应隐藏频率条百分比，只显示经验参考。 */
  fallback?: boolean;
  /** 兜底局面的经验参考文案（fallback 为 true 时给出）。 */
  ruleOfThumb?: string;
}

/** 行动后点评卡视图（explainDecision() 输出，PLAN 6.1B）。 */
export interface DecisionReview {
  grade: Grade;
  /** grade 为 "ungraded" 时标明原因（off-tree / heuristic）。 */
  ungradedReason?: UngradedReason;
  /** 混合策略内的动作：损失一律按 0 显示，标「混合，正常」（2026-11-14 拍板）。 */
  mixed: boolean;
  /** 翻前表该格与主流解冲突，评级上限为 ok（GradeResult.disputed）。 */
  disputed?: boolean;
  heroAction: { kind: ActionKind; to?: number; label: string };
  /** GTO 最常选的动作。 */
  bestLabel: string;
  /** 一句话原因（来自 coach reasons 模板）。 */
  reason: TextSeg[];
  /** 单次决策的 EV 损失（bb）；无 EV（L1/L4/ungraded）时为 null；mixed 时为 0。 */
  evLossBb?: NumberRef | null;
  /** EV 损失（每 100 手口径，仅供统计页）；无 EV（L1/L4）时为 null；mixed 时为 0。 */
  evLossBb100: NumberRef | null;
  evLossPotPct: NumberRef | null;
  numbers: Record<string, NumberRef>;
  notes: string[];
}
