// 共享约定（由 Claude 定义）：Bot 接口。T-3 实现，已有签名不要改，可以新增。
// AI 公平性（PLAN 6.4.1）：Bot 只能通过 Observation 看世界——拿不到 TableState、牌堆和别人未亮出的底牌。
import type { Action, Observation, PublicEvent, SeatIndex } from "@pp/engine";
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
