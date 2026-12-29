// 局面快练出题器（T-36）。
// 所有局面都先由 @pp/engine 推进到决策点，再交给 advisor 校验答案层级。
// 这样出题器不会凭手工拼出一个引擎永远到不了的 Observation。
import {
  applyAction,
  createTable,
  observe,
  sitDown,
  startHand,
  type Action,
  type Observation,
  type TableState,
} from "@pp/engine";
import {
  combosOf,
  FULL_DECK,
  handClassOf,
  isCard,
  type Card,
  type Rng,
} from "@pp/evaluator";
import {
  createAdvisor,
  type Advice,
  type Advisor,
  type FlopSolutionHit,
  type ScenarioSpec,
} from "@pp/advisor";
import {
  decodeFlopFile,
  loadFlopSolution,
  registerFlopIndex,
  representativeOf,
  type FlopSolution,
  type FlopIndex,
  type NodeStrategy,
} from "@pp/solver";
import {
  PREFLOP_TABLES_ALL,
  type Position6,
  type PreflopTable,
} from "@pp/strategy";
import {
  loadCoachData,
  tagDecision,
  type ConceptNode,
} from "@pp/coach";
import { tr } from "../i18n";
import type { LateTopic, TrainingSpot } from "./types";
import flopIndex from "../../../../data/flops/index.json";

registerFlopIndex(flopIndex as FlopIndex);

export interface GenerateSpotsOptions {
  count: number;
  rng: Rng;
  focusConceptIds?: string[];
  origins?: Exclude<TrainingSpot["origin"], "hand">[];
}

export type PreflopSpotBucket = "rfi" | "bb-defense" | "vs-rfi" | "vs-3bet" | "vs-4bet";

/** 默认翻前配比：真实出现频率与学习价值的折中，可由调用方后续替换。 */
export const DEFAULT_SPOT_DISTRIBUTION: Readonly<Record<PreflopSpotBucket, number>> = Object.freeze({
  rfi: 0.30,
  "bb-defense": 0.25,
  "vs-rfi": 0.20,
  "vs-3bet": 0.18,
  "vs-4bet": 0.07,
});

/** 6 人桌固定座位布局：第一手按钮在 0，顺时针为 SB、BB、UTG、HJ、CO。 */
const SEAT_OF: Record<Position6, number> = {
  BTN: 0,
  SB: 1,
  BB: 2,
  UTG: 3,
  HJ: 4,
  CO: 5,
};

const POSITION_TEXT_PAIRS: Record<Position6, readonly [string, string]> = {
  BTN: ["Button BTN", "按钮位 BTN"],
  SB: ["Small Blind SB", "小盲 SB"],
  BB: ["Big Blind BB", "大盲 BB"],
  UTG: ["UTG", "枪口位 UTG"],
  HJ: ["Hijack HJ", "劫持位 HJ"],
  CO: ["Cutoff CO", "关煞位 CO"],
};

function positionText(pos: Position6): string {
  const [en, zh] = POSITION_TEXT_PAIRS[pos];
  return tr(en, zh);
}

/** 与 data/scenarios/6max-100bb.yaml 对齐的 8 个已入库翻牌场景。 */
const FLOP_SCENARIOS: readonly ScenarioSpec[] = [
  { id: "srp-btn-vs-bb", kind: "srp", pot: 550, effectiveStack: 9750, betTree: "medium", oop: { pos: "BB", action: "call" }, ip: { pos: "BTN", action: "raise" } },
  { id: "srp-co-vs-bb", kind: "srp", pot: 550, effectiveStack: 9750, betTree: "medium", oop: { pos: "BB", action: "call" }, ip: { pos: "CO", action: "raise" } },
  { id: "srp-hj-vs-bb", kind: "srp", pot: 450, effectiveStack: 9800, betTree: "medium", oop: { pos: "BB", action: "call" }, ip: { pos: "HJ", action: "raise" } },
  { id: "srp-utg-vs-bb", kind: "srp", pot: 450, effectiveStack: 9800, betTree: "medium", oop: { pos: "BB", action: "call" }, ip: { pos: "UTG", action: "raise" } },
  { id: "srp-sb-vs-bb", kind: "srp", pot: 600, effectiveStack: 9700, betTree: "medium", oop: { pos: "SB", action: "raise" }, ip: { pos: "BB", action: "call" } },
  { id: "3bet-bb-vs-btn", kind: "3bet", pot: 2850, effectiveStack: 8600, betTree: "default", oop: { pos: "BB", action: "raise" }, ip: { pos: "BTN", action: "call" } },
  { id: "3bet-sb-vs-btn", kind: "3bet", pot: 2400, effectiveStack: 8850, betTree: "default", oop: { pos: "SB", action: "raise" }, ip: { pos: "BTN", action: "call" } },
  { id: "3bet-btn-vs-co", kind: "3bet", pot: 1650, effectiveStack: 9250, betTree: "default", oop: { pos: "CO", action: "call" }, ip: { pos: "BTN", action: "raise" } },
];

/** 这些是解库索引中的代表翻牌，按轮次取样可覆盖干燥、湿润、对子和同花面。 */
const REPRESENTATIVE_FLOPS: readonly Card[][] = [
  ["3h", "3d", "2c"],
  ["4h", "3d", "2c"],
  ["8c", "7d", "3c"],
  ["Ac", "Kd", "Qc"],
  ["Ah", "Jd", "9c"],
  ["5h", "4d", "3c"],
  ["Tc", "9d", "8c"],
  ["Ad", "7c", "2c"],
];

const SOLUTION_CACHE = new Map<string, Promise<FlopSolutionHit>>();
let generatorAdvisor: Advisor | null = null;
let conceptsPromise: Promise<readonly ConceptNode[]> | null = null;

function randomIndex(rng: Rng, n: number): number {
  return Math.max(0, Math.min(n - 1, Math.floor(rng.next() * n)));
}

function pick<T>(rng: Rng, values: readonly T[]): T {
  const value = values[randomIndex(rng, values.length)];
  if (value === undefined) throw new Error("出题器候选为空");
  return value;
}

function scheduleOf<T>(count: number, weights: readonly { value: T; weight: number }[], rng: Rng): T[] {
  if (count <= 0 || weights.length === 0) return [];
  const total = weights.reduce((sum, item) => sum + item.weight, 0);
  const counts = weights.map((item) => ({ ...item, count: Math.floor((count * item.weight) / total) }));
  let remaining = count - counts.reduce((sum, item) => sum + item.count, 0);
  const order = counts
    .map((item, index) => ({ item, index, fraction: (count * item.weight) / total - item.count }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const entry of order) {
    if (remaining <= 0) break;
    counts[entry.index]!.count++;
    remaining--;
  }
  const out: T[] = [];
  for (const item of counts) for (let i = 0; i < item.count; i++) out.push(item.value);
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomIndex(rng, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function preflopBucketOf(table: PreflopTable): PreflopSpotBucket {
  if (table.spot.kind === "rfi") return "rfi";
  if (table.spot.kind === "vs-3bet") return "vs-3bet";
  if (table.spot.kind === "vs-4bet") return "vs-4bet";
  return table.spot.hero === "BB" ? "bb-defense" : "vs-rfi";
}

function positionOfSeat(seat: number): Position6 {
  const entry = (Object.entries(SEAT_OF) as [Position6, number][]).find(([, value]) => value === seat);
  if (!entry) throw new Error(`未知座位 ${seat}`);
  return entry[0];
}

function holeFromSolver(hand: string): [Card, Card] | null {
  const raw = hand.split(":", 1)[0] ?? "";
  if (raw.length !== 4) return null;
  const a = raw.slice(0, 2) as Card;
  const b = raw.slice(2, 4) as Card;
  if (!isCard(a) || !isCard(b) || a === b) return null;
  return [a, b];
}

function handScore(freqs: readonly number[]): number {
  const top = Math.max(0, ...freqs);
  // 频率混合点更值得练，但仍保留一部分清晰的价值/弃牌题。
  return 0.35 + (1 - top) * 3.2 + top * 0.45;
}

function weightedPick<T>(rng: Rng, entries: readonly { value: T; weight: number }[]): T {
  const total = entries.reduce((sum, item) => sum + Math.max(0, item.weight), 0);
  if (total <= 0) return pick(rng, entries.map((item) => item.value));
  let cursor = rng.next() * total;
  for (const entry of entries) {
    cursor -= Math.max(0, entry.weight);
    if (cursor <= 0) return entry.value;
  }
  return entries[entries.length - 1]!.value;
}

function pickPreflopHole(table: PreflopTable, rng: Rng): [Card, Card] {
  const entries: { value: [Card, Card]; weight: number }[] = [];
  for (const [hc, frequencies] of Object.entries(table.strategy)) {
    const combos = combosOf(hc as Parameters<typeof combosOf>[0]);
    const score = handScore(Object.values(frequencies));
    for (const cards of combos) entries.push({ value: [...cards] as [Card, Card], weight: score });
  }
  if (entries.length === 0) return ["As", "Kd"];
  return weightedPick(rng, entries);
}

function deckWithAssignments(assignments: ReadonlyMap<number, Card>, board: readonly Card[] = []): Card[] {
  const out: (Card | null)[] = Array.from({ length: FULL_DECK.length }, () => null);
  const used = new Set<Card>();
  for (const [slot, card] of assignments) {
    if (out[slot] !== null || used.has(card)) throw new Error("出题器生成了重复牌");
    out[slot] = card;
    used.add(card);
  }
  board.forEach((card, i) => {
    const slot = 12 + i;
    if (out[slot] !== null || used.has(card)) throw new Error("公共牌与底牌冲突");
    out[slot] = card;
    used.add(card);
  });
  const rest = FULL_DECK.filter((card) => !used.has(card));
  let cursor = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i] === null) out[i] = rest[cursor++]!;
  }
  return out as Card[];
}

function holeSlots(seat: number): [number, number] {
  // beginHand 的 dealOrder 在第一手按钮 0 时为 [1,2,3,4,5,0]。
  const order = [1, 2, 3, 4, 5, 0];
  const first = order.indexOf(seat);
  if (first < 0) throw new Error(`未知发牌座位 ${seat}`);
  return [first, 6 + first];
}

function initialState(heroSeat: number, hero: [Card, Card], board: readonly Card[] = [], previousHands = 0): TableState {
  let table = createTable({ maxSeats: 6, smallBlind: 50, bigBlind: 100 });
  for (let seat = 0; seat < 6; seat++) {
    table = sitDown(table, seat, { playerId: `p${seat}`, name: positionOfSeat(seat), stack: 10_000 });
  }
  const slots = holeSlots(heroSeat);
  const deck = deckWithAssignments(new Map([[slots[0], hero[0]], [slots[1], hero[1]]]), board);
  return startHand({ ...table, handId: previousHands }, { next: () => 0.5 }, { deck });
}

function actorOf(state: TableState): number {
  const actor = state.hand?.toAct;
  if (actor === null || actor === undefined) throw new Error("牌局已经没有行动者");
  return actor;
}

function foldUntil(state: TableState, target: number): TableState {
  let next = state;
  for (let i = 0; i < 12 && next.hand?.toAct !== target; i++) {
    next = applyAction(next, actorOf(next), { type: "fold" });
  }
  if (next.hand?.toAct !== target) throw new Error(`无法推进到座位 ${target}`);
  return next;
}

function raiseSize(pos: Position6, level: "open" | "threebet" | "fourbet", allin = false): number {
  if (allin) return 10_000;
  if (level === "open") return pos === "SB" ? 300 : pos === "UTG" || pos === "HJ" ? 200 : 250;
  if (level === "threebet") return pos === "BB" ? 1_400 : pos === "SB" ? 1_150 : 750;
  return 2_800;
}

function preflopObservation(tableSpec: PreflopTable, hero: [Card, Card]): Observation {
  const spot = tableSpec.spot;
  const heroSeat = SEAT_OF[spot.hero];
  let state = initialState(heroSeat, hero);
  const raise = (position: Position6, level: "open" | "threebet" | "fourbet", allin = false) => {
    state = foldUntil(state, SEAT_OF[position]);
    state = applyAction(state, SEAT_OF[position], { type: "raise", to: raiseSize(position, level, allin) });
  };
  if (spot.kind === "rfi") {
    state = foldUntil(state, heroSeat);
  } else if (spot.kind === "vs-rfi") {
    raise(spot.opener, "open");
    state = foldUntil(state, heroSeat);
  } else if (spot.kind === "vs-3bet") {
    raise(spot.hero, "open");
    raise(spot.threeBettor, "threebet");
    state = foldUntil(state, heroSeat);
  } else if (spot.kind === "vs-4bet") {
    // 4bet 表的 fourBettor 是开池者，hero 是中间的 3bettor。
    raise(spot.fourBettor, "open");
    raise(spot.hero, "threebet");
    raise(spot.fourBettor, "fourbet", spot.facing === "allin");
    state = foldUntil(state, heroSeat);
  } else {
    throw new Error("快练暂不生成 vs-5bet");
  }
  return observe(state, heroSeat);
}

function scenarioPreflopLine(state: TableState, scenario: ScenarioSpec): TableState {
  const oop = SEAT_OF[scenario.oop.pos];
  const ip = SEAT_OF[scenario.ip.pos];
  // 只使用解库文件对应的翻前主线；行动金额与场景 pot/effectiveStack 精确一致。
  if (scenario.kind === "srp") {
    const opener = scenario.ip.action === "raise" ? ip : oop;
    state = foldUntil(state, opener);
    state = applyAction(state, opener, { type: "raise", to: scenario.pot === 600 ? 300 : scenario.pot === 450 ? 200 : 250 });
    const caller = opener === ip ? oop : ip;
    state = foldUntil(state, caller);
    state = applyAction(state, caller, { type: "call" });
  } else {
    const opener = ip;
    state = foldUntil(state, opener);
    state = applyAction(state, opener, { type: "raise", to: 250 });
    const threeBettor = oop;
    state = foldUntil(state, threeBettor);
    state = applyAction(state, threeBettor, { type: "raise", to: scenario.id === "3bet-bb-vs-btn" ? 1_400 : scenario.id === "3bet-sb-vs-btn" ? 1_150 : 750 });
    state = foldUntil(state, opener);
    state = applyAction(state, opener, { type: "call" });
  }
  return state;
}

function pickFlopNode(solution: FlopSolution, mode: "oop" | "ip-check" | "ip-cbet"): NodeStrategy | null {
  if (mode === "oop") return solution.root.kind === "decision" ? solution.root : null;
  const child = solution.root.children?.[mode === "ip-check" ? 0 : 1];
  return child?.kind === "decision" ? child : null;
}

function pickFlopHole(node: NodeStrategy, rng: Rng): [Card, Card] | null {
  const entries = (node.hands ?? [])
    .map((hand) => ({ value: holeFromSolver(hand.hand), weight: handScore(hand.freqs) }))
    .filter((item): item is { value: [Card, Card]; weight: number } => item.value !== null);
  return entries.length > 0 ? weightedPick(rng, entries) : null;
}

function flopObservation(
  scenario: ScenarioSpec,
  mode: "oop" | "ip-check" | "ip-cbet",
  hero: [Card, Card],
  board: readonly Card[],
): Observation {
  const heroSeat = SEAT_OF[mode === "oop" ? scenario.oop.pos : scenario.ip.pos];
  let state = initialState(heroSeat, hero, board);
  state = scenarioPreflopLine(state, scenario);
  const oopSeat = SEAT_OF[scenario.oop.pos];
  if (mode === "ip-check") {
    state = applyAction(state, oopSeat, { type: "check" });
  } else if (mode === "ip-cbet") {
    const root = state.hand?.toAct === oopSeat;
    if (!root) throw new Error("解库场景翻牌先行动者不一致");
    state = applyAction(state, oopSeat, { type: "bet", to: 182 });
  }
  return observe(state, heroSeat);
}

async function solutionOf(scenario: ScenarioSpec, flop: readonly Card[]): Promise<FlopSolutionHit> {
  const key = `${scenario.id}|${flop.join("")}`;
  const hit = SOLUTION_CACHE.get(key);
  if (hit) return hit;
  const promise = (async (): Promise<FlopSolutionHit> => {
    const rep = representativeOf(flop);
    if (typeof window !== "undefined") {
      const response = await fetch(`/data/solves/lib/${scenario.id}/${rep.flop.join("")}.ppflop`);
      if (!response.ok) throw new Error(`解库文件 HTTP ${response.status}`);
      const solution = await decodeFlopFile(new Uint8Array(await response.arrayBuffer()));
      return { exact: rep.exact, flop: rep.flop, solution };
    }
    return loadFlopSolution(scenario.id, flop, { lib: "lib" });
  })();
  SOLUTION_CACHE.set(key, promise);
  return promise;
}

function getGeneratorAdvisor(): Advisor {
  if (generatorAdvisor) return generatorAdvisor;
  generatorAdvisor = createAdvisor({
    solver: null,
    scenarios: [...FLOP_SCENARIOS],
    solveLib: { load: (scenarioId, flop) => solutionOf(FLOP_SCENARIOS.find((s) => s.id === scenarioId)!, flop) },
  });
  return generatorAdvisor;
}

function spotLabel(obs: Observation, advice: Advice): string {
  const hero = positionOfSeat(obs.seat);
  const board = obs.board.length > 0 ? tr(` · Flop ${obs.board.join(" ")}`, ` · 翻牌 ${obs.board.join(" ")}`) : "";
  const streetText = obs.street === "preflop" ? tr("Preflop decision", "翻前决策") : tr("Flop decision", "翻牌决策");
  return `${positionText(hero)} · ${streetText}${board}`;
}

async function conceptsOf(): Promise<readonly ConceptNode[]> {
  conceptsPromise ??= loadCoachData().then((data) => data.concepts);
  return conceptsPromise;
}

async function makePreflopCandidate(table: PreflopTable, rng: Rng, concepts: readonly ConceptNode[]): Promise<{ spot: TrainingSpot; advice: Advice } | null> {
  const hole = pickPreflopHole(table, rng);
  let obs: Observation;
  try {
    obs = preflopObservation(table, hole);
  } catch {
    return null;
  }
  let advice: Advice;
  try {
    advice = await getGeneratorAdvisor().advise(obs);
  } catch {
    return null;
  }
  if (advice.layer !== "L1" || !obs.legal) return null;
  const conceptIds = tagDecision(obs, advice.spot, concepts);
  const id = `gen:preflop:${table.id}:${hole.join("")}`;
  return { spot: { id, obs, heroSeat: obs.seat, origin: "preflop", conceptIds, label: spotLabel(obs, advice) }, advice };
}

async function makeFlopCandidate(
  scenario: ScenarioSpec,
  mode: "oop" | "ip-check" | "ip-cbet",
  flop: readonly Card[],
  rng: Rng,
  concepts: readonly ConceptNode[],
): Promise<{ spot: TrainingSpot; advice: Advice } | null> {
  let hit: FlopSolutionHit;
  try {
    hit = await solutionOf(scenario, flop);
  } catch {
    return null;
  }
  const node = pickFlopNode(hit.solution, mode);
  if (!node) return null;
  const hole = pickFlopHole(node, rng);
  if (!hole) return null;
  let obs: Observation;
  try {
    obs = flopObservation(scenario, mode, hole, flop);
  } catch {
    return null;
  }
  let advice: Advice;
  try {
    advice = await getGeneratorAdvisor().advise(obs);
  } catch {
    return null;
  }
  if (advice.layer !== "L2" || !obs.legal) return null;
  const conceptIds = tagDecision(obs, advice.spot, concepts);
  const labelMode =
    mode === "oop"
      ? tr("OOP first to act", "OOP 先行动")
      : mode === "ip-check"
        ? tr("IP vs check", "IP 面对过牌")
        : tr("IP vs c-bet", "IP 面对持续下注");
  const id = `gen:flop:${scenario.id}:${flop.join("")}:${mode}:${hole.join("")}`;
  return {
    spot: { id, obs, heroSeat: obs.seat, origin: "flop", conceptIds, label: `${labelMode} · ${spotLabel(obs, advice)}` },
    advice,
  };
}

// 3-bet BB vs BTN，翻前底池 2850，翻牌持续下注取 default 树的 33%。
// 题型只约束发牌和公开行动。每道题在 SpotTrainer 开放按钮前由 advisor 实时求解。
interface LateDeal {
  flop: [Card, Card, Card];
  fourth: Card[];
  fifth?: Card[];
  holes: [Card, Card][];
}

export const LATE_BET_SIZES = [0.5, 1] as const;

const dry: [Card, Card, Card] = ["Kh", "9d", "5c"];
const wet: [Card, Card, Card] = ["Kc", "9d", "5c"];
const blanks: Card[] = ["2s", "3s", "4s", "2h", "3h", "4h"];
const river: Card[] = ["6d", "7h", "8s", "6s", "7d", "8h"];
const topPairs: [Card, Card][] = [["Ks", "Qs"], ["Kd", "Qd"], ["Ks", "Js"], ["Kd", "Jd"]];
const middlePairs: [Card, Card][] = [["Qs", "Qd"], ["Js", "Jh"], ["Th", "Ts"], ["As", "9s"]];
const missed: [Card, Card][] = [["Qc", "Jc"], ["Jc", "Tc"], ["Qc", "Tc"]];
const deals: Record<LateTopic, LateDeal> = {
  flush: {
    flop: ["Jc", "8d", "4c"], fourth: ["2c", "3c", "5c", "6c", "7c", "9c"],
    holes: [["Ac", "Qc"], ["Ac", "Kc"], ["Kc", "Qc"], ["Qc", "Tc"]],
  },
  brick: {
    flop: ["Kh", "Qd", "2c"], fourth: ["3s", "4s", "5s", "6s", "6h", "7h"],
    holes: [["As", "Ks"], ["Kd", "Jd"], ["As", "Qs"], ["Ad", "Jd"]],
  },
  paired: {
    flop: ["Qh", "9d", "4c"], fourth: ["9s", "9h", "9c", "4s", "4d", "4h"],
    holes: [["As", "Qs"], ["Ks", "Qs"], ["Ad", "Kd"], ["Js", "Jd"]],
  },
  barrel: { flop: wet, fourth: ["Th", "Jd", "Qh", "8d", "7s", "6h"], holes: [["Ac", "Qc"], ["Ac", "Jc"], ...topPairs] },
  delayed: {
    flop: ["Jh", "8d", "4c"], fourth: ["As", "Ah", "Ac", "Ad", "Th", "Td"],
    holes: [["Ks", "Qs"], ["Kd", "Jd"], ["Qs", "Js"], ["9s", "9h"]],
  },
  thin: {
    flop: ["Qh", "9d", "4c"], fourth: ["2s", "3s", "5s", "2h", "3h", "5h"], fifth: river,
    holes: [["Qs", "Js"], ["Qd", "Td"], ["Js", "Jh"], ["Ks", "Qs"]],
  },
  catch: { flop: dry, fourth: blanks, fifth: river, holes: middlePairs },
  blocker: { flop: wet, fourth: blanks, fifth: ["6c", "7c", "8c", "Tc", "Jc"], holes: [["Ac", "Qh"], ["Ac", "Js"], ["Ac", "Ts"]] },
  station: { flop: dry, fourth: blanks, fifth: river, holes: topPairs },
  nit: { flop: wet, fourth: blanks, fifth: ["6d", "7h", "6s", "7d"], holes: missed },
  maniac: { flop: dry, fourth: blanks, fifth: river, holes: middlePairs },
};

const topics = {
  turn: ["flush", "brick", "paired", "barrel", "delayed"],
  river: ["thin", "catch", "blocker"],
  exploit: ["station", "nit", "maniac"],
} as const;

function lateSpot(origin: keyof typeof topics, topic: LateTopic, rng: Rng, concepts: readonly ConceptNode[], index: number): TrainingSpot {
  const scenario = FLOP_SCENARIOS.find((s) => s.id === "3bet-bb-vs-btn")!;
  const deal = deals[topic];
  const hole = pick(rng, deal.holes);
  const board = [...deal.flop];
  const draw = (cards: Card[]) => pick(rng, cards.filter((card) => !hole.includes(card) && !board.includes(card)));
  board.push(draw(deal.fourth));
  if (deal.fifth) board.push(draw(deal.fifth));
  const heroSeat = origin === "turn" ? SEAT_OF.BB : SEAT_OF.BTN;
  // advisor 按 handId 淘汰上一手的求解树，避免连续快练一直保留全部 WASM 快照。
  let state = scenarioPreflopLine(initialState(heroSeat, hole, board, index), scenario);
  const play = (action: Action) => { state = applyAction(state, actorOf(state), action); };
  const check = { type: "check" } as const;
  if (topic === "delayed") {
    play(check);
    play(check);
  } else {
    play({ type: "bet", to: Math.round(scenario.pot * 0.33) });
    play({ type: "call" });
  }
  if (deal.fifth) {
    play(check);
    play(check);
    if (topic === "catch" || topic === "maniac") {
      const range = observe(state, SEAT_OF.BB).legal?.betRange;
      if (!range) throw new Error("Missing river bet");
      play({ type: "bet", to: range.max });
    } else play(check);
  }
  const obs = observe(state, heroSeat);
  if (!obs.legal || obs.toAct !== heroSeat) throw new Error("Missing decision point");
  const conceptIds = tagDecision(obs, null, concepts);
  const id = `gen:${origin}:${topic}:${board.join("")}:${hole.join("")}`;
  const label = origin === "turn" ? tr("Turn decision", "转牌决策") : tr("River decision", "河牌决策");
  return { id, origin, topic, heroSeat, obs, conceptIds, label };
}

/**
 * 生成一组可直接交给 SpotTrainer 的局面。
 * focusConceptIds 会优先保留命中标签的题；候选不足时才用相近题补足。
 */
export async function generateSpots(opts: GenerateSpotsOptions): Promise<TrainingSpot[]> {
  const count = Math.max(0, Math.floor(opts.count));
  if (count === 0) return [];
  const origins: NonNullable<GenerateSpotsOptions["origins"]> = opts.origins?.length ? [...new Set(opts.origins)] : ["preflop", "flop"];
  const focus = new Set(opts.focusConceptIds ?? []);
  const concepts = await conceptsOf();
  const out: TrainingSpot[] = [];
  const accepted = new Set<string>();
  const targetModes: ("oop" | "ip-check" | "ip-cbet")[] = ["oop", "ip-check", "ip-cbet"];
  const allPreflopTables = PREFLOP_TABLES_ALL.filter((table) => ["rfi", "vs-rfi", "vs-3bet", "vs-4bet"].includes(table.spot.kind));
  const focusedPreflopTables = allPreflopTables.filter((table) => {
    if (focus.size === 0) return false;
    return [...focus].some((id) =>
      (id === "preflop.rfi" && table.spot.kind === "rfi") ||
      (id.startsWith("preflop.rfi.") && table.spot.kind === "rfi" && id === `preflop.rfi.${table.spot.hero}`) ||
      (id === "preflop.3bet" && table.spot.kind === "vs-3bet") ||
      (id === "preflop.4bet" && table.spot.kind === "vs-4bet") ||
      (id === "preflop.vs3bet" && table.spot.kind === "vs-3bet") ||
      (id === "preflop.vs4bet" && table.spot.kind === "vs-4bet") ||
      (id === "preflop.bb-defense" && table.spot.kind === "vs-rfi" && table.spot.hero === "BB") ||
      (id === "preflop.vs-rfi" && table.spot.kind === "vs-rfi") ||
      (id === "preflop"),
    );
  });
  const forcePreflopFocus = focusedPreflopTables.length > 0 && origins.includes("preflop") && !origins.some((o) => o === "turn" || o === "river");
  const originSchedule = forcePreflopFocus
    ? []
    : origins.length === 1
      ? Array.from({ length: count }, () => origins[0]!)
      : scheduleOf(count, origins.map((value) => ({ value, weight: 1 })), opts.rng);
  const preflopCount = originSchedule.filter((origin) => origin === "preflop").length;
  const preflopSchedule = scheduleOf(
    preflopCount,
    (Object.entries(DEFAULT_SPOT_DISTRIBUTION) as [PreflopSpotBucket, number][]).map(([value, weight]) => ({ value, weight })),
    opts.rng,
  );
  const flopSchedule = scheduleOf(
    originSchedule.filter((origin) => origin === "flop").length,
    ["oop", "ip-check", "ip-cbet"].map((value) => ({ value: value as "oop" | "ip-check" | "ip-cbet", weight: 1 })),
    opts.rng,
  );
  const lateSchedule = new Map<number, LateTopic>();
  const riverFocus = topics.river.filter((topic) => {
    if (topic === "catch") return focus.has("river.bluffcatch");
    return focus.has("river") || (topic === "blocker" && focus.has("river.blocker"));
  });
  for (const origin of ["turn", "river", "exploit"] as const) {
    const indices = originSchedule.flatMap((value, i) => value === origin ? [i] : []);
    if (!indices.length) continue;
    const pool: readonly LateTopic[] = origin === "river" && riverFocus.length ? riverFocus : topics[origin];
    const round = pool.map((value) => ({ value, weight: 1 }));
    const scheduled = scheduleOf<LateTopic>(Math.max(indices.length, pool.length), round, opts.rng);
    indices.forEach((index, i) => lateSchedule.set(index, scheduled[i]!));
  }
  let originCursor = 0;
  let preflopCursor = 0;
  let flopCursor = 0;
  let attempts = 0;
  const maxAttempts = Math.max(80, count * 80);

  while (out.length < count && attempts++ < maxAttempts) {
    const origin = forcePreflopFocus
      ? "preflop"
      : originSchedule[originCursor] ?? origins[0]!;
    if (origin === "turn" || origin === "river" || origin === "exploit") {
      const spot = lateSpot(origin, lateSchedule.get(originCursor)!, opts.rng, concepts, originCursor);
      if (accepted.has(spot.id)) continue;
      accepted.add(spot.id);
      out.push(spot);
      originCursor++;
      continue;
    }
    let candidate: { spot: TrainingSpot; advice: Advice } | null = null;
    if (origin === "preflop") {
      const bucket = forcePreflopFocus ? null : preflopSchedule[preflopCursor];
      const tables = focusedPreflopTables.length > 0
        ? focusedPreflopTables
        : allPreflopTables.filter((table) => !bucket || preflopBucketOf(table) === bucket);
      candidate = await makePreflopCandidate(pick(opts.rng, tables), opts.rng, concepts);
    } else {
      const scenario = pick(opts.rng, FLOP_SCENARIOS);
      const mode = flopSchedule[flopCursor] ?? targetModes[flopCursor % targetModes.length]!;
      const flop = pick(opts.rng, REPRESENTATIVE_FLOPS);
      candidate = await makeFlopCandidate(scenario, mode, flop, opts.rng, concepts);
    }
    if (!candidate || accepted.has(candidate.spot.id)) continue;
    const focused = focus.size === 0 || candidate.spot.conceptIds.some((id) => focus.has(id));
    // 前半段只收命中 focus 的题，后半段允许相近题补足，避免死循环。
    if (focus.size > 0 && !focused && attempts < Math.floor(maxAttempts * 0.55)) continue;
    accepted.add(candidate.spot.id);
    out.push(candidate.spot);
    if (!forcePreflopFocus) {
      originCursor++;
      if (origin === "preflop") preflopCursor++;
      else flopCursor++;
    }
  }
  return out;
}

export { FLOP_SCENARIOS, REPRESENTATIVE_FLOPS };
