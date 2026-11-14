// Node 运行环境的 advisor 装配（PLAN 7.x）：解库直接读本地文件系统目录，
// L3 转/河用 @pp/solver 的原生 WASM 求解（solve/solveSpec）。
// 解库目录不存在或某张翻牌缺文件时，沿用 advisor 现有降级逻辑：
// 翻牌 L4 启发式、转/河仍走 L3 实时求解（tracker 里 load 失败按「翻牌未求解」处理）。
//
// 注意：本文件不顶层 import node:*，让 @pp/advisor 入口在浏览器打包时仍可加载
// （本模块被 index.ts 再导出，但只在被调用时才碰文件系统）。
import {
  decodeFlopFile,
  loadFlopIndex,
  representativeOf,
  solve,
  solveSpec,
  startSessionSpec,
} from "@pp/solver";
import { createAdvisor } from "../advisor";
import type { TrackLimits } from "../tracker";
import type { Advisor, FlopSolutionHit, SolverLike } from "../types";

export interface NodeAdvisorOptions {
  /**
   * 解库目录（目录下按 `<scenarioId>/<repFlop>.ppflop` 取文件）。
   * 默认仓库 `data/solves/lib`。
   */
  solveLibDir?: string;
  /** 传给 createAdvisor 的限制（内存门禁、场景容差、L3 时间预算等），缺省用内置默认。 */
  limits?: Partial<TrackLimits>;
}

/** Node 端 advisor：本地解库 + WASM 求解器。 */
export function createNodeAdvisor(opts: NodeAdvisorOptions = {}): Advisor {
  // 目录路径懒解析：第一次 load 才算（默认路径需要 fileURLToPath）。
  let dir: string | null = null;
  const dirOf = async (): Promise<string> => {
    if (dir) return dir;
    if (opts.solveLibDir) return (dir = opts.solveLibDir.replace(/\/+$/, ""));
    const { fileURLToPath } = await import("node:url");
    return (dir = fileURLToPath(new URL("../../../../data/solves/lib", import.meta.url)));
  };

  return createAdvisor({
    solveLib: {
      async load(scenarioId, flop): Promise<FlopSolutionHit> {
        await loadFlopIndex();
        const rep = representativeOf(flop);
        const { readFile } = await import("node:fs/promises");
        const bytes = await readFile(
          `${await dirOf()}/${scenarioId}/${rep.flop.join("")}.ppflop`,
        );
        return { exact: rep.exact, flop: rep.flop, solution: await decodeFlopFile(bytes) };
      },
    },
    // 带分步会话：求解按小批迭代、批间让出事件循环，服务端不会被一次求解卡住几秒（T-19）。
    solver: { solve, solveSpec, startSession: startSessionSpec } satisfies SolverLike,
    limits: opts.limits,
  });
}
