// 训练闭环的共享约定（2026-11-15，PLAN 6.7）：T-35 / T-36 / T-37 共用。
// 只能新增字段/导出，不能改已有字段含义。
//
// 闭环：实战或快练的每个 hero 决策 → DecisionLog（评分 + 概念标签）
//       → 能力模型 / 错题本 / 漏洞报告 → 按漏洞出 TrainingSpot 快练 → 再打。
import type { Observation, SeatIndex } from "@pp/engine";
import type { Grade, StrategySource } from "@pp/coach";

export type TurnTopic = "flush" | "brick" | "paired" | "barrel" | "delayed";
export type RiverTopic = "thin" | "catch" | "blocker";
export type Profile = "station" | "nit" | "maniac";
export type LateTopic = TurnTopic | RiverTopic | Profile;

/**
 * 一个可以原样重练的决策点：hero 视角的观测（不含对手底牌和牌堆）。
 * 答案不存，重练时用同一个 advisor 对 obs 重新 advise，保证和实战口径一致。
 */
export interface TrainingSpot {
  /** 稳定 id：实战来源 "hand:<savedAt>:<handId>#<n>"，生成来源 "gen:<种子>:<n>"。 */
  id: string;
  obs: Observation;
  heroSeat: SeatIndex;
  /** hand = 实战里的决策；preflop = 翻前表出题；flop = 翻牌解库出题。 */
  origin: "hand" | "preflop" | "flop" | "turn" | "river" | "exploit";
  topic?: LateTopic;
  /** 概念 id（data/coach/concepts.yaml），用 @pp/coach 的 tagDecision 得到。 */
  conceptIds: string[];
  /** 一行中文描述，如 "BTN 开池 vs BB 跟注 · 翻牌 K72r · 你在 BB"。 */
  label: string;
}

/** 一次 hero 决策的评分记录（实战和快练都写）。 */
export interface DecisionLog {
  /** epoch ms。 */
  at: number;
  /** 实战 = "table"，快练 = "drill"。 */
  kind: "table" | "drill";
  spotId: string;
  street: "preflop" | "flop" | "turn" | "river";
  conceptIds: string[];
  /** 策略来源层；只有 L1/L2/L3 的结果计入漏洞报告的 EV 统计（L4 不当标准答案）。 */
  source: StrategySource;
  grade: Grade;
  /** EV 损失（底池百分比数值，2.5 = 2.5%）；无 EV 时 null。 */
  evLossPotPct: number | null;
  /** EV 损失（bb）；无 EV 时 null。 */
  evLossBb: number | null;
  /** 翻后场景诊断字段；旧日志没有这些字段时按未知处理。 */
  headsUp?: boolean;
  scenarioId?: string;
  libHit?: boolean;
}

/** 漏洞报告的一行：某个概念上累计亏了多少。 */
export interface Leak {
  conceptId: string;
  /** 概念中文名。 */
  name: string;
  /** 统计窗口内该概念的决策数。 */
  decisions: number;
  /** 失误 + 大错的个数。 */
  mistakes: number;
  /** 累计 EV 损失（bb）。 */
  evLostBb: number;
  /** 平均每个决策的 EV 损失（bb）。 */
  avgLossBb: number;
  /** 最近几个出错的局面 id（可直接拿去快练）。 */
  sampleSpotIds: string[];
  /** 传给快练的聚焦概念；一个漏洞桶只保留这一组标签。 */
  conceptIds?: string[];
  /** 上一个同长度窗口的累计亏损（用于趋势文案）。 */
  previousEvLostBb?: number;
  trend?: "better" | "worse" | "same";
}
