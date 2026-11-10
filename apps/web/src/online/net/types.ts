// 连接层对 UI 暴露的唯一视图。UI 不直接碰 WebSocket，只订阅 OnlineView
//（房间快照 + 自己的 Observation + 当前行动者/截止时间 + 连接状态）。
import type { ErrorCode, Observation, RoomSnapshot } from "@pp/protocol";

export type ConnectionStatus = "idle" | "connecting" | "online" | "reconnecting" | "closed";

export interface OnlineTurn {
  seat: number | null;
  /** 剩余行动时限（毫秒，服务器按发出消息时计算） */
  deadlineMs: number | null;
  /** 客户端收到消息的本地时间戳，UI 用它换算倒计时 */
  receivedAt: number;
}

export interface OnlineError {
  code: ErrorCode;
  message: string;
}

export type OnlineFatalKind = "kicked" | "closed" | "not-found";

export interface OnlineFatal {
  kind: OnlineFatalKind;
  message: string;
}

export interface OnlineView {
  status: ConnectionStatus;
  playerId: string | null;
  seat: number | null;
  room: RoomSnapshot | null;
  /** 只包含自己座位的底牌（服务器只发 Observe） */
  obs: Observation | null;
  turn: OnlineTurn | null;
  /** 最近一次服务器错误（座位被占、非法动作等），UI 用 toast 显示 */
  error: OnlineError | null;
  /** 被踢 / 房间关闭 / 房间不存在：不可恢复，显示提示页 */
  fatal: OnlineFatal | null;
  /** join 阶段失败（名字重复、token 失效等），UI 回到输入名字 */
  joinError: string | null;
  reconnectAttempt: number;
  lastMessageAt: number;
}

/** 服务器默认给断线座位保留 60 秒（PLAN 9.2）；快照里没有这个字段，客户端按默认值显示。 */
export const RECONNECT_GRACE_MS = 60_000;

export function initialOnlineView(): OnlineView {
  return {
    status: "idle",
    playerId: null,
    seat: null,
    room: null,
    obs: null,
    turn: null,
    error: null,
    fatal: null,
    joinError: null,
    reconnectAttempt: 0,
    lastMessageAt: 0,
  };
}
