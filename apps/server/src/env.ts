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
  /**
   * 异步 Bot（GTO）单次决策的等待上限（毫秒）：超时就用同步 decide() 兜底，
   * 绝不卡住牌桌。同步 Bot 不受此限。
   */
  botThinkLimitMs: number;
  /**
   * 进程内同时在跑的异步 Bot 决策数上限（GTO 的 L3 求解是 CPU 密集 WASM，
   * 小机器上只能串行；排队等槽由 botThinkLimitMs 兜底）。
   */
  solverConcurrency: number;
  /** 服务端实时求解模式：默认 off，符合 PLAN 9.3；worker 才会把 L3 放入 worker_threads。 */
  serverSolver: "off" | "worker";
  /** 每个 solver worker 的 V8 老生代内存上限（MB）。 */
  solverWorkerMemoryMb: number;
  /** worker 单次 advisor 请求的超时（毫秒），超时该次决策降级 L4。 */
  solverWorkerTimeoutMs: number;
  /** 服务端共享翻牌解库 LRU 条目上限。 */
  solveLibCacheEntries: number;
  /** 服务端共享翻牌解库 LRU 估算内存上限（MB）。 */
  solveLibCacheMb: number;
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
    botThinkLimitMs: num(env.PP_BOT_THINK_LIMIT_MS, 8_000),
    solverConcurrency: num(env.PP_SOLVER_CONCURRENCY, 1),
    serverSolver: env.PP_SERVER_SOLVER === "worker" ? "worker" : "off",
    solverWorkerMemoryMb: Math.max(64, num(env.PP_SOLVER_WORKER_MEMORY_MB, 512)),
    solverWorkerTimeoutMs: Math.max(1, num(env.PP_SOLVER_WORKER_TIMEOUT_MS, 8_000)),
    solveLibCacheEntries: Math.max(1, Math.floor(num(env.PP_SOLVE_LIB_CACHE_ENTRIES, 32))),
    solveLibCacheMb: Math.max(16, num(env.PP_SOLVE_LIB_CACHE_MB, 256)),
  };
}
