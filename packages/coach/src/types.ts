// @pp/coach：点评核心（PLAN 6.1B / 6.3 / 7.4 / 7.5）的公开类型。
// 纯逻辑包：只依赖 @pp/engine、@pp/evaluator、@pp/strategy、@pp/solver 的类型与纯函数。
import type { ActionType } from "@pp/engine";

/** 策略来源层（PLAN 7.1）：L1 翻前表 / L2 解库 / L3 实时求解 / L4 启发式。 */
export type StrategySource = "L1" | "L2" | "L3" | "L4";

/** 动作种类。"allin" 在求解器动作和翻前表里是独立动作；引擎里则是 stack 见底的 bet/raise。 */
export type ActionKind = ActionType | "allin";

/**
 * 一个可选动作（含尺度）。
 * `to` 为「加到多少」（本街该玩家的总下注额，同引擎 Action 的语义）；
 * `potPct` 为该下注/加注占当时底池的比例（0.75 = 75% pot），仅 bet/raise/allin 有。
 */
export interface StrategyActionView {
  kind: ActionKind;
  /** 「加到多少」的整数筹码；bet/raise/allin 应给出。 */
  to?: number;
  /** 相对底池的抽象尺度（例如 0.33、0.75）。 */
  potPct?: number;
}

/** 该手牌在某个动作上的频率与 EV。 */
export interface ActionStat {
  action: StrategyActionView;
  /** GTO 频率 0..1；该手牌永远不做这个动作时为 0（可以不列出）。 */
  freq: number;
  /**
   * 该动作的 EV（整数筹码，决策点视角）。L1 翻前表没有 EV → null；
   * L4 启发式没有精确 EV → null。
   */
  ev: number | null;
}

/**
 * 统一的策略视图（PLAN 7.4 的输入）：某个决策点上该手牌各动作的频率与 EV。
 * 由 spotFromPreflop / spotFromNode / spotFromHeuristic 构造。
 */
export interface SpotStrategy {
  source: StrategySource;
  /** 是否带近似（近似翻牌 / 尺度映射 / 启发式），界面需要标注。 */
  approximate: boolean;
  /** 近似说明列表，例如 "已按 33%/75% 尺度近似"、"近似翻牌"、"启发式"。 */
  approximations: string[];
  /** 仅命中固定兜底规则（如翻前 80/15/5），非解库/范围表/具体规则：无真实频率与 EV，评级固定为 ungraded。 */
  fallback?: boolean;
  /** 各可选动作的频率与 EV（未列出的动作 freq 视为 0）。 */
  actions: ActionStat[];
  /** 决策点的底池（整数筹码）；evLossPotPct 换算用。 */
  pot: number;
  /** 大盲注（整数筹码）；evLossBb 换算用。 */
  bigBlind: number;
  /** 翻前表该格与主流解冲突（suspect.json）；评级时上限为 "ok" 并透传到 GradeResult.disputed。 */
  disputed?: boolean;
}

/** 玩家实际采取的动作（engine Action 的宽松版：kind + to）。 */
export interface PlayerAction {
  kind: ActionKind;
  /** bet/raise/allin 的「加到多少」。 */
  to?: number;
}

/**
 * 评级档位（PLAN 6.1B）。"ungraded"：这个决策不评级、不计 EV、不进错题本，
 * 原因见 GradeResult.ungradedReason（2026-12-26 试玩评审 P0-4、P1-6）。
 */
export type Grade = "best" | "ok" | "mistake" | "blunder" | "ungraded";

/** 不评级的原因：off-tree = 全下远超解树里最大尺度；heuristic = 局面不在解库里，只有经验兜底。 */
export type UngradedReason = "off-tree" | "heuristic";

/**
 * grade() 的输出（PLAN 7.4）：
 * evLossPotPct 以「底池百分比数值」表示（2.5 = 2.5% 底池）；
 * 该局面没有 EV 时（L1）两个 EV 损失字段为 null，评级按频率规则给出。
 */
export interface GradeResult {
  /** EV 损失占底池的百分比数值；无 EV 数据时为 null。 */
  evLossPotPct: number | null;
  /** EV 损失折算成 bb；无 EV 数据时为 null。 */
  evLossBb: number | null;
  grade: Grade;
  /** 该点是否为混合策略（≥2 个动作频率 ≥ 混合阈值）。 */
  mixed: boolean;
  /** reasons.zh.yaml 里的模板键。 */
  reasonKey: string;
  /** 渲染模板用的参数。 */
  params: Record<string, string | number>;
  /** 附加说明（尺度映射近似等），界面可单独展示。 */
  notes: string[];
  /** grade 为 "ungraded" 时必有，说明为什么不评级。 */
  ungradedReason?: UngradedReason;
  /** 翻前表这一格的数据和主流解冲突（data/preflop/crosscheck/suspect.json），评级最多到 "ok"。 */
  disputed?: boolean;
}
