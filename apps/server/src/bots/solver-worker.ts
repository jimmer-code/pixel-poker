// GTO advisor worker：WASM、解库回放和 L4 计算都在 worker_threads 内执行。
// 主线程只负责把 Observation/Advice 做结构化克隆和调度。
import { parentPort, workerData } from "node:worker_threads";
import { createNodeAdvisor, createNodeSolveLib, type Advisor } from "@pp/advisor";
import type { Observation } from "@pp/engine";

interface AdviseMessage {
  type: "advise";
  id: number;
  roomId: string;
  heroSeat: number;
  observation: Observation;
}

interface PrewarmMessage {
  type: "prewarm";
  roomId: string;
  observation: Observation;
}

interface ReleaseMessage {
  type: "release";
  roomId: string;
}

type WorkerMessage = AdviseMessage | PrewarmMessage | ReleaseMessage;

const port = parentPort;
if (!port) throw new Error("solver worker requires parentPort");

const advisors = new Map<string, Advisor>();
const workerOpts = (workerData ?? {}) as {
  solveLibCacheEntries?: number;
  solveLibCacheBytes?: number;
};
const solveLib = createNodeSolveLib({
  maxEntries: workerOpts.solveLibCacheEntries,
  maxBytes: workerOpts.solveLibCacheBytes,
});
const advisorFor = (roomId: string): Advisor => {
  let advisor = advisors.get(roomId);
  if (!advisor) {
    advisor = createNodeAdvisor({ solveLib });
    advisors.set(roomId, advisor);
  }
  return advisor;
};

const errorText = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}` : String(err);

port.on("message", (message: WorkerMessage) => {
  if (message.type === "release") {
    advisors.get(message.roomId)?.dispose?.();
    advisors.delete(message.roomId);
    return;
  }

  if (message.type === "prewarm") {
    try {
      advisorFor(message.roomId).prewarm(message.observation);
    } catch {
      // 预热是尽力而为；正式 advise 失败时由主线程降级 L4。
    }
    return;
  }

  const advisor = advisorFor(message.roomId);
  void advisor
    .advise(message.observation, message.heroSeat)
    .then((result) => port.postMessage({ type: "result", id: message.id, result }))
    .catch((error: unknown) =>
      port.postMessage({ type: "error", id: message.id, error: errorText(error) }),
    );
});
