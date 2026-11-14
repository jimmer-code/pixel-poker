// 真实 Node advisor + data/solves/lib 的 GTO 自对弈测量：
//   ./apps/server/node_modules/.bin/tsx scripts/bench/gto-selfplay.mts 200
// 为了让 200 手可重复完成，L3 使用小的实测预算；L1/L2/L3/L4 命中与耗时仍来自真实路径。
import { performance } from "node:perf_hooks";
import { createNodeAdvisor } from "../../packages/advisor/src/index.ts";
import { createGtoBot, runHandsAsync } from "../../packages/bots/src/index.ts";
import { seededRng } from "../../packages/evaluator/src/index.ts";

const nHands = Number(process.argv[2] ?? 20);
const advisor0 = createNodeAdvisor({
  solveLibDir: `${process.cwd()}/data/solves/lib`,
  limits: { solve: { stepBatchIters: 1, turnMsBudget: 120, riverMsBudget: 60, maxIterations: 8 } },
});
const counts = { L1: 0, L2: 0, L3: 0, L4: 0 };
let totalMs = 0;
let solveMs = 0;
const advisor = {
  prewarm: (obs: Parameters<NonNullable<typeof advisor0.prewarm>>[0]) => advisor0.prewarm(obs),
  async advise(obs: Parameters<typeof advisor0.advise>[0], seat?: Parameters<typeof advisor0.advise>[1]) {
    const t0 = performance.now();
    const a = await advisor0.advise(obs, seat);
    const ms = performance.now() - t0;
    const key = a.layer as keyof typeof counts;
    if (key in counts) counts[key]++;
    totalMs += ms;
    solveMs += a.timing.solveMs;
    return a;
  },
};
const bots = Array.from({ length: 6 }, (_, i) => createGtoBot({ advisor, name: `GTO·${i}` }));
const t0 = performance.now();
const result = await runHandsAsync({
  config: { maxSeats: 6, smallBlind: 50, bigBlind: 100 },
  seats: bots.map((bot, seat) => ({ seat, bot, stack: 10_000 })),
  hands: nHands,
  rng: seededRng(20261114),
  rebuy: "top-up-when-busted",
  onHand: (h) => {
    if (h.id % 10 === 0) console.log(`hand=${h.id} advises=${Object.values(counts).reduce((a,b)=>a+b,0)}`);
  },
});
const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(JSON.stringify({
  hands: result.handsPlayed,
  illegalActions: result.illegalActions,
  elapsedMs: +(performance.now() - t0).toFixed(1),
  decisions: total,
  counts,
  shares: Object.fromEntries(Object.entries(counts).map(([k,v]) => [k, total ? +(v/total).toFixed(4) : 0])),
  avgDecisionMs: total ? +(totalMs / total).toFixed(2) : 0,
  avgSolveMs: total ? +(solveMs / total).toFixed(2) : 0,
}, null, 2));
