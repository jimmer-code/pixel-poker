// 生成原型的固定数据：fixtures.json。
// 全部数字由现有包算出：
//   - 底池赔率 / outs 胜率 / EV / MDF 等公式来自 @pp/strategy（PLAN 附录 A）
//   - 胜率、牌力、组合数来自 @pp/evaluator
//   - 局面 A（转牌）与局面 C（河牌）的策略/EV 来自 @pp/solver 的 WASM solve()
// 运行（需要先 bash solver/build.sh 生成 WASM 产物）：
//   pnpm --filter web gen:prototypes
// 生成结果提交进仓库；原型页面运行时只读 JSON，不跑求解器。

import { writeFileSync } from "node:fs";
import {
  HAND_CLASSES,
  combosOf,
  describeHand,
  equityVsRanges,
  handClassOf,
  rankIndex,
  seededRng,
  type Card,
  type HandClass,
  type WeightedCombo,
} from "@pp/evaluator";
import { getPreflopTable, potOdds, outsEquityOne, ruleOf24, evCall, mdf, alpha } from "@pp/strategy";
import type { PreflopActionName, PreflopTable } from "@pp/strategy";
import { registerBetTree, solve } from "@pp/solver";
import type { BetTreeName, NodeStrategy, SolveResult } from "@pp/solver";
import type {
  ActionDef,
  ActionKind,
  ClassAgg,
  DecisionPoint,
  EquityDist,
  FixtureA,
  FixtureB,
  FixtureC,
  Fixtures,
  HeroFreq,
  Mix,
  RangeSnapshot,
  ReplayFixture,
  SolverHand,
  SolverNode,
  TierAgg,
} from "../types";

const BB = 20;
const A_HERO: [Card, Card] = ["Kd", "8d"];
const A_BOARD: Card[] = ["Td", "9d", "6h", "Qc"];
const RIVER_CARD: Card = "2s";
const A_POT = 200;
const A_BET = 150;
const A_STACK = 1550;
const RIVER_POT = 500;
const RIVER_STACK = 1400;

const rng = seededRng(20261110);

// ───────────────────────── 翻前范围 ─────────────────────────

const btnRfi = getPreflopTable({ kind: "rfi", hero: "BTN" });
const bbVsBtn = getPreflopTable({ kind: "vs-rfi", hero: "BB", opener: "BTN" });
if (!btnRfi || !bbVsBtn) throw new Error("缺少 Leakproof 翻前表 rfi-BTN / vs-rfi-BB-vs-BTN");

function rangeWeight(table: PreflopTable, hc: HandClass, actions: PreflopActionName[]): number {
  const reach = table.reach?.[hc] ?? 1;
  let w = 0;
  for (const a of actions) w += table.strategy[hc]?.[a] ?? 0;
  return reach * w;
}

/** PioSOLVER 范围字符串；权重为 1 时省略，保持可读。 */
function solverRange(table: PreflopTable, actions: PreflopActionName[]): string {
  const parts: string[] = [];
  for (const hc of HAND_CLASSES) {
    const w = rangeWeight(table, hc, actions);
    if (w <= 1e-4) continue;
    parts.push(w >= 0.9995 ? hc : `${hc}:${w.toFixed(4)}`);
  }
  return parts.join(",");
}

function weightedRange(table: PreflopTable, actions: PreflopActionName[]): WeightedCombo[] {
  const out: WeightedCombo[] = [];
  for (const hc of HAND_CLASSES) {
    const w = rangeWeight(table, hc, actions);
    if (w <= 1e-6) continue;
    for (const cards of combosOf(hc)) out.push({ cards, weight: w });
  }
  return out;
}

const ALL_COMBOS: WeightedCombo[] = HAND_CLASSES.flatMap((hc) =>
  combosOf(hc).map((cards) => ({ cards, weight: 1 })),
);

/** 169 个类别对随机手牌的翻前胜率（@pp/evaluator，固定种子）。用于把范围归成强度档。 */
const PREFLOP_EQUITY = new Map<HandClass, number>();
for (const hc of HAND_CLASSES) {
  const combo = combosOf(hc)[0]!;
  PREFLOP_EQUITY.set(hc, equityVsRanges(combo, [ALL_COMBOS], [], { rng, iterations: 3000 }).equity[0]!);
}


// ───────────────────────── 求解器 ─────────────────────────

const TREE_YAML = `# 原型用下注树：转牌 75%，河牌 75% / 全下，加注 3 倍
flop:
  bet: "75%"
  raise: "3x"
turn:
  bet: "75%"
  raise: "3x"
river:
  bet: "75%, a"
  raise: "3x"
addAllinThreshold: 1.5
forceAllinThreshold: 0.15
mergingThreshold: 0.1
`;
registerBetTree("t12-tree", TREE_YAML);
const TREE = "t12-tree" as unknown as BetTreeName;

function toActionDef(a: { kind: string; amount?: number }): ActionDef {
  const kind = a.kind as ActionKind;
  return a.amount === undefined ? { kind } : { kind, amount: a.amount };
}

function aggregateNode(node: NodeStrategy): SolverNode {
  const actions = (node.actions ?? []).map(toActionDef);
  const acc = new Map<string, { freqs: number[]; evs: number[]; n: number; ev: number }>();
  const hands: SolverHand[] = [];
  for (const h of node.hands ?? []) {
    const c1 = h.hand.slice(0, 2) as Card;
    const c2 = h.hand.slice(2, 4) as Card;
    const cls = handClassOf(c1, c2);
    hands.push({ hand: h.hand, cls, freqs: h.freqs, evs: h.evs, ev: h.ev });
    const cur = acc.get(cls) ?? { freqs: actions.map(() => 0), evs: actions.map(() => 0), n: 0, ev: 0 };
    for (let i = 0; i < actions.length; i++) {
      cur.freqs[i] = (cur.freqs[i] ?? 0) + (h.freqs[i] ?? 0);
      cur.evs[i] = (cur.evs[i] ?? 0) + (h.evs[i] ?? 0);
    }
    cur.n += 1;
    cur.ev += h.ev;
    acc.set(cls, cur);
  }
  const classes: Record<string, ClassAgg> = {};
  for (const [cls, v] of acc) {
    classes[cls] = {
      combos: v.n,
      freqs: v.freqs.map((x) => x / v.n),
      evs: v.evs.map((x) => x / v.n),
      ev: v.ev / v.n,
    };
  }
  return { player: node.player ?? "oop", actions, hands, classes };
}

/** HUD / 点评卡用具体组合（K♦8♦），不能用类别平均：同花听牌的花色会改变策略。 */
function comboFreqsFor(node: SolverNode, hand = "Kd8d"): HeroFreq[] {
  const normalized = hand.slice(0, 2) + hand.slice(2, 4);
  const reversed = hand.slice(2, 4) + hand.slice(0, 2);
  const h = node.hands.find((x) => x.hand === normalized || x.hand === reversed);
  if (!h) return [];
  return node.actions.map((a, i) => ({
    kind: a.kind,
    ...(a.amount === undefined ? {} : { amount: a.amount }),
    freq: h.freqs[i] ?? 0,
    ev: h.evs[i] ?? 0,
  }));
}

function findAction(node: SolverNode | NodeStrategy, kind: ActionKind, amount?: number): number {
  const actions = (node.actions ?? []) as { kind: string; amount?: number }[];
  return actions.findIndex((a) => a.kind === kind && (amount === undefined || a.amount === amount));
}

function childAt(node: NodeStrategy, index: number): NodeStrategy {
  const child = node.children?.[index];
  if (!child) throw new Error(`solver 结果缺少第 ${index} 个子节点`);
  return child;
}

// ───────────────────────── 通用：EV / 评级 / 组合 ─────────────────────────

function pctLoss(evLoss: number, pot: number): number {
  return evLoss / pot;
}

function rate(evLoss: number, pot: number, chosenFreq: number): "最佳" | "可接受" | "失误" | "大错" {
  if (chosenFreq >= 0.05 || evLoss <= 0.01) return "最佳";
  const p = pctLoss(evLoss, pot);
  if (p < 0.02) return "可接受";
  if (p <= 0.08) return "失误";
  return "大错";
}

function isMixed(freqs: number[]): boolean {
  const used = freqs.filter((f) => f >= 0.05);
  return used.length >= 2;
}

function bestEv(evs: number[]): number {
  return evs.reduce((m, x) => Math.max(m, x), Number.NEGATIVE_INFINITY);
}

// ───────────────────────── 档位 ─────────────────────────

interface RangeEntry {
  cards: [Card, Card];
  weight: number;
  freqs: number[];
  ev?: number;
  tier?: { key: string; label: string };
}

const TIER_ORDER = ["nuts", "strong", "medium", "draw", "air"] as const;
const TIER_LABEL: Record<string, string> = {
  nuts: "超强牌",
  strong: "强牌",
  medium: "中等牌",
  draw: "听牌",
  air: "空气",
};

function hasFlushDraw(cards: readonly Card[]): boolean {
  const counts: Record<string, number> = {};
  for (const c of cards) counts[c[1]!] = (counts[c[1]!] ?? 0) + 1;
  return Object.values(counts).some((n) => n >= 4);
}

function hasStraightDraw(cards: readonly Card[]): boolean {
  const ranks = new Set(cards.map((c) => rankIndex(c)));
  for (let start = 0; start <= 8; start++) {
    let n = 0;
    for (let r = start; r < start + 5; r++) if (ranks.has(r)) n++;
    if (n === 4) return true;
  }
  // A2345 轮子
  let wheel = 0;
  for (const r of [12, 0, 1, 2, 3]) if (ranks.has(r)) wheel++;
  return wheel === 4;
}

function boardTier(hole: readonly [Card, Card], board: readonly Card[]): { key: string; label: string } {
  const cards = [...hole, ...board];
  const category = describeHand(cards).category;
  if (category === "straight-flush" || category === "quads" || category === "full-house" || category === "flush" || category === "straight") {
    return { key: "nuts", label: TIER_LABEL.nuts! };
  }
  if (category === "trips" || category === "two-pair") {
    return { key: "strong", label: TIER_LABEL.strong! };
  }
  if (category === "pair") return { key: "medium", label: TIER_LABEL.medium! };
  if (board.length < 5 && (hasFlushDraw(cards) || hasStraightDraw(cards))) {
    return { key: "draw", label: TIER_LABEL.draw! };
  }
  return { key: "air", label: TIER_LABEL.air! };
}

const PREFLOP_TIER_MIN: { key: string; label: string; min: number }[] = [
  { key: "nuts", label: "超强（≥67%）", min: 0.67 },
  { key: "strong", label: "强（60–67%）", min: 0.6 },
  { key: "medium", label: "中等（53–60%）", min: 0.53 },
  { key: "draw", label: "边缘（46–53%）", min: 0.46 },
  { key: "air", label: "弱（<46%）", min: 0 },
];

function preflopTier(equity: number): { key: string; label: string } {
  for (const t of PREFLOP_TIER_MIN) if (equity >= t.min) return { key: t.key, label: t.label };
  return { key: "air", label: "弱（<46%）" };
}

function buildTiers(entries: readonly RangeEntry[], actions: ActionDef[], board: readonly Card[] | null): TierAgg[] {
  const buckets = new Map<string, { combos: number; classes: Set<string>; mix: number[] }>();
  const order = board ? TIER_ORDER : (TIER_ORDER.map((k) => k));
  for (const e of entries) {
    const tier = e.tier ?? boardTier(e.cards, board ?? []);
    const b = buckets.get(tier.key) ?? { combos: 0, classes: new Set<string>(), mix: actions.map(() => 0) };
    b.combos += e.weight;
    b.classes.add(handClassOf(e.cards[0], e.cards[1]));
    for (let i = 0; i < actions.length; i++) b.mix[i] = (b.mix[i] ?? 0) + e.weight * (e.freqs[i] ?? 0);
    buckets.set(tier.key, b);
  }
  const out: TierAgg[] = [];
  for (const key of order) {
    const b = buckets.get(key);
    if (!b || b.combos <= 1e-9) continue;
    const mix: Mix = {};
    for (let i = 0; i < actions.length; i++) {
      mix[actions[i]!.kind] = (b.mix[i] ?? 0) / b.combos;
    }
    const label = board ? TIER_LABEL[key]! : PREFLOP_TIER_MIN.find((t) => t.key === key)!.label;
    out.push({ key, label, combos: b.combos, classes: b.classes.size, mix });
  }
  return out;
}

function nodeEntries(node: SolverNode, weights: number[] | null, board: Card[]): RangeEntry[] {
  return node.hands.map((h, i) => ({
    cards: [h.hand.slice(0, 2) as Card, h.hand.slice(2, 4) as Card],
    weight: weights ? (weights[i] ?? 0) : 1,
    freqs: h.freqs,
    ev: h.ev,
    tier: boardTier([h.hand.slice(0, 2) as Card, h.hand.slice(2, 4) as Card], board),
  }));
}

// ───────────────────────── 胜率分布 ─────────────────────────

function cumulative(range: readonly WeightedCombo[]): { list: WeightedCombo[]; cum: number[]; total: number } {
  const list = range.filter((c) => c.weight > 0);
  const cum: number[] = [];
  let total = 0;
  for (const c of list) {
    total += c.weight;
    cum.push(total);
  }
  return { list, cum, total };
}

function pickWeighted(rngNext: () => number, c: { list: WeightedCombo[]; cum: number[]; total: number }): WeightedCombo {
  const x = rngNext() * c.total;
  let lo = 0;
  let hi = c.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((c.cum[mid] ?? 0) < x) lo = mid + 1;
    else hi = mid;
  }
  return c.list[lo]!;
}

function conflicts(a: readonly Card[], b: readonly Card[]): boolean {
  return a.some((c) => b.includes(c));
}

/**
 * 权益分布：对 A 范围里的每一手牌，算出它对 B 范围的胜率，再按组合权重放进 20 个桶。
 * 不是「每个样本赢/输」，而是「范围内每手牌的权益分布」——这样专业模式才能看出
 * 范围里有多少手牌领先、多少手牌听牌/落后。
 */
function sampleEquity(
  rangeA: readonly WeightedCombo[],
  rangeB: readonly WeightedCombo[],
  board: readonly Card[],
  iterationsPerHand: number,
  seed: number,
  labelA: string,
  labelB: string,
): EquityDist {
  const bins = new Array<number>(20).fill(0);
  const villains = rangeB.filter((c) => c.weight > 0);
  let weighted = 0;
  let totalWeight = 0;
  let evaluated = 0;
  for (let i = 0; i < rangeA.length; i++) {
    const combo = rangeA[i]!;
    if (combo.weight <= 0) continue;
    if (combo.cards.some((c) => board.includes(c))) continue;
    const res = equityVsRanges(combo.cards, [villains], board, {
      rng: seededRng(seed + i * 7919),
      iterations: iterationsPerHand,
      exactWhenUnder: 0,
    });
    const eq = res.equity[0]!;
    const idx = Math.min(19, Math.floor(eq * 20));
    bins[idx] = (bins[idx] ?? 0) + combo.weight;
    weighted += eq * combo.weight;
    totalWeight += combo.weight;
    evaluated += iterationsPerHand;
  }
  return {
    bins,
    mean: totalWeight > 0 ? weighted / totalWeight : 0,
    samples: evaluated,
    labelA,
    labelB,
    method: `对 ${labelA} 里的每个组合，各抽 ${iterationsPerHand} 次发完剩余公共牌，用 @pp/evaluator 算对 ${labelB} 的胜率，再按组合权重汇总成 20 个 5% 宽的桶。`,
  };
}

// ───────────────────────── 局面 A ─────────────────────────

function buildOuts(): {
  total: number;
  clean: number;
  dirty: number;
  groups: FixtureA["outGroups"];
  grid: FixtureA["outsGrid"];
} {
  const known = new Set<Card>([...A_HERO, ...A_BOARD]);
  const allSuits: Record<string, string[]> = { c: [], d: [], h: [], s: [] };
  for (const hc of HAND_CLASSES) {
    for (const [a, b] of combosOf(hc)) {
      if (known.has(a) || known.has(b)) continue;
      for (const c of [a, b]) {
        const suit = c[1]!;
        if (!allSuits[suit]!.includes(c)) allSuits[suit]!.push(c);
      }
    }
  }
  const RANK_ORDER = "AKQJT98765432";
  const byRank = (a: string, b: string): number => RANK_ORDER.indexOf(a[0]!) - RANK_ORDER.indexOf(b[0]!);
  const diamonds = (allSuits.d ?? []).filter((c) => !known.has(c as Card)).sort(byRank);
  const dirty = ["Qd", "6d"];
  const straight: string[] = [];
  for (const r of ["J", "7"]) {
    for (const s of ["c", "h", "s"]) {
      const c = `${r}${s}`;
      if (!known.has(c as Card)) straight.push(c);
    }
  }
  straight.sort(byRank);
  const groups: FixtureA["outGroups"] = [
    { key: "flush", label: "方块 → 同花", cards: diamonds, dirty },
    { key: "straight", label: "J、7 → 顺子", cards: straight, dirty: [] },
  ];
  const outCards = [...diamonds, ...straight];
  return {
    total: outCards.length,
    clean: outCards.length - dirty.length,
    dirty: dirty.length,
    groups,
    grid: { known: [...known], out: outCards, dirty },
  };
}

const outsData = buildOuts();
const equityOuts = outsEquityOne(outsData.total, 46);
const odds = potOdds(A_POT, A_BET);
const ledger: FixtureA["ledger"] = {
  trials: 10,
  equity: equityOuts,
  wins: 10 * equityOuts,
  losses: 10 - 10 * equityOuts,
  winAmount: A_POT + A_BET,
  loseAmount: A_BET,
  plus: 10 * equityOuts * (A_POT + A_BET),
  minus: (10 - 10 * equityOuts) * A_BET,
  net: 10 * equityOuts * (A_POT + A_BET) - (10 - 10 * equityOuts) * A_BET,
  perHand: evCall(equityOuts, A_POT + A_BET, A_BET),
};
ledger.minus = Math.abs(ledger.minus);

// ───────────────────────── 局面 C 数据（河牌） ─────────────────────────

async function buildA(): Promise<FixtureA> {
  const oopCall = solverRange(bbVsBtn!, ["call"]);
  const ipRaise = solverRange(btnRfi!, ["raise"]);
  const turn: SolveResult = await solve({
    oopRange: oopCall,
    ipRange: ipRaise,
    board: [...A_BOARD],
    pot: A_POT,
    effectiveStack: A_STACK,
    betTree: TREE,
    targetExploitabilityPct: 0.5,
    maxIterations: 300,
  });
  const betIdx = findAction(turn.root, "bet", A_BET);
  if (betIdx < 0) throw new Error("转牌求解结果里没有 150 的下注动作");
  const heroNode = aggregateNode(childAt(turn.root, betIdx));
  const opponentNode = aggregateNode(turn.root);
  const heroFreqs = comboFreqsFor(heroNode);
  if (heroFreqs.length === 0) throw new Error("转牌节点缺少 K8s");

  const bbBetRange: WeightedCombo[] = (turn.root.hands ?? [])
    .filter((h) => (h.freqs[betIdx] ?? 0) > 1e-4)
    .map((h) => ({
      cards: [h.hand.slice(0, 2) as Card, h.hand.slice(2, 4) as Card],
      weight: h.freqs[betIdx] ?? 0,
    }));
  const equityVsBetRange = equityVsRanges(A_HERO, [bbBetRange], A_BOARD, {
    rng,
    iterations: 4000,
    exactWhenUnder: 2_000_000,
  }).equity[0]!;
  const bbAllRange: WeightedCombo[] = (turn.root.hands ?? []).map((h) => ({
    cards: [h.hand.slice(0, 2) as Card, h.hand.slice(2, 4) as Card],
    weight: 1,
  }));
  const equityVsRange = equityVsRanges(A_HERO, [bbAllRange], A_BOARD, {
    rng,
    iterations: 4000,
    exactWhenUnder: 2_000_000,
  }).equity[0]!;

  const heroEntries = nodeEntries(heroNode, null, A_BOARD);
  const oppEntries = (turn.root.hands ?? []).map((h) => ({
    cards: [h.hand.slice(0, 2) as Card, h.hand.slice(2, 4) as Card] as [Card, Card],
    weight: h.freqs[betIdx] ?? 0,
    freqs: h.freqs,
    ev: h.ev,
  }));
  const rangeEquity = sampleEquity(
    heroEntries.map((e) => ({ cards: e.cards, weight: e.weight })),
    oppEntries.map((e) => ({ cards: e.cards, weight: e.weight })),
    A_BOARD,
    240,
    7001,
    "你的继续范围",
    "对手下注范围",
  );

  return {
    kind: "A",
    title: "转牌 · BTN 面对 BB 的 75% 下注",
    hero: A_HERO,
    board: [...A_BOARD],
    riverCard: RIVER_CARD,
    pot: A_POT,
    bet: A_BET,
    stack: A_STACK,
    bb: BB,
    unseen: 46,
    outs: outsData.total,
    cleanOuts: outsData.clean,
    dirtyOuts: outsData.dirty,
    outGroups: outsData.groups,
    outsGrid: outsData.grid,
    equityOuts,
    potOdds: odds,
    ruleOf24: ruleOf24(outsData.total, 2),
    ruleOf24Diff: Math.abs(ruleOf24(outsData.total, 2) - equityOuts),
    ledger,
    equityVsBetRange,
    equityVsRange,
    node: heroNode,
    opponentNode,
    heroFreqs,
    tiersHero: buildTiers(heroEntries, heroNode.actions, A_BOARD),
    tiersOpp: buildTiers(oppEntries, opponentNode.actions, A_BOARD),
    rangeEquity,
    solver: {
      tree: "turn 75% / raise 3x，river 75% / all-in",
      pot: A_POT,
      stack: A_STACK,
      iterations: turn.iterations,
      exploitabilityPct: turn.exploitabilityPct,
      ranges:
        "BTN 用 Leakproof 的开池范围，BB 用 Leakproof 的跟注范围；未按翻前/翻牌行动进一步收窄（原型简化）",
    },
    counterfactual: {
      noFlushOuts: 8,
      noFlushEquity: outsEquityOne(8, 46),
      noFlushVerdict: outsEquityOne(8, 46) > odds ? "跟注" : "弃牌",
      bigBet: 400,
      bigBetNeeded: potOdds(A_POT, 400),
      bigBetVerdict: equityOuts > potOdds(A_POT, 400) ? "跟注" : "弃牌",
      criticalBet: (equityOuts * A_POT) / (1 - 2 * equityOuts),
    },
  };
}

// ───────────────────────── 局面 B（翻前） ─────────────────────────

function buildB(): FixtureB {
  const table: Record<string, { fold: number; call: number; raise: number }> = {};
  let wFold = 0;
  let wCall = 0;
  let wRaise = 0;
  for (const hc of HAND_CLASSES) {
    const f = bbVsBtn!.strategy[hc] ?? { fold: 1 };
    const n = combosOf(hc).length;
    table[hc] = { fold: f.fold ?? 0, call: f.call ?? 0, raise: f.raise ?? 0 };
    wFold += n * (f.fold ?? 0);
    wCall += n * (f.call ?? 0);
    wRaise += n * (f.raise ?? 0);
  }
  const wTotal = wFold + wCall + wRaise;
  const tableEntries: RangeEntry[] = [];
  for (const hc of HAND_CLASSES) {
    const f = table[hc]!;
    const eq = PREFLOP_EQUITY.get(hc)!;
    const tier = preflopTier(eq);
    for (const cards of combosOf(hc)) {
      tableEntries.push({ cards, weight: 1, freqs: [f.fold, f.call, f.raise], tier });
    }
  }
  const entriesA: RangeEntry[] = [];
  for (const hc of HAND_CLASSES) {
    const f = btnRfi!.strategy[hc] ?? { fold: 1 };
    const w = f.raise ?? 0;
    if (w <= 0) continue;
    for (const cards of combosOf(hc)) {
      entriesA.push({ cards, weight: w, freqs: [1], tier: preflopTier(PREFLOP_EQUITY.get(hc)!) });
    }
  }
  const entriesB: RangeEntry[] = [];
  for (const hc of HAND_CLASSES) {
    const f = table[hc]!;
    const w = f.call + f.raise;
    if (w <= 0) continue;
    for (const cards of combosOf(hc)) {
      entriesB.push({ cards, weight: w, freqs: [f.call / w, f.raise / w], tier: preflopTier(PREFLOP_EQUITY.get(hc)!) });
    }
  }

  const heroEq = equityVsRanges(
    ["Ah", "5h"],
    [weightedRange(btnRfi!, ["raise"])],
    [],
    { rng, iterations: 50000 },
  ).equity[0]!;

  return {
    kind: "B",
    title: "翻前 · BB 拿着 A5s 面对 BTN 开池",
    hero: ["Ah", "5h"],
    heroClass: "A5s",
    board: [],
    pot: 110,
    openSize: 50,
    callSize: 30,
    threeBetSize: 280,
    bb: BB,
    tableId: "6max-100bb / vs-rfi / BB vs BTN",
    source: "Leakproof Preflop Ranges v1.0.0（CC BY 4.0）",
    heroEquity: heroEq,
    table,
    heroFreqs: [
      { kind: "fold", freq: table.A5s!.fold, ev: null },
      { kind: "call", freq: table.A5s!.call, ev: null },
      { kind: "raise", amount: 280, freq: table.A5s!.raise, ev: null },
    ],
    rangeMix: { fold: wFold / wTotal, call: wCall / wTotal, raise: wRaise / wTotal },
    tiers: buildTiers(tableEntries, [
      { kind: "fold" },
      { kind: "call" },
      { kind: "raise" },
    ], null),
    compareA: buildTiers(entriesA, [{ kind: "raise" }], null),
    compareB: buildTiers(entriesB, [{ kind: "call" }, { kind: "raise" }], null),
    rangeEquity: sampleEquity(
      weightedRange(btnRfi!, ["raise"]),
      weightedRange(bbVsBtn!, ["call", "raise"]),
      [],
      240,
      7002,
      "BTN 开池范围",
      "BB 防守范围",
    ),
    openSizeBb: btnRfi!.raiseSizeBb ?? 2.5,
    threeBetBb: bbVsBtn!.raiseSizeBb ?? 14,
  };
}

// ───────────────────────── 局面 C（河牌） ─────────────────────────

async function buildC(): Promise<FixtureC> {
  const oopCall = solverRange(bbVsBtn!, ["call"]);
  const ipRaise = solverRange(btnRfi!, ["raise"]);
  const river: SolveResult = await solve({
    oopRange: oopCall,
    ipRange: ipRaise,
    board: [...A_BOARD, RIVER_CARD],
    pot: RIVER_POT,
    effectiveStack: RIVER_STACK,
    betTree: TREE,
    targetExploitabilityPct: 0.3,
    maxIterations: 400,
  });
  const checkIdx = findAction(river.root, "check");
  if (checkIdx < 0) throw new Error("河牌根节点没有过牌动作");
  const heroNode = aggregateNode(childAt(river.root, checkIdx));
  const opponentNode = aggregateNode(river.root);
  const heroFreqs = comboFreqsFor(heroNode);
  if (heroFreqs.length === 0) throw new Error("河牌节点缺少 K8s");

  const bbCheckRange: WeightedCombo[] = (river.root.hands ?? [])
    .filter((h) => (h.freqs[checkIdx] ?? 0) > 1e-4)
    .map((h) => ({
      cards: [h.hand.slice(0, 2) as Card, h.hand.slice(2, 4) as Card],
      weight: h.freqs[checkIdx] ?? 0,
    }));
  const equityVsRange = equityVsRanges(A_HERO, [bbCheckRange], [...A_BOARD, RIVER_CARD], {
    rng,
    iterations: 4000,
    exactWhenUnder: 2_000_000,
  }).equity[0]!;

  const heroEntries = nodeEntries(heroNode, null, [...A_BOARD, RIVER_CARD]);
  const oppEntries = (river.root.hands ?? []).map((h) => ({
    cards: [h.hand.slice(0, 2) as Card, h.hand.slice(2, 4) as Card] as [Card, Card],
    weight: h.freqs[checkIdx] ?? 0,
    freqs: h.freqs,
    ev: h.ev,
  }));
  const rangeEquity = sampleEquity(
    heroEntries.map((e) => ({ cards: e.cards, weight: e.weight })),
    oppEntries.map((e) => ({ cards: e.cards, weight: e.weight })),
    [...A_BOARD, RIVER_CARD],
    240,
    7003,
    "你的范围",
    "对手过牌范围",
  );

  return {
    kind: "C",
    title: "河牌 · BTN 面对 BB 过牌",
    hero: A_HERO,
    board: [...A_BOARD, RIVER_CARD],
    pot: RIVER_POT,
    stack: RIVER_STACK,
    bb: BB,
    node: heroNode,
    opponentNode,
    heroFreqs,
    equityVsRange,
    tiersHero: buildTiers(heroEntries, heroNode.actions, [...A_BOARD, RIVER_CARD]),
    tiersOpp: buildTiers(oppEntries, opponentNode.actions, [...A_BOARD, RIVER_CARD]),
    rangeEquity,
    solver: {
      tree: "river 75% / all-in，raise 3x",
      pot: RIVER_POT,
      stack: RIVER_STACK,
      iterations: river.iterations,
      exploitabilityPct: river.exploitabilityPct,
      ranges: "BTN 开池范围 vs BB 跟注范围；未按翻前/翻牌/转牌行动收窄（原型简化）",
    },
  };
}

// ───────────────────────── 复盘 ─────────────────────────

function tableSnapshot(
  table: PreflopTable,
  actions: PreflopActionName[],
  board: Card[],
  label: string,
  source: string,
): RangeSnapshot {
  const defs: ActionDef[] = actions.map((a) => ({ kind: a }));
  const entries: RangeEntry[] = [];
  const classes: Record<string, ClassAgg> = {};
  for (const hc of HAND_CLASSES) {
    let weight = 0;
    const freqs = actions.map((a) => table.strategy[hc]?.[a] ?? 0);
    let n = 0;
    for (const [a, b] of combosOf(hc)) {
      if (board.includes(a) || board.includes(b)) continue;
      n += 1;
      weight += Math.max(...freqs, 0);
    }
    if (n === 0) continue;
    const avg = freqs.map((f) => (n > 0 ? (f * n) / n : 0));
    classes[hc] = { combos: n, freqs: avg, evs: avg.map(() => 0), ev: 0 };
    for (const cards of combosOf(hc)) {
      if (board.includes(cards[0]) || board.includes(cards[1])) continue;
      entries.push({
        cards,
        weight: Math.max(...freqs, 0),
        freqs: avg,
        tier: board.length === 0 ? preflopTier(PREFLOP_EQUITY.get(hc)!) : boardTier(cards, board),
      });
    }
    void weight;
  }
  // 翻牌/转牌/河牌用牌面档位；翻前用对随机手牌的胜率档位（上面的 entry 已设好）。
  if (board.length > 0) for (const e of entries) e.tier = boardTier(e.cards, board);
  const combos = entries.reduce((s, e) => s + e.weight, 0);
  return {
    label,
    source,
    actions: defs,
    classes,
    tiers: buildTiers(entries, defs, board),
    combos,
  };
}

function nodeSnapshot(node: SolverNode, tiers: TierAgg[], label: string, source: string, combos: number): RangeSnapshot {
  return { label, source, actions: node.actions, classes: node.classes, tiers, combos };
}

async function buildReplay(a: FixtureA, b: FixtureB, c: FixtureC, turnRoot: SolveResult, riverRoot: SolveResult): Promise<ReplayFixture> {
  const hero = A_HERO;
  const bbCall = weightedRange(bbVsBtn!, ["call"]);
  const bbDefend = weightedRange(bbVsBtn!, ["call", "raise"]);

  const eqPre = equityVsRanges(hero, [bbDefend], [], { rng, iterations: 60000 }).equity[0]!;
  const eqFlop = equityVsRanges(hero, [bbCall], A_BOARD.slice(0, 3), {
    rng,
    iterations: 8000,
    exactWhenUnder: 2_000_000,
  }).equity[0]!;
  const eqTurn = equityVsRanges(hero, [bbCall], A_BOARD, { rng, iterations: 6000, exactWhenUnder: 2_000_000 }).equity[0]!;
  const riverBoard = [...A_BOARD, RIVER_CARD];
  const checkIdx = findAction(riverRoot.root, "check");
  const bbCheckRange: WeightedCombo[] = (riverRoot.root.hands ?? [])
    .filter((h) => (h.freqs[checkIdx] ?? 0) > 1e-4)
    .map((h) => ({
      cards: [h.hand.slice(0, 2) as Card, h.hand.slice(2, 4) as Card] as [Card, Card],
      weight: h.freqs[checkIdx] ?? 0,
    }));
  const eqRiver = equityVsRanges(hero, [bbCheckRange], riverBoard, { rng, iterations: 5000, exactWhenUnder: 2_000_000 }).equity[0]!;

  const preflopRange = tableSnapshot(
    bbVsBtn!,
    ["fold", "call", "raise"],
    [],
    "BB 防守范围（Leakproof 翻前表）",
    "Leakproof Preflop Ranges v1.0.0 · CC BY 4.0",
  );
  const preflopRangeAlt = tableSnapshot(
    btnRfi!,
    ["fold", "raise"],
    [],
    "BTN 开池范围（Leakproof 翻前表）",
    "Leakproof Preflop Ranges v1.0.0 · CC BY 4.0",
  );
  const flopRange = tableSnapshot(
    bbVsBtn!,
    ["fold", "call", "raise"],
    A_BOARD.slice(0, 3),
    "BB 翻前防守范围（剔除被翻牌挡住的组合，未按翻牌行动收窄）",
    "Leakproof 翻前表 + @pp/evaluator 阻断过滤",
  );
  const turnRange = nodeSnapshot(
    a.opponentNode,
    a.tiersOpp,
    "BB 转牌范围（求解器根节点，按动作频率）",
    "WASM solve() · 转牌 75% 下注树",
    a.opponentNode.hands.length,
  );
  const turnRangeAlt = nodeSnapshot(
    a.node,
    a.tiersHero,
    "BTN 转牌应对范围（面对 150 下注）",
    "WASM solve() · 转牌 75% 下注树",
    a.node.hands.length,
  );
  const riverRange = nodeSnapshot(
    c.node,
    c.tiersHero,
    "BTN 河牌范围（面对 BB 过牌）",
    "WASM solve() · 河牌 75% / all-in 下注树",
    c.node.hands.length,
  );
  const riverRangeAlt = nodeSnapshot(
    c.opponentNode,
    c.tiersOpp,
    "BB 河牌范围（根节点，含过牌/下注）",
    "WASM solve() · 河牌 75% / all-in 下注树",
    c.opponentNode.hands.length,
  );

  const btnK8s = btnRfi!.strategy.K8s ?? { fold: 1 };
  const preflopGto: HeroFreq[] = [
    { kind: "fold", freq: btnK8s.fold ?? 0, ev: null },
    { kind: "raise", amount: 50, freq: btnK8s.raise ?? 0, ev: null },
  ];

  const turnBest = bestEv(a.heroFreqs.map((f) => f.ev ?? 0));
  const turnCall = a.heroFreqs.find((f) => f.kind === "call")!;
  const turnLoss = Math.max(0, turnBest - (turnCall.ev ?? 0));
  const turnMixed = isMixed(a.heroFreqs.map((f) => f.freq));
  const turnDecision: DecisionPoint = {
    key: "turn-call",
    street: "turn",
    actor: "hero",
    title: "转牌面对 150 下注",
    action: "跟注 150",
    amount: 150,
    available: true,
    gto: a.heroFreqs,
    evLossChips: turnLoss,
    evLossBb100: (turnLoss / BB) * 100,
    rating: rate(turnLoss, A_POT + A_BET, turnCall.freq),
    mixed: turnMixed,
    note: turnMixed
      ? `求解器把「跟注」和「加注」混着用：约 ${((a.heroFreqs.find((f) => f.kind === "raise")?.freq ?? 0) * 100).toFixed(1)}% 加注是为了让对手不能随便弃牌。两种都算最佳。`
      : "跟注是求解器的主要动作。",
  };

  const riverCheck = c.heroFreqs.find((f) => f.kind === "check")!;
  const riverBest = bestEv(c.heroFreqs.map((f) => f.ev ?? 0));
  const riverLoss = Math.max(0, riverBest - (riverCheck.ev ?? 0));
  const riverMixed = isMixed(c.heroFreqs.map((f) => f.freq));
  const riverDecision: DecisionPoint = {
    key: "river-check",
    street: "river",
    actor: "hero",
    title: "河牌 BB 过牌后",
    action: "过牌",
    available: true,
    gto: c.heroFreqs,
    evLossChips: riverLoss,
    evLossBb100: (riverLoss / BB) * 100,
    rating: rate(riverLoss, RIVER_POT, riverCheck.freq),
    mixed: riverMixed,
    note: riverMixed
      ? "求解器在这手牌上混合了下注与全下诈唬；混合是为了让对手无法判断。"
      : "K 高对 BB 过牌范围只有约 15% 胜率，求解器用这手牌 100% 下注诈唬：小注与全下混合，过牌是明显的 EV 损失。",
  };

  const preflopDecision: DecisionPoint = {
    key: "preflop-open",
    street: "preflop",
    actor: "hero",
    title: "翻前 BTN 开池",
    action: "加注到 50（2.5bb）",
    amount: 50,
    available: true,
    gto: preflopGto,
    evLossChips: null,
    evLossBb100: null,
    rating: (btnK8s.raise ?? 0) >= 0.05 ? "最佳" : "失误",
    mixed: false,
    note: "翻前表只有频率，没有 EV（Leakproof），所以这里只按频率评级。",
  };

  const flopDecision: DecisionPoint = {
    key: "flop-cbet",
    street: "flop",
    actor: "hero",
    title: "翻牌 BB 过牌后",
    action: "下注 45（41% 底池）",
    amount: 45,
    available: false,
    gto: [],
    evLossChips: null,
    evLossBb100: null,
    rating: null,
    mixed: false,
    note: "翻牌没有求解（原型只解了转牌和河牌），因此不显示 GTO 频率与 EV 损失。",
  };

  return {
    hero,
    bb: BB,
    streets: [
      {
        key: "preflop",
        label: "翻前",
        board: [],
        potBefore: 0,
        potAfter: 110,
        equity: eqPre,
        equityExact: false,
        events: [
          { actor: "hero", text: "BTN K♦8♦ 开池到 50" },
          { actor: "villain", text: "BB 跟注 30（另有 SB 10 死钱）" },
        ],
        range: preflopRange,
        rangeAlt: preflopRangeAlt,
        decisions: [preflopDecision],
      },
      {
        key: "flop",
        label: "翻牌",
        board: [...A_BOARD.slice(0, 3)],
        potBefore: 110,
        potAfter: 200,
        equity: eqFlop,
        equityExact: true,
        events: [
          { actor: "villain", text: "BB 过牌" },
          { actor: "hero", text: "BTN 下注 45，BB 跟注" },
        ],
        range: flopRange,
        decisions: [flopDecision],
      },
      {
        key: "turn",
        label: "转牌",
        board: [...A_BOARD],
        potBefore: 200,
        potAfter: 500,
        equity: eqTurn,
        equityExact: true,
        events: [
          { actor: "villain", text: "BB 下注 150（75% 底池）" },
          { actor: "hero", text: "BTN 跟注 150" },
        ],
        range: turnRange,
        rangeAlt: turnRangeAlt,
        decisions: [turnDecision],
      },
      {
        key: "river",
        label: "河牌",
        board: riverBoard,
        potBefore: 500,
        potAfter: 500,
        equity: eqRiver,
        equityExact: true,
        events: [
          { actor: "villain", text: "BB 过牌" },
          { actor: "hero", text: "BTN 过牌，摊牌输给 BB 的一对" },
        ],
        range: riverRange,
        rangeAlt: riverRangeAlt,
        decisions: [riverDecision],
      },
    ],
    counterfactual: {
      pot: A_POT,
      equity: equityOuts,
      minBet: 50,
      maxBet: 400,
      step: 1,
      criticalBet: (equityOuts * A_POT) / (1 - 2 * equityOuts),
      currentBet: 150,
    },
    note:
      "翻牌没有求解数据；转牌与河牌是 WASM 求解器真实解出来的。范围未按翻前/翻牌行动收窄，是原型简化。",
  };
}

// ───────────────────────── 主流程 ─────────────────────────

async function main(): Promise<void> {
  const a = await buildA();
  const b = buildB();
  const c = await buildC();

  // 复盘需要同一棵转牌/河牌树的根节点，重新跑一次以便直接拿结构（结果确定）。
  const turn = await solve({
    oopRange: solverRange(bbVsBtn!, ["call"]),
    ipRange: solverRange(btnRfi!, ["raise"]),
    board: [...A_BOARD],
    pot: A_POT,
    effectiveStack: A_STACK,
    betTree: TREE,
    targetExploitabilityPct: 0.5,
    maxIterations: 300,
  });
  const river = await solve({
    oopRange: solverRange(bbVsBtn!, ["call"]),
    ipRange: solverRange(btnRfi!, ["raise"]),
    board: [...A_BOARD, RIVER_CARD],
    pot: RIVER_POT,
    effectiveStack: RIVER_STACK,
    betTree: TREE,
    targetExploitabilityPct: 0.3,
    maxIterations: 400,
  });
  const replay = await buildReplay(a, b, c, turn, river);

  const fixtures: Fixtures = {
    generatedBy:
      "apps/web/src/prototypes/fixtures/gen.ts · @pp/strategy 公式 + @pp/evaluator 胜率 + @pp/solver WASM",
    a,
    b,
    c,
    replay,
  };
  writeFileSync(new URL("./fixtures.json", import.meta.url), JSON.stringify(fixtures, null, 1));
  console.log("wrote fixtures.json");
  console.log("A equityOuts", equityOuts.toFixed(5), "odds", odds.toFixed(4), "ledger", ledger.perHand.toFixed(2));
  console.log("A hero freqs", a.heroFreqs.map((f) => `${f.kind}:${(f.freq * 100).toFixed(1)}%`).join(" "));
  console.log("B A5s", b.heroFreqs.map((f) => `${f.kind}:${(f.freq * 100).toFixed(1)}%`).join(" "));
  console.log("C hero freqs", c.heroFreqs.map((f) => `${f.kind}:${(f.freq * 100).toFixed(1)}%`).join(" "));
  void a;
  void b;
  void c;
  void mdf;
  void alpha;
}

void main();
