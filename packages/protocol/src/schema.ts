// 联机协议的运行时校验 schema（zod）。客户端↔服务器消息都以这里的 schema 为准；
// 服务器对入站消息做 safeParse，客户端可以用同样的 schema 校验下发消息。
// TS 类型与 @pp/engine / @pp/evaluator 的结构保持一致（Observation 等直接引用引擎类型）。
import { z } from "zod";
import type { Card } from "@pp/evaluator";
import type {
  Action,
  LegalActions,
  Observation,
  PublicEvent,
  Street,
} from "@pp/engine";

export const cardSchema = z
  .string()
  .regex(/^[2-9TJQKA][cdhs]$/, "bad card")
  .transform((s) => s as Card);

export const streetSchema = z.enum(["preflop", "flop", "turn", "river"]);

export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fold") }),
  z.object({ type: z.literal("check") }),
  z.object({ type: z.literal("call") }),
  z.object({ type: z.literal("bet"), to: z.number().int().positive() }),
  z.object({ type: z.literal("raise"), to: z.number().int().positive() }),
]) satisfies z.ZodType<Action>;

export const publicEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hand-start"),
    handId: z.number().int(),
    button: z.number().int(),
    seats: z.array(
      z.object({ seat: z.number().int(), playerId: z.string(), stack: z.number().int() }),
    ),
  }),
  z.object({
    type: z.literal("post-blind"),
    seat: z.number().int(),
    kind: z.enum(["sb", "bb"]),
    amount: z.number().int(),
  }),
  z.object({
    type: z.literal("action"),
    seat: z.number().int(),
    street: streetSchema,
    action: actionSchema,
    committed: z.number().int(),
    allIn: z.boolean(),
  }),
  z.object({
    type: z.literal("board"),
    street: z.enum(["flop", "turn", "river"]),
    cards: z.array(cardSchema),
  }),
  z.object({ type: z.literal("uncalled-return"), seat: z.number().int(), amount: z.number().int() }),
  z.object({ type: z.literal("showdown"), seat: z.number().int(), cards: z.tuple([cardSchema, cardSchema]) }),
  z.object({ type: z.literal("award"), seat: z.number().int(), amount: z.number().int(), potIndex: z.number().int() }),
  z.object({ type: z.literal("hand-end"), handId: z.number().int() }),
]) satisfies z.ZodType<PublicEvent>;

export const legalActionsSchema = z.object({
  seat: z.number().int(),
  canFold: z.boolean(),
  canCheck: z.boolean(),
  callAmount: z.number().int(),
  betRange: z
    .object({ kind: z.enum(["bet", "raise"]), min: z.number().int(), max: z.number().int() })
    .nullable(),
}) satisfies z.ZodType<LegalActions>;

export const observationSchema = z.object({
  handId: z.number().int(),
  seat: z.number().int(),
  holeCards: z.tuple([cardSchema, cardSchema]).nullable(),
  board: z.array(cardSchema),
  street: streetSchema,
  button: z.number().int(),
  smallBlind: z.number().int(),
  bigBlind: z.number().int(),
  seats: z.array(
    z.object({
      seat: z.number().int(),
      playerId: z.string(),
      name: z.string(),
      stack: z.number().int(),
      committedThisStreet: z.number().int(),
      folded: z.boolean(),
      allIn: z.boolean(),
      inHand: z.boolean(),
    }),
  ),
  pot: z.number().int(),
  toAct: z.number().int().nullable(),
  legal: legalActionsSchema.nullable(),
  events: z.array(publicEventSchema),
}) satisfies z.ZodType<Observation>;

/** 座位上的实体类型：真人或 AI 补位 */
export const seatKindSchema = z.enum(["human", "bot"]);

export const seatInfoSchema = z.object({
  seat: z.number().int(),
  playerId: z.string(),
  name: z.string(),
  stack: z.number().int(),
  sittingOut: z.boolean(),
  /** 该座位的真人是否在线（bot 恒为 true） */
  connected: z.boolean(),
  kind: seatKindSchema,
  style: z.string().optional(),
  difficulty: z.string().optional(),
  /** 本手是否拿到牌、是否已弃牌、是否全下、本街已下注（无手牌进行时全为 false/0） */
  inHand: z.boolean(),
  folded: z.boolean(),
  allIn: z.boolean(),
  committedThisStreet: z.number().int(),
});
export type SeatInfo = z.infer<typeof seatInfoSchema>;

export const playerInfoSchema = z.object({
  playerId: z.string(),
  name: z.string(),
  connected: z.boolean(),
  kind: seatKindSchema,
  seat: z.number().int().nullable(),
});
export type PlayerInfo = z.infer<typeof playerInfoSchema>;

export const roomConfigSchema = z.object({
  seats: z.literal(6),
  smallBlind: z.number().int().positive(),
  bigBlind: z.number().int().positive(),
  startStack: z.number().int().positive(),
  actionTimeoutMs: z.number().int().positive(),
  allowRebuy: z.boolean(),
  /** 补码后的筹码上限（<=0 表示不限） */
  maxStack: z.number().int(),
});
export type RoomConfig = z.infer<typeof roomConfigSchema>;

/** 房间快照：只含公开信息，所有人收到同一份 */
export const roomSnapshotSchema = z.object({
  roomId: z.string(),
  status: z.enum(["lobby", "running", "paused"]),
  /** 真人掉线后服务器保留座位的宽限期（毫秒），前端据此显示「重连中 xx 秒」 */
  reconnectGraceMs: z.number().int().positive(),
  hostId: z.string().nullable(),
  config: roomConfigSchema,
  /** 长度 = config.seats；空位为 null */
  seats: z.array(seatInfoSchema.nullable()),
  /** 已加入但未入座的人 */
  unseated: z.array(playerInfoSchema),
  hand: z
    .object({
      handId: z.number().int(),
      street: streetSchema,
      board: z.array(cardSchema),
      pot: z.number().int(),
      toAct: z.number().int().nullable(),
    })
    .nullable(),
});
export type RoomSnapshot = z.infer<typeof roomSnapshotSchema>;

export type { Action, Observation, PublicEvent, Street };
