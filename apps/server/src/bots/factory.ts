// 联机 AI 补位工厂：正式 Bot 来自 @pp/bots（novice = NoviceBot，其余 = 风格 Bot，
// gto = createGtoBot + @pp/advisor）。服务端通过 createServerBotRuntime 按房间装配；
// 下面的 createBot 保留给测试/脚本使用。
// 只能看 Observation（PLAN 6.4.1）；Room 只经 Bot 接口调用。
import { createGtoBot, createNoviceBot, createStyleBot, type Bot } from "@pp/bots";
import { createNodeAdvisor, createNodeSolveLib, type Advice, type Advisor } from "@pp/advisor";
import type { BotDifficulty, BotStyle } from "@pp/protocol";
import { SolverWorkerPool } from "./worker";

const NAMES: Record<BotStyle, string> = { novice: "新手", rock: "岩石", maniac: "疯子", fish: "鱼", reg: "老手", gto: "GTO" };

// 兼容旧脚本的默认 advisor；真正的 server runtime 不使用这个共享实例。
let sharedAdvisor: Advisor | null = null;
function gtoAdvisor(): Advisor {
  sharedAdvisor ??= createNodeAdvisor();
  return sharedAdvisor;
}

export function createBot(style: BotStyle, difficulty: BotDifficulty): Bot {
  if (style === "novice") return createNoviceBot({ name: NAMES.novice });
  if (style === "gto") return createGtoBot({ advisor: gtoAdvisor(), name: NAMES.gto });
  return createStyleBot({ persona: style, difficulty, name: NAMES[style] });
}

export interface ServerBotRuntimeOptions {
  solverMode: "off" | "worker";
  solverConcurrency: number;
  solverWorkerMemoryMb: number;
  solverWorkerTimeoutMs: number;
  solveLibCacheEntries?: number;
  solveLibCacheMb?: number;
  onAdvice?: (advice: Advice, elapsedMs: number) => void;
}

export interface ServerBotRuntime {
  createBot(roomId: string, style: BotStyle, difficulty: BotDifficulty): Bot;
  releaseRoom(roomId: string): void;
  close(): Promise<void>;
  readonly rebuilds: number;
}

/** 服务端专用装配：off 每房间一个 solver:null advisor，worker 使用按房间路由的代理。 */
export function createServerBotRuntime(opts: ServerBotRuntimeOptions): ServerBotRuntime {
  const advisors = new Map<string, Advisor>();
  const fallbackAdvisors = new Map<string, Advisor>();
  const solveLib = createNodeSolveLib({
    maxEntries: opts.solveLibCacheEntries,
    maxBytes: (opts.solveLibCacheMb ?? 256) * 1024 * 1024,
  });
  const workers =
    opts.solverMode === "worker"
      ? new SolverWorkerPool({
          workerCount: opts.solverConcurrency,
          memoryMb: opts.solverWorkerMemoryMb,
          timeoutMs: opts.solverWorkerTimeoutMs,
          solveLibCacheEntries: opts.solveLibCacheEntries,
          solveLibCacheBytes: (opts.solveLibCacheMb ?? 256) * 1024 * 1024,
        })
      : null;

  const offAdvisor = (roomId: string): Advisor => {
    let advisor = advisors.get(roomId);
    if (!advisor) {
      advisor = createNodeAdvisor({ solver: null, solveLib });
      advisors.set(roomId, advisor);
    }
    return advisor;
  };
  const fallbackAdvisor = (roomId: string): Advisor => {
    let advisor = fallbackAdvisors.get(roomId);
    if (!advisor) {
      advisor = createNodeAdvisor({ solver: null, solveLib });
      fallbackAdvisors.set(roomId, advisor);
    }
    return advisor;
  };

  return {
    get rebuilds() {
      return workers?.rebuilds ?? 0;
    },
    createBot(roomId, style, difficulty) {
      if (style !== "gto") return createStyleOrNovice(style, difficulty);
      const baseAdvisor =
        workers?.advisor(roomId, () => fallbackAdvisor(roomId)) ?? offAdvisor(roomId);
      const advisor: Advisor = opts.onAdvice
        ? {
            ...baseAdvisor,
            advise: async (obs, seat = obs.seat) => {
              const t0 = performance.now();
              const advice = await baseAdvisor.advise(obs, seat);
              opts.onAdvice!(advice, performance.now() - t0);
              return advice;
            },
          }
        : baseAdvisor;
      return createGtoBot({ advisor, name: NAMES.gto });
    },
    releaseRoom(roomId) {
      advisors.get(roomId)?.dispose?.();
      advisors.delete(roomId);
      fallbackAdvisors.get(roomId)?.dispose?.();
      fallbackAdvisors.delete(roomId);
      workers?.releaseRoom(roomId);
    },
    async close() {
      for (const advisor of advisors.values()) advisor.dispose?.();
      for (const advisor of fallbackAdvisors.values()) advisor.dispose?.();
      advisors.clear();
      fallbackAdvisors.clear();
      if (workers) await workers.close();
    },
  };
}

function createStyleOrNovice(style: BotStyle, difficulty: BotDifficulty): Bot {
  if (style === "novice") return createNoviceBot({ name: NAMES.novice });
  const persona = style === "gto" ? "reg" : style;
  return createStyleBot({ persona, difficulty, name: NAMES[persona] });
}
