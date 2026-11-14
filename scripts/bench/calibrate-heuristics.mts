// L4 启发式 vs 翻牌解库校准（T-31）：
//   ./apps/server/node_modules/.bin/tsx scripts/bench/calibrate-heuristics.mts [选项]
//
// 从 data/solves/lib/<scenario>/<flop>.ppflop 抽决策点（深度 ≤2 的决策树：翻牌根
// 节点 + 各下注回应节点），对每个抽样组合构造 HeuristicInput 跑 suggestActionL4，
// 与解库频率/EV 对比；组合权重 = 该组合沿树走到该节点的 reach。
// 指标：首选动作一致率、频率 L1 距离、「照 L4 打」的 EV 损失（%pot，按范围权重平均）。
//
// 选项：
//   --lib DIR        解库目录（默认 data/solves/lib）
//   --yaml PATH      heuristics.yaml 路径（默认 data/coach/heuristics.yaml）
//   --split S        train | holdout | all（默认 all；留出集 = 排序后 idx%3==1 的翻牌）
//   --scenario ID    只跑一个场景（默认全部 enabled）
//   --combos N       每个决策节点抽样组合数（默认 12）
//   --iters N        equityVsRanges 蒙特卡洛迭代数（默认 3000）
//   --seed N         随机种子（默认 20261114）
//   --max-flops N    每个场景最多用多少个翻牌（默认全部；调试用）
import { readFileSync, readdirSync } from "node:fs";
import { parse as parseYaml } from "../../packages/solver/node_modules/yaml/dist/index.js";
import { parseRange, seededRng, type Card, type WeightedCombo } from "../../packages/evaluator/src/index.ts";
import { parseHeuristicsYaml, parseReasonsYaml } from "../../packages/coach/src/index.ts";
import {
  actionBucketOf,
  evLossVsSolution,
  suggestActionL4,
  type HeuristicInput,
} from "../../packages/coach/src/heuristics.ts";
import { decodeFlopFile, type FlopSolution } from "../../packages/solver/src/solvelib.ts";
import type { NodeStrategy, StrategyAction } from "../../packages/solver/src/index.ts";

// ── 参数 ─────────────────────────────────────────────────────
const args = process.argv.slice(2);
const opt = (name: string, dft: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1]! : dft;
};
const LIB = opt("lib", `${process.cwd()}/data/solves/lib`);
const YAML = opt("yaml", `${process.cwd()}/data/coach/heuristics.yaml`);
const SPLIT = opt("split", "all"); // train | holdout | all
const ONLY_SCENARIO = opt("scenario", "");
const COMBOS_PER_NODE = Number(opt("combos", "12"));
const ITERS = Number(opt("iters", "3000"));
const SEED = Number(opt("seed", "20261114"));
const MAX_FLOPS = Number(opt("max-flops", "0")); // 0 = 全部

const REASONS = parseReasonsYaml(
  readFileSync(`${process.cwd()}/data/coach/reasons.zh.yaml`, "utf8"),
);
const HEURISTICS = parseHeuristicsYaml(readFileSync(YAML, "utf8"));

// ── 场景清单（只取 enabled；范围串转 combo→初始权重）────────────
interface ScenarioDef {
  id: string;
  oopRange: string;
  ipRange: string;
}
const scenariosDoc = parseYaml(
  readFileSync(`${process.cwd()}/data/scenarios/6max-100bb.yaml`, "utf8"),
) as { scenarios: ({ id: string; enabled?: boolean; oopRange: string; ipRange: string } | null)[] };
const scenarios: ScenarioDef[] = scenariosDoc.scenarios
  .filter((s): s is NonNullable<typeof s> => !!s && s.enabled === true)
  .filter((s) => !ONLY_SCENARIO || s.id === ONLY_SCENARIO)
  .map((s) => ({ id: s.id, oopRange: s.oopRange, ipRange: s.ipRange }));

const comboKey = (c1: Card, c2: Card): string => (c1 < c2 ? `${c1}${c2}` : `${c2}${c1}`);

/** 范围串 → comboKey → 初始 reach 权重。 */
const rangeWeightMap = (rangeStr: string): Map<string, number> => {
  const m = new Map<string, number>();
  for (const wc of parseRange(rangeStr)) m.set(comboKey(wc.cards[0], wc.cards[1]), wc.weight);
  return m;
};
const weightsOf = new Map<string, { oop: Map<string, number>; ip: Map<string, number> }>();
for (const s of scenarios) {
  weightsOf.set(s.id, { oop: rangeWeightMap(s.oopRange), ip: rangeWeightMap(s.ipRange) });
}

const handCards = (hand: string): [Card, Card] => {
  const h = hand.split(":")[0]!;
  return [h.slice(0, 2), h.slice(2, 4)] as [Card, Card];
};

// ── 指标累计 ─────────────────────────────────────────────────
interface Acc {
  n: number;
  wsum: number;
  match: number;
  l1: number;
  evLoss: number; // %pot 加权和
  evLossAbs: number;
  blunders: number; // EV 损失 > 5%pot
}
const acc = (): Acc => ({ n: 0, wsum: 0, match: 0, l1: 0, evLoss: 0, evLossAbs: 0, blunders: 0 });
const put = (a: Acc, w: number, m: boolean, l1: number, loss: number) => {
  a.n++;
  a.wsum += w;
  if (m) a.match++;
  a.l1 += l1 * w;
  a.evLoss += loss * w;
  a.evLossAbs += Math.abs(loss) * w;
  if (loss > 5) a.blunders++;
};
const fin = (a: Acc) => ({
  n: a.n,
  matchRate: a.n ? +(a.match / a.n).toFixed(4) : 0,
  meanL1: a.wsum ? +(a.l1 / a.wsum).toFixed(4) : 0,
  evLossPctPot: a.wsum ? +(a.evLoss / a.wsum).toFixed(3) : 0,
  meanAbsLossPctPot: a.wsum ? +(a.evLossAbs / a.wsum).toFixed(3) : 0,
  blunderShare: a.n ? +(a.blunders / a.n).toFixed(4) : 0,
});

interface EvalOut {
  l4Freqs: Map<string, number>;
  fired: string[];
  suggestedBucket: string;
}

let evalCounter = 0;
function evalCombo(
  hs: { hand: string; freqs: number[]; evs: number[]; ev: number },
  node: NodeStrategy,
  villainRange: WeightedCombo[],
  ctx: { pot: number; toCall: number; stack: number; player: "oop" | "ip" },
): { match: boolean; l1: number; lossPct: number; out: EvalOut } | null {
  const hero = handCards(hs.hand);
  if (villainRange.length === 0) return null;
  const input: HeuristicInput = {
    hero,
    board: BOARD,
    villainRanges: [villainRange],
    pot: ctx.pot,
    heroStack: ctx.stack,
    villainStacks: [ctx.stack],
    toCall: ctx.toCall,
    bigBlind: 100,
    position: ctx.player,
    rng: seededRng(SEED + evalCounter * 7919),
    iterations: ITERS,
  };
  evalCounter++;
  const res = suggestActionL4(input, HEURISTICS, REASONS);
  const l4Freqs = new Map(Object.entries(res.freqs));
  const suggestedBucket = actionBucketOf(
    Object.entries(res.freqs).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "fold",
  );
  // solver 频率归桶
  const buckets = new Map<string, number>();
  node.actions!.forEach((a, i) => {
    const b = actionBucketOf(a.kind);
    buckets.set(b, (buckets.get(b) ?? 0) + (hs.freqs[i] ?? 0));
  });
  const solverTop = [...buckets.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "fold";
  const match = solverTop === suggestedBucket;
  let l1 = 0;
  const allKeys = new Set([...buckets.keys(), ...[...l4Freqs.keys()].map(actionBucketOf)]);
  for (const k of allKeys) {
    const sf = buckets.get(k) ?? 0;
    const lf = [...l4Freqs.entries()]
      .filter(([l]) => actionBucketOf(l) === k)
      .reduce((s, [, f]) => s + f, 0);
    l1 += Math.abs(sf - lf);
  }
  const loss = evLossVsSolution(l4Freqs, node.actions!, hs.evs, hs.ev, ctx.pot, ctx.toCall);
  if (loss === null) return null;
  return {
    match,
    l1,
    lossPct: (loss / ctx.pot) * 100,
    out: { l4Freqs, fired: res.firedRules, suggestedBucket },
  };
}

let BOARD: Card[] = [];

// ── 主流程 ───────────────────────────────────────────────────
const byScenario = new Map<string, { train: Acc; holdout: Acc }>();
const byRule = new Map<string, Acc>();
const byFacing = new Map<string, Acc>();
const totalAcc = { train: acc(), holdout: acc() };

for (const sc of scenarios) {
  const dir = `${LIB}/${sc.id}`;
  let flops: string[];
  try {
    flops = readdirSync(dir).filter((f) => f.endsWith(".ppflop")).sort();
  } catch {
    console.error(`skip ${sc.id}: ${dir} 不存在`);
    continue;
  }
  if (MAX_FLOPS > 0) flops = flops.slice(0, MAX_FLOPS);
  const w = weightsOf.get(sc.id)!;
  const sAcc = { train: acc(), holdout: acc() };
  byScenario.set(sc.id, sAcc);

  for (let fi = 0; fi < flops.length; fi++) {
    const split = fi % 3 === 1 ? "holdout" : "train";
    if (SPLIT !== "all" && split !== SPLIT) continue;
    const sol: FlopSolution = await decodeFlopFile(readFileSync(`${dir}/${flops[fi]!}`));
    BOARD = sol.flop;

    // 决策点抽样：深度 ≤2 的整棵决策树（根节点 + 各下注回应节点，含
    // 「OOP 过牌→IP 下注→OOP 回应」这种解库里最常见的面对下注点）。
    // 沿树带 reach：selfReach = 行动方各组合走到该节点的权重（初始范围权重×自己
    // 此前的动作频率）；回应节点的 villain 范围 = 对方 selfReach × 该动作频率。
    interface SampleNode {
      node: NodeStrategy;
      villain: WeightedCombo[];
      reach: Map<string, number>;
      pot: number;
      toCall: number;
    }
    const samples: SampleNode[] = [];
    const root = sol.root;
    if (root.kind !== "decision" || !root.actions || !root.hands) continue;
    const initReach = (
      side: "oop" | "ip",
      hands: (string | { hand: string })[],
    ): Map<string, number> => {
      const m = new Map<string, number>();
      for (const h of hands) {
        const [c1, c2] = handCards(typeof h === "string" ? h : h.hand);
        m.set(comboKey(c1, c2), w[side].get(comboKey(c1, c2)) ?? 1);
      }
      return m;
    };
    const otherSide = root.player === "oop" ? "ip" : "oop";
    const walk = (
      node: NodeStrategy,
      selfReach: Map<string, number>,
      villainReach: Map<string, number>,
      pot: number,
      toCall: number,
      depth: number,
    ) => {
      if (node.kind !== "decision" || !node.actions || !node.hands) return;
      const villain: WeightedCombo[] = (node.player === "oop" ? sol.ipHands : sol.oopHands)
        .map((h) => {
          const [c1, c2] = handCards(typeof h === "string" ? h : h.hand);
          return { cards: [c1, c2] as [Card, Card], weight: villainReach.get(comboKey(c1, c2)) ?? 0 };
        })
        .filter((wc) => wc.weight > 0);
      if (villain.length > 0) samples.push({ node, villain, reach: selfReach, pot, toCall });
      if (depth >= 2) return;
      node.actions.forEach((a: StrategyAction, ai: number) => {
        const child = node.children?.[ai];
        if (!child || child.kind !== "decision") return;
        // 行动方按动作频率收缩后成为子节点的 villain 范围
        const childVillain = new Map<string, number>();
        for (const h of node.hands!) {
          const [c1, c2] = handCards(h.hand);
          const k = comboKey(c1, c2);
          const rw = (selfReach.get(k) ?? 0) * (h.freqs[ai] ?? 0);
          if (rw > 0) childVillain.set(k, rw);
        }
        const amt =
          a.kind === "bet" || a.kind === "raise" || a.kind === "allin" ? (a.amount ?? 0) : 0;
        walk(child, villainReach, childVillain, pot + amt, amt, depth + 1);
      });
    };
    walk(
      root,
      initReach(root.player!, root.hands),
      initReach(otherSide, root.player === "oop" ? sol.ipHands : sol.oopHands),
      sol.pot,
      0,
      0,
    );

    for (const sn of samples) {
      const hands = sn.node.hands!;
      const H = hands.length;
      const n = Math.min(COMBOS_PER_NODE, H);
      const idxs = new Set<number>();
      for (let i = 0; i < n; i++) idxs.add(Math.floor((i * (H - 1)) / Math.max(1, n - 1)));
      const deciderSide = sn.node.player!;
      const facing = sn.toCall > 0 ? "bet" : "none";
      for (const hi of idxs) {
        const hs = hands[hi]!;
        const [c1, c2] = handCards(hs.hand);
        // 组合权重 = 该组合走到本决策点的 reach（初始范围权重 × 自己此前的动作频率）
        const cw = sn.reach.get(comboKey(c1, c2)) ?? 1;
        const r = evalCombo(hs, sn.node, sn.villain, {
          pot: sn.pot,
          toCall: sn.toCall,
          stack: sol.effectiveStack,
          player: deciderSide,
        });
        if (!r) continue;
        put(sAcc[split], cw, r.match, r.l1, r.lossPct);
        put(totalAcc[split], cw, r.match, r.l1, r.lossPct);
        let fa = byFacing.get(facing);
        if (!fa) byFacing.set(facing, (fa = acc()));
        put(fa, cw, r.match, r.l1, r.lossPct);
        for (const rid of r.out.fired) {
          let ra = byRule.get(rid);
          if (!ra) byRule.set(rid, (ra = acc()));
          put(ra, cw, r.match, r.l1, r.lossPct);
        }
      }
    }
  }
  console.error(`done ${sc.id}`);
}

console.log(
  JSON.stringify(
    {
      config: { lib: LIB, yaml: YAML, split: SPLIT, combosPerNode: COMBOS_PER_NODE, iters: ITERS, seed: SEED },
      total: { train: fin(totalAcc.train), holdout: fin(totalAcc.holdout) },
      byFacing: Object.fromEntries([...byFacing.entries()].map(([k, v]) => [k, fin(v)])),
      byScenario: Object.fromEntries(
        [...byScenario.entries()].map(([k, v]) => [k, { train: fin(v.train), holdout: fin(v.holdout) }]),
      ),
      byRule: Object.fromEntries([...byRule.entries()].map(([k, v]) => [k, fin(v)])),
    },
    null,
    2,
  ),
);
