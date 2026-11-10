// 联机消息清单：客户端只发「意图」（PLAN 9.2），服务器校验后才改状态；
// 服务器下发房间快照（公开信息）和每个座位自己的 Observation（含自己的底牌）。
import { z } from "zod";
import {
  actionSchema,
  observationSchema,
  roomConfigSchema,
  roomSnapshotSchema,
  seatInfoSchema,
} from "./schema";

export const botStyleSchema = z.enum(["novice", "rock", "maniac", "fish", "reg", "gto"]);
export type BotStyle = z.infer<typeof botStyleSchema>;
export const botDifficultySchema = z.enum(["easy", "normal", "hard"]);
export type BotDifficulty = z.infer<typeof botDifficultySchema>;

const nameSchema = z.string().min(1).max(24);
const seatIndexSchema = z.number().int().min(0).max(8);

// ---------- 客户端 → 服务器 ----------

/** 加入房间：token 为会话 token（断线重连用，存 localStorage）；房主首次加入用建房返回的 hostToken */
export const joinMessage = z.object({
  type: z.literal("join"),
  roomId: z.string().min(1),
  name: nameSchema.optional(),
  token: z.string().min(1).optional(),
});

export const clientMessageSchema = z.discriminatedUnion("type", [
  joinMessage,
  /** 选座并坐下 */
  z.object({ type: z.literal("sit"), seat: seatIndexSchema }),
  /** 离座（让出座位，仍留在房间里） */
  z.object({ type: z.literal("stand") }),
  /** 暂时离席但保留座位（本手结束后生效/立即生效由服务器决定） */
  z.object({ type: z.literal("sitout"), sittingOut: z.boolean() }),
  /** 房主：开始游戏 / 继续 */
  z.object({ type: z.literal("start") }),
  /** 房主：暂停（当前这手打完，不再开新手） */
  z.object({ type: z.literal("pause") }),
  /** 房主：踢人（真人断开会话，bot 直接移除） */
  z.object({ type: z.literal("kick"), seat: seatIndexSchema }),
  /** 房主：加 AI 补位；不指定 seat 则坐第一个空位 */
  z.object({
    type: z.literal("add-bot"),
    seat: seatIndexSchema.optional(),
    style: botStyleSchema.default("novice"),
    difficulty: botDifficultySchema.default("normal"),
  }),
  /** 房主：移除 AI */
  z.object({ type: z.literal("remove-bot"), seat: seatIndexSchema }),
  /** 牌局行动；handId 用于丢掉过期点击 */
  z.object({
    type: z.literal("action"),
    action: actionSchema,
    handId: z.number().int().optional(),
  }),
  /** 补码（房间开启 allowRebuy 时） */
  z.object({ type: z.literal("rebuy"), amount: z.number().int().positive() }),
  /** 心跳 */
  z.object({ type: z.literal("ping"), t: z.number().optional() }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

// ---------- 服务器 → 客户端 ----------

export const errorCodeSchema = z.enum([
  "bad-message",   // 消息无法解析/形状不对
  "bad-token",     // 会话 token 不存在（伪造或已失效）
  "bad-room",      // 房间不存在
  "not-joined",    // 还没 join 就发其他消息
  "name-taken",    // 显示名被占用
  "seat-taken",    // 座位已被占
  "no-seat",       // 不在座位上却做座位相关操作
  "room-full",     // 房间满员（真人玩家数上限）
  "not-host",      // 需要房主权限
  "not-running",   // 需要在进行中的牌局
  "illegal-action",// 引擎拒绝的牌局动作（含非本人回合、金额越界）
  "stale-hand",    // handId 与当前手不一致（过期点击）
  "rebuy-off",     // 房间不允许补码
  "rebuy-cap",     // 补码超过上限
  "internal",      // 服务器内部错误
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const serverMessageSchema = z.discriminatedUnion("type", [
  /** join 成功：下发玩家身份与会话 token（客户端存 localStorage 用于重连） */
  z.object({
    type: z.literal("joined"),
    playerId: z.string(),
    sessionToken: z.string(),
    seat: z.number().int().nullable(),
  }),
  /** 房间快照（公开信息），任何房间级变化后广播 */
  z.object({ type: z.literal("room"), snapshot: roomSnapshotSchema }),
  /** 本座位的 Observation（含自己的底牌）；牌局状态每次变化后只发给该座位 */
  z.object({ type: z.literal("obs"), seat: z.number().int(), observation: observationSchema }),
  /** 轮到谁行动 + 剩余时限（毫秒，从收到消息起算）；牌局结束时 seat=null */
  z.object({
    type: z.literal("turn"),
    seat: z.number().int().nullable(),
    deadlineMs: z.number().int().nullable(),
  }),
  /** 你被房主踢出 */
  z.object({ type: z.literal("kicked"), reason: z.string().optional() }),
  /** 房间已销毁（所有真人长时间离开等） */
  z.object({ type: z.literal("closed"), reason: z.string().optional() }),
  z.object({ type: z.literal("error"), code: errorCodeSchema, message: z.string() }),
  z.object({ type: z.literal("pong"), t: z.number().optional() }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

// ---------- HTTP API ----------

/** POST /api/rooms 请求体。v1 只支持 6 人桌。 */
export const createRoomRequestSchema = z.object({
  seats: z.literal(6),
  smallBlind: z.number().int().positive(),
  bigBlind: z.number().int().positive(),
  startStack: z.number().int().positive(),
  /** 行动时限，默认由服务器配置决定（一般 30s） */
  actionTimeoutMs: z.number().int().min(1000).max(300_000).optional(),
  allowRebuy: z.boolean().default(false),
  /** 补码后筹码上限；省略 = startStack */
  maxStack: z.number().int().positive().optional(),
});
export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;

/** POST /api/rooms 响应 */
export const createRoomResponseSchema = z.object({
  roomId: z.string().min(12),
  hostToken: z.string().min(12),
  config: roomConfigSchema,
});
export type CreateRoomResponse = z.infer<typeof createRoomResponseSchema>;

export { seatInfoSchema };
