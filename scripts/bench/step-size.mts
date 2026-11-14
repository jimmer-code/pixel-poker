// T-26 辅助：同一转牌点比较 step(1)/step(2)/step(4) 的同步耗时，
// 判断 stepBatchIters 调小能否把单批阻塞压进阈值。
import { performance } from "node:perf_hooks";
import { loadBetTree, startSessionSpec } from "../../packages/solver/src/index.ts";
import type { Card } from "../../packages/evaluator/src/index.ts";

const betTree = await loadBetTree("medium");
const spec = {
  oopRange:
    "22,32s,33,42s,43s,44,53s,54s,55,64s,65s,66,74s:0.75,75s,76s,84s:0.25,85s,86s,87s,95s,96s,97s,98s,A2s,A3o,A3s,A4o,A4s:0.75,A5s,A6o,A6s,A7o:0.25,A7s,A8o,A8s,A9o,A9s,AJo:0.25,ATo,J2s,J3s,J4s,J5s,J6s,J7s,J8s,J9o,J9s,JTo,JTs,K2s,K3s,K4s,K5s,K6o,K6s,K7o,K7s,K8o,K8s,K9o,K9s,KJo,KJs:0.75,KQo,KTo,KTs,Q2s:0.75,Q3s,Q4s:0.5,Q5s,Q6s,Q7s,Q8s,Q9o,Q9s,QJo,QJs,QTo,QTs,T4s,T5s:0.75,T6s,T7s,T8o,T8s,T9s",
  ipRange:
    "22,33,44,55,66,77,87s:0.75,88,97s,98s,99,A2o,A2s,A3o,A3s,A4o,A4s,A5o,A5s,A6o,A6s,A7o,A7s,A8o,A8s,A9o,A9s,AA,AJo,AJs,AKo,AKs,AQo,AQs,ATo,ATs,J5s,J6s,J7s,J8s,J9o,J9s,JJ,JTo,JTs,K2s,K3s,K4s,K5o:0.25,K5s,K6o,K6s,K7o,K7s,K8o,K8s,K9o,K9s,KJo,KJs,KK,KQo,KQs,KTo,KTs,Q2s:0.5,Q3s,Q4s,Q5s,Q6s,Q7s,Q8o:0.5,Q8s,Q9o,Q9s,QJo,QJs,QQ,QTo,QTs,T7s,T8s,T9o,T9s,TT",
  board: ["Ah", "Kd", "2c", "7s"] as Card[],
  pot: 550,
  effectiveStack: 9750,
  betTree,
  targetExploitabilityPct: 0.5,
  maxIterations: 600,
  expandDepth: 2,
  compression: true,
};

for (const batch of [1, 2, 4]) {
  const s = await startSessionSpec(spec);
  const ts: number[] = [];
  for (let i = 0; i < 12; i++) {
    const t0 = performance.now();
    const st = await s.step(batch);
    ts.push(performance.now() - t0);
    if (st.converged) break;
  }
  s.dispose();
  console.log(`step(${batch}): ${ts.map((x) => x.toFixed(0)).join(",")}`);
}
process.exit(0);
