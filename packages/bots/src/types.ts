// 共享约定（由 Claude 定义）：Bot 接口。T-3 实现，已有签名不要改，可以新增。
// AI 公平性（PLAN 6.4.1）：Bot 只能通过 Observation 看世界——拿不到 TableState、牌堆和别人未亮出的底牌。
import type { Action, HandHistory, Observation, PublicEvent, SeatIndex, TableConfig } from "@pp/engine";
import type { Rng } from "@pp/evaluator";

export interface BotDecision {
  action: Action;
  /** 建议的思考时间（毫秒）。由决策难度和角色水平决定（PLAN 6.4.1），模拟器忽略它，UI/联机用它做延迟 */
  thinkMs: number;
}

export interface Bot {
  readonly kind: string;        // 例如 "novice"、"random"、以后的 "gto"、"style:rock"
  readonly name: string;
  /** 轮到自己时调用。obs.legal 一定非空。必须返回合法动作。 */
  decide(obs: Observation, rng: Rng): BotDecision;
  /**
   * 每手结束后调用，传入该座位在本手结束时的 Observation（含摊牌亮出的牌）。
   * Bot 用它更新跨手的记忆（对手建模、tilt 等）。只能用公开信息。
   */
  onHandEnd?(obs: Observation): void;
}

/** 一手牌的公开记录：从某个座位的视角看到的全部事件。统计、对手建模、复盘都基于它 */
export interface PublicHandRecord {
  handId: number;
  button: SeatIndex;
  bigBlind: number;
  events: PublicEvent[];
}

/**
 * 比例统计：同时给出分子（命中次数）和分母（机会数）。
 * 分母为 0（样本期里从没遇到该局面）时 value 为 null，而不是 0。
 */
export interface Ratio {
  num: number;
  den: number;
  value: number | null;
}

/** 单个座位的公开统计（PlayerStats），全部由 PublicEvent 算出，Bot 也可用于对手建模 */
export interface PlayerStats {
  /** 发到牌的手数（出现在 hand-start 名单里） */
  hands: number;
  /** 翻前主动入池率：本手翻前有任一 call/bet/raise 动作即命中；只下盲注、大盲免费过牌不算 */
  vpip: Ratio;
  /** 翻前加注率：本手翻前有任一 raise 动作即命中 */
  pfr: Ratio;
  /** 翻前面对恰好一次加注且还有机会再加注时，执行 3bet 的比例 */
  threeBet: Ratio;
  /** 自己开池（第一手加注）后被对手 3bet 时弃牌的比例 */
  foldToThreeBet: Ratio;
  /** 翻前最后加注者在翻牌圈有机会先下注（前面没人下注）时下注的比例 */
  cbet: Ratio;
  /** 面对翻牌持续下注（cbet）时弃牌的比例 */
  foldToCbet: Ratio;
  /** 激进度：翻后 (bet+raise 次数) / call 次数；没有 call 时 value 为 null */
  af: Ratio;
  /** 看到翻牌的手里走到摊牌的比例 */
  wtsd: Ratio;
  /** 摊牌手里赢钱（至少赢下一个池）的比例 */
  wsd: Ratio;
  /** 每 100 手赢多少大盲：净输赢 = award + uncalled-return − 投入；hands 为 0 时 value 为 null */
  bbPer100: { net: number; value: number | null };
}

/** 模拟桌的一个座位 */
export interface SeatSpec {
  seat: SeatIndex;
  bot: Bot;
  stack: number;
  playerId?: string;
  name?: string;
}

export type RebuyMode = "reset-each-hand" | "top-up-when-busted" | "none";

export interface RunOptions {
  config: TableConfig; // 盲注、座位数
  seats: SeatSpec[];
  hands: number;
  rng: Rng; // 发牌和 Bot 决策共用一个可复现的 Rng 流
  /** 默认 "top-up-when-busted"：筹码归零时补回初始筹码 */
  rebuy?: RebuyMode;
  /** 每手结束回调（完整记录，只给调用方，绝不给 Bot） */
  onHand?: (h: HandHistory) => void;
}

export interface RunResult {
  handsPlayed: number;
  netChips: Record<SeatIndex, number>;
  stats: Record<SeatIndex, PlayerStats>;
  illegalActions: number;
}
