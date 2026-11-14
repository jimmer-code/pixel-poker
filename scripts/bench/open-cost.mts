// T-26 辅助：测量开会话（建树）的同步成本 —— medium 转牌 vs default(3bet) 转牌。
import { performance } from "node:perf_hooks";
import { loadBetTree, startSessionSpec } from "../../packages/solver/src/index.ts";
import type { Card } from "../../packages/evaluator/src/index.ts";

const medium = await loadBetTree("medium");
const dflt = await loadBetTree("default");

// srp-btn-vs-bb（medium）；3bet-bb-vs-btn（default）场景口径范围。
const srp = {
  oopRange:
    "22,32s,33,42s,43s,44,53s,54s,55,64s,65s,66,74s:0.75,75s,76s,84s:0.25,85s,86s,87s,95s,96s,97s,98s,A2s,A3o,A3s,A4o,A4s:0.75,A5s,A6o,A6s,A7o:0.25,A7s,A8o,A8s,A9o,A9s,AJo:0.25,ATo,J2s,J3s,J4s,J5s,J6s,J7s,J8s,J9o,J9s,JTo,JTs,K2s,K3s,K4s,K5s,K6o,K6s,K7o,K7s,K8o,K8s,K9o,K9s,KJo,KJs:0.75,KQo,KTo,KTs,Q2s:0.75,Q3s,Q4s:0.5,Q5s,Q6s,Q7s,Q8s,Q9o,Q9s,QJo,QJs,QTo,QTs,T4s,T5s:0.75,T6s,T7s,T8o,T8s,T9s",
  ipRange:
    "22,33,44,55,66,77,87s:0.75,88,97s,98s,99,A2o,A2s,A3o,A3s,A4o,A4s,A5o,A5s,A6o,A6s,A7o,A7s,A8o,A8s,A9o,A9s,AA,AJo,AJs,AKo,AKs,AQo,AQs,ATo,ATs,J5s,J6s,J7s,J8s,J9o,J9s,JJ,JTo,JTs,K2s,K3s,K4s,K5o:0.25,K5s,K6o,K6s,K7o,K7s,K8o,K8s,K9o,K9s,KJo,KJs,KK,KQo,KQs,KTo,KTs,Q2s:0.5,Q3s,Q4s,Q5s,Q6s,Q7s,Q8o:0.5,Q8s,Q9o,Q9s,QJo,QJs,QQ,QTo,QTs,T7s,T8s,T9o,T9s,TT",
};
const tbt = {
  oopRange: "77,88,99,A2o,A4s:0.25,A5o,A7o:0.75,AA,AJo:0.75,AJs,AKo,AKs,AQo,AQs,ATs,JJ,K5o:0.75,KJs:0.25,KK,KQs,Q2s:0.25,Q4s:0.5,QQ,T5s:0.25,T9o,TT",
  ipRange: "33:0.166667,44:0.166667,55,66,77,88,99,A4s:0.25,A5s:0.25,A7s,A8s,A9o,AJs,AJo:0.75,ATo,ATs,JTs,K9s,KQo:0.25,KTs,Q9s:0.25,QJs:0.5,QTs",
};

for (const [name, ranges, tree, board, pot, eff] of [
  ["srp medium turn", srp, medium, ["Ah", "Kd", "2c", "7s"] as Card[], 550, 9750],
  ["3bet default turn", tbt, dflt, ["Ah", "Kd", "2c", "7s"] as Card[], 2850, 8600],
] as const) {
  for (let rep = 0; rep < 2; rep++) {
    const t0 = performance.now();
    const s = await startSessionSpec({
      ...ranges,
      board,
      pot,
      effectiveStack: eff,
      betTree: tree,
      targetExploitabilityPct: 0.5,
      maxIterations: 600,
      expandDepth: 2,
      compression: true,
    });
    const openMs = performance.now() - t0;
    const st0 = performance.now();
    await s.step(1);
    const stepMs = performance.now() - st0;
    const sn0 = performance.now();
    const snap = await s.snapshot();
    const snapMs = performance.now() - sn0;
    s.dispose();
    console.log(
      `${name} rep${rep}: open=${openMs.toFixed(0)}ms step(1)=${stepMs.toFixed(0)}ms ` +
        `snapshot=${snapMs.toFixed(0)}ms memMB=${(snap.memoryBytes / 1048576).toFixed(0)}`,
    );
  }
}
process.exit(0);
