// 浏览器 Web Worker 入口：在后台线程里跑 WASM 求解，不阻塞主线程。
// 用法（Vite）：
//   const w = new Worker(new URL("@pp/solver/worker", import.meta.url), { type: "module" });
//   w.postMessage({ input, betTreeYaml? });          // betTreeYaml 可选，预注册下注树
//   w.onmessage = (e) => { e.data.result 或 e.data.error };
import { registerBetTree, solve, type SolveInput, type SolveResult } from "./index";

interface WorkerRequest {
  input: SolveInput;
  /** 可选：下注树 YAML 原文。浏览器里 data/bet-trees 未必随包托管，可让调用方先 fetch 再贴进来。 */
  betTreeYaml?: string;
}

interface WorkerResponse {
  result?: SolveResult;
  error?: string;
}

const scope = globalThis as unknown as {
  onmessage: ((e: { data: WorkerRequest }) => void) | null;
  postMessage: (msg: WorkerResponse) => void;
};

scope.onmessage = async (e) => {
  try {
    if (e.data.betTreeYaml) registerBetTree(e.data.input.betTree, e.data.betTreeYaml);
    scope.postMessage({ result: await solve(e.data.input) });
  } catch (err) {
    scope.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
