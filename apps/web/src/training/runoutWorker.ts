import type { Card } from "@pp/evaluator";
import type { RunoutInput } from "./runout";
import { solveRunout } from "./runoutSolve";

self.onmessage = async ({ data }: MessageEvent<{ input: RunoutInput; card: Card }>) => {
  try {
    self.postMessage(await solveRunout(data.input, data.card));
  } catch {
    self.postMessage(null);
  }
};
