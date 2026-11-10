// 服务器配置：全部来自环境变量（见 .env.example），测试可用 makeConfig 覆盖。
export interface ServerConfig {
  host: string;
  port: number;
  /** 建房默认行动时限 */
  actionTimeoutMs: number;
  /** 断线后保留座位的宽限 */
  reconnectGraceMs: number;
  /** 所有真人离开后销毁房间的时长 */
  roomIdleMs: number;
  /** 一手结束后自动开下一手的间隔 */
  nextHandDelayMs: number;
  maxRooms: number;
  wsMaxPayload: number;
  /** AI 思考时间倍率：1 = 用 Bot 给的 thinkMs，0 = 立即行动（测试） */
  botThinkScale: number;
}

const num = (v: string | undefined, dflt: number): number => {
  const n = Number(v);
  return v !== undefined && Number.isFinite(n) ? n : dflt;
};

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.PP_HOST ?? "127.0.0.1",
    port: num(env.PP_PORT, 8791),
    actionTimeoutMs: num(env.PP_ACTION_TIMEOUT_MS, 30_000),
    reconnectGraceMs: num(env.PP_RECONNECT_GRACE_MS, 60_000),
    roomIdleMs: num(env.PP_ROOM_IDLE_MS, 30 * 60_000),
    nextHandDelayMs: num(env.PP_NEXT_HAND_DELAY_MS, 3_000),
    maxRooms: num(env.PP_MAX_ROOMS, 200),
    wsMaxPayload: num(env.PP_WS_MAX_PAYLOAD, 16_384),
    botThinkScale: num(env.PP_BOT_THINK_SCALE, 1),
  };
}
