// 浏览器运行环境的 advisor 装配（PLAN 7.x）：解库经 fetch 按 URL 取 .ppflop
// 静态文件（应用自行托管），L3 转/河用 WASM 求解——优先放进 @pp/solver/worker
// 的 Web Worker 里跑不阻塞主线程，Worker 不可用时退回主线程内联求解。
//
// 配套约定（沿用 @pp/solver 现有模式）：
// - 翻牌代表索引 loadFlopIndex() 在浏览器里 fetch data/flops/index.json
//   （相对 @pp/solver 模块 URL），应用需托管该 data 目录；
// - Worker 里 loadBetTree 同样 fetch data/bet-trees/<name>.yaml；
// - 缺某个翻牌文件（404）时沿用 advisor 降级逻辑：翻牌 L4、转/河 L3。
import { tr } from "@pp/i18n";
import {
  decodeFlopFile,
  loadFlopIndex,
  representativeOf,
  solve,
  solveSpec,
  type SolveInput,
  type SolveResult,
} from "@pp/solver";
import { createAdvisor } from "../advisor";
import type { TrackLimits } from "../tracker";
import type { Advisor, FlopSolutionHit, SolverLike } from "../types";

export interface BrowserAdvisorOptions {
  /** 解库 URL 前缀：该目录下按 `<scenarioId>/<repFlop>.ppflop` 取文件。 */
  solveLibBaseUrl: string;
  /**
   * 优先用 Web Worker 跑 L3 求解（默认 true）。Worker 构造失败或不存在时
   * 退回主线程内联 WASM 求解。
   */
  worker?: boolean;
  /** 传给 createAdvisor 的限制（内存门禁、场景容差、L3 时间预算等）。 */
  limits?: Partial<TrackLimits>;
}

interface WorkerLike {
  postMessage(msg: unknown): void;
  onmessage: ((e: { data: { result?: SolveResult; error?: string } }) => void) | null;
}

/** @pp/solver/worker 的 Worker 封装；协议无请求 id，串行调用保证一一对应。 */
function makeWorkerSolver(): SolverLike | null {
  const W = (
    globalThis as { Worker?: new (url: URL, opts?: { type?: string }) => WorkerLike }
  ).Worker;
  if (!W) return null;
  let worker: WorkerLike;
  try {
    // 相对路径指向 @pp/solver/worker（packages/solver/src/worker.ts），
    // 让 Vite 等打包器把它编成独立的 worker 入口。
    worker = new W(new URL("../../solver/src/worker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
  let chain: Promise<unknown> = Promise.resolve();
  const call = (input: SolveInput): Promise<SolveResult> => {
    const p = chain.then(
      () =>
        new Promise<SolveResult>((res, rej) => {
          worker.onmessage = (e) => {
            if (e.data.error) rej(new Error(e.data.error));
            else if (e.data.result) res(e.data.result);
            else rej(new Error(tr("solver worker returned an empty message", "solver worker 返回了空消息")));
          };
          worker.postMessage({ input });
        }),
    );
    chain = p.catch(() => {});
    return p;
  };
  return { solve: (input) => call(input) };
}

/** 浏览器端 advisor：fetch 解库 + Worker/内联 WASM 求解。 */
export function createBrowserAdvisor(opts: BrowserAdvisorOptions): Advisor {
  const base = opts.solveLibBaseUrl.replace(/\/+$/, "");
  const wantWorker = opts.worker ?? true;
  const solver: SolverLike | null = (wantWorker ? makeWorkerSolver() : null) ?? {
    solve,
    solveSpec,
  };

  return createAdvisor({
    solveLib: {
      async load(scenarioId, flop): Promise<FlopSolutionHit> {
        await loadFlopIndex();
        const rep = representativeOf(flop);
        const res = await fetch(`${base}/${scenarioId}/${rep.flop.join("")}.ppflop`);
        if (!res.ok) {
          throw new Error(
            tr(
              `Missing solver file ${scenarioId}/${rep.flop.join("")}.ppflop: HTTP ${res.status}`,
              `解库文件缺失 ${scenarioId}/${rep.flop.join("")}.ppflop: HTTP ${res.status}`,
            ),
          );
        }
        const solution = await decodeFlopFile(new Uint8Array(await res.arrayBuffer()));
        return { exact: rep.exact, flop: rep.flop, solution };
      },
    },
    solver,
    limits: opts.limits,
  });
}
