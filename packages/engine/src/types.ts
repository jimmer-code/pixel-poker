// 共享约定（由 Claude 定义）：@pp/engine 的公开类型。T1 实现，字段可以增加，已有字段的名字和含义不要改。
// 所有金额都是整数筹码。所有函数都是纯函数：输入状态不被修改，返回新状态。
import type { Card, EvaluateFn } from "@pp/evaluator";

export type SeatIndex = number; // 0..maxSeats-1
export type Street = "preflop" | "flop" | "turn" | "river";

export interface TableConfig {
  maxSeats: 6 | 9;
  smallBlind: number;
  bigBlind: number;
  /** 摊牌时的牌力函数；默认用 @pp/evaluator 的 evaluate。测试可以注入。 */
  evaluate?: EvaluateFn;
}

export interface SeatState {
  seat: SeatIndex;
  playerId: string;
  name: string;
  stack: number;            // 桌上剩余筹码（不含本街已下注）
  sittingOut: boolean;
}

export type ActionType = "fold" | "check" | "call" | "bet" | "raise";

/** 玩家意图。bet/raise 用 "加到多少"（本街该玩家的总下注额），全下就是 to = 本街已下 + 剩余筹码 */
export type Action =
  | { type: "fold" }
  | { type: "check" }
  | { type: "call" }
  | { type: "bet"; to: number }
  | { type: "raise"; to: number };

export interface LegalActions {
  seat: SeatIndex;
  canFold: boolean;
  canCheck: boolean;
  /** 需要补的额度；0 表示不能跟注（应当过牌） */
  callAmount: number;
  /** 下注或加注时 to 的合法区间；不能下注/加注时为 null。min 可能等于 max（只能全下） */
  betRange: { kind: "bet" | "raise"; min: number; max: number } | null;
}

/** 公开事件：任何人都能看到的信息。底牌只在 showdown 事件里出现，并且只含亮出的牌 */
export type PublicEvent =
  | { type: "hand-start"; handId: number; button: SeatIndex; seats: { seat: SeatIndex; playerId: string; stack: number }[] }
  | { type: "post-blind"; seat: SeatIndex; kind: "sb" | "bb"; amount: number }
  | { type: "action"; seat: SeatIndex; street: Street; action: Action; /** 动作后该座位本街总下注 */ committed: number; allIn: boolean }
  | { type: "board"; street: Exclude<Street, "preflop">; cards: Card[] }
  | { type: "uncalled-return"; seat: SeatIndex; amount: number }
  | { type: "showdown"; seat: SeatIndex; cards: [Card, Card] }
  | { type: "award"; seat: SeatIndex; amount: number; potIndex: number }
  | { type: "hand-end"; handId: number };

/**
 * 给某个座位（真人 UI 或 Bot）看的视图。AI 公平性的核心：
 * 只包含该座位可以合法知道的信息——自己的底牌、公共牌、公开事件。别人的底牌、牌堆一律不在里面。
 */
export interface Observation {
  handId: number;
  seat: SeatIndex;
  holeCards: [Card, Card] | null;
  board: Card[];
  street: Street;
  button: SeatIndex;
  smallBlind: number;
  bigBlind: number;
  seats: { seat: SeatIndex; playerId: string; name: string; stack: number; committedThisStreet: number; folded: boolean; allIn: boolean; inHand: boolean }[];
  pot: number;              // 已入池 + 本街各家已下注
  toAct: SeatIndex | null;
  legal: LegalActions | null; // 仅当轮到该座位时非空
  events: PublicEvent[];    // 本手的公开事件
}
