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
  // T-31 返工 1：msBudget 放大让 maxIterations 封顶先命中——快照迭代数不再随墙钟
  // 预算波动（tracker 按 budget 等收敛），配合固定种子 rng → 全跑数字完全可复现。
  limits: { solve: { stepBatchIters: 1, turnMsBudget: 30000, riverMsBudget: 30000, maxIterations: 8 } },
  rng: seededRng(20261115),
});
const counts = { L1: 0, L2: 0, L3: 0, L4: 0 };
let totalMs = 0;
let solveMs = 0;
// —— T-31 统计（只加输出，不改行为）——
// 每次决策记录 {handId, seat, street, layer, eventCount, approx}；
// onHand 结算时按 obs.events 前缀位置找回该决策实际采取的动作。
const decisions = [];
const l4ByStreet = { preflop: 0, flop: 0, turn: 0, river: 0 };
const l4Reasons = new Map();
const preflopL4 = { decisions: 0, vpip: 0, raises: 0 };
let handsPreflopRaisesGe4 = 0;
const advisor = {
  prewarm: (obs: Parameters<NonNullable<typeof advisor0.prewarm>>[0]) => advisor0.prewarm(obs),
  async advise(obs: Parameters<typeof advisor0.advise>[0], seat?: Parameters<typeof advisor0.advise>[1]) {
    const t0 = performance.now();
    const a = await advisor0.advise(obs, seat);
    const ms = performance.now() - t0;
    const key = a.layer as keyof typeof counts;
    if (key in counts) counts[key]++;
    if (a.layer === "L4") {
      l4ByStreet[obs.street]++;
      const reason =
        a.approximations.find((s) => s.includes("多人底池")) ??
        a.approximations.find((s) => s.includes("未覆盖")) ??
        a.approximations.find((s) => s.includes("近似")) ??
        "other";
      l4Reasons.set(reason, (l4Reasons.get(reason) ?? 0) + 1);
    }
    decisions.push({
      handId: obs.handId,
      seat: obs.seat,
      street: obs.street,
      layer: a.layer,
      eventCount: obs.events.length,
    });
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
    // —— T-31 统计：把本手记录的决策对应回实际动作 ——
    const acts = h.events.filter((e) => e.type === "action");
    const pfRaises = acts.filter(
      (e) => e.street === "preflop" && (e.action.type === "bet" || e.action.type === "raise"),
    ).length;
    if (pfRaises >= 4) handsPreflopRaisesGe4++;
    for (const d of decisions.splice(0).filter((d) => d.handId === h.id)) {
      if (d.street !== "preflop" || d.layer !== "L4") continue;
      preflopL4.decisions++;
      const ev = h.events.find(
        (e, i) => i >= d.eventCount && e.type === "action" && e.seat === d.seat,
      );
      const t = ev?.type === "action" ? ev.action.type : null;
      if (t === "call" || t === "bet" || t === "raise") preflopL4.vpip++;
      if (t === "bet" || t === "raise") preflopL4.raises++;
    }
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
  l4ByStreet,
  l4Reasons: Object.fromEntries(l4Reasons),
  preflopL4,
  handsPreflopRaisesGe4,
}, null, 2));
