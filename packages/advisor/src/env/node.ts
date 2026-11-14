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
import type { Rng } from "@pp/evaluator";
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
  /** L4 权益蒙特卡洛的随机源；缺省 cryptoRng()。基准脚本传 seededRng 保证可复现。 */
  rng?: Rng;
  /** 显式传 null 时关闭实时求解（服务端 off 模式）；默认启用 Node WASM 求解器。 */
  solver?: SolverLike | null;
}

/** Node 端 advisor：本地解库；默认带 WASM 求解器，也可显式关闭实时求解。 */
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
    // 显式传 null 是服务端默认 off 模式：转/河直接走 L4，不初始化 WASM。
    solver:
      opts.solver === undefined
        ? ({ solve, solveSpec, startSession: startSessionSpec } satisfies SolverLike)
        : opts.solver,
    // T-26 实测（M2 Pro 本机）：stepBatchIters=4 的单批同步阻塞 ~155ms、
    // 批间仅 setTimeout(0) 让出 → 求解期间事件循环延迟 p95≈210ms，超「无感知」线。
    // step(1)≈55ms（含收敛检查固定 ~22ms），服务端默认降到 1；浏览器 env 不受影响。
    // 代价：每次 step 都重算收敛，同迭代数下求解墙钟约 +40%。
    limits: { ...opts.limits, solve: { stepBatchIters: 1, ...opts.limits?.solve } },
    rng: opts.rng,
  });
}
