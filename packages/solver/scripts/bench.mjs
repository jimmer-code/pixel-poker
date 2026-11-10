// Node 侧 WASM 基准（手动跑，不进 pnpm check）：典型河牌 + 宽范围转牌。
//   node packages/solver/scripts/bench.mjs
import { loadBetTree, solveSpec } from "../src/index.ts";

const RIVER = {
  oopRange: "66+,A8s+,A5s-A4s,AJo+,K9s+,KQo,QTs+,JTs,96s+,85s+,75s+,65s,54s",
  ipRange: "QQ-22,AQs-A2s,ATo+,K5s+,KJo+,Q8s+,J8s+,T7s+,96s+,86s+,75s+,64s+,53s+",
  board: ["Td", "9d", "6h", "Qc", "2s"],
  pot: 200,
  effectiveStack: 900,
  targetExploitabilityPct: 0.5,
  maxIterations: 2000,
};

const TURN_WIDE = {
  oopRange:
    "99-22,AJs-A2s,KJs-K2s,Q2s+,J4s+,T6s+,95s+,85s+,74s+,63s+,53s+,43s,AJo-A2o,K7o+,Q8o+,J8o+,T8o+,98o",
  ipRange: "22+,A2s+,K2s+,Q4s+,J6s+,T6s+,96s+,85s+,75s+,64s+,54s,A2o+,K8o+,Q9o+,J9o+,T9o",
  board: ["Td", "9d", "6h", "Qc"],
  pot: 200,
  effectiveStack: 900,
  targetExploitabilityPct: 0.5,
  maxIterations: 2000,
};

const tree = await loadBetTree("default");
for (const [name, base] of [
  ["river-medium", RIVER],
  ["turn-wide", TURN_WIDE],
]) {
  const res = await solveSpec({ ...base, betTree: tree });
  console.log(
    `${name}: ms=${res.ms.toFixed(0)} iters=${res.iterations} ` +
      `expl=${res.exploitabilityPct.toFixed(3)}%pot mem=${(res.memoryBytes / 1048576).toFixed(1)}MB`,
  );
}
