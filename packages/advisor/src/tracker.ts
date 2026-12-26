// 范围追踪器：从 Observation 的公开事件回放行动历史，按各决策点的策略频率
// 做贝叶斯收窄，得到每个在局玩家当前的组合级加权范围。
//
// 频率来源（PLAN 7.1）：
// - 翻前：Leakproof 范围表（@pp/strategy 的 rangeOf：权重 = reach × 动作频率）。
//   翻前动作的范围是「该局面下执行该动作的范围」，reach 已含此前动作频率，
//   所以翻前是「设置」而不是「连乘」。
// - 翻牌：L2 解库 FlopSolution 节点里该组合的逐动作频率（乘进权重）。
// - 转/河：L3 用追踪出的双方范围实时求解的子博弈树，同上。
//
// 宽松兜底规则（写在这里也是文档）：
// - 翻前 limp（无人加注时的 call）：用该位置 RFI 表的「非弃牌可玩集」近似，记偏离。
// - 翻前冷跟（冷跟 3bet+ 等表外局面）：用最接近的 vs-rfi 跟注范围近似；没有则 RFI 可玩集。
// - 表里有该动作但频率全 0（例如 SB 对 BTN 只能 3bet-or-fold 时 call）：
//   用该局面全部非弃牌动作范围的并集近似。
// - 翻前全下而表里没有 allin 分支：按该局面 raise 范围近似（记近似说明，不算偏离）。
// - 翻前尺度与表不一致：只记近似说明（动作类型没变，不记偏离）。
// - 翻后动作在树里找不到对应分支（donk/尺度全不匹配）：
//   不收窄、保留原范围，记偏离（offGtoLine）。
// - 树分支走完但该街还有后续动作（超出 expandDepth）：同样记偏离；
//   分支走完且该街恰好结束（如 check-check、fold、allin-call）属正常，不记。
// - 组合不在解面的 hands 里（范围比解面宽）：保留原权重，记近似说明。
// - 某一动作对全部组合频率都是 0：说明该动作在 GTO 里从不发生 → 不收窄、记偏离。
import type { Observation, PublicEvent, SeatIndex, Street } from "@pp/engine";
import { tr } from "@pp/i18n";
import {
  rankIndex,
  SUITS,
  type Card,
  type Suit,
  type WeightedCombo,
} from "@pp/evaluator";
import {
  getPreflopTable,
  positionOf,
  rangeOf,
  VS_4BET_ALLIN_MIN_EFFECTIVE_RATIO,
  type Position6,
  type PreflopSpot,
} from "@pp/strategy";
import { mapBetSize } from "@pp/coach";
import {
  applySuitPermutation,
  suitPermutation,
  type BetTreeConfig,
  type BetTreeName,
  type NodeStrategy,
  type SessionStatus,
  type SolveInput,
  type SolveResult,
} from "@pp/solver";
import {
  allCombos,
  comboMapOf,
  countRangeCombos,
  ensureCombo,
  estimateSolveBytes,
  narrowRange,
  rangeToCombosString,
  solverHandOf,
} from "./ranges";
import { matchScenario } from "./scenarios";
import type {
  FlopSolutionHit,
  ScenarioSpec,
  SolveLibLike,
  SolverLike,
  SolverSessionLike,
} from "./types";

/**
 * L3 迭代时间预算折算用的每组合·迭代耗时（毫秒）。
 * 实测（本机 Node + WASM，~840 组合的 SRP 转牌）：default 树转牌 ≈0.16ms/combo-iter；
 * medium/lite 的转/河子树同构且更小 ≈0.06；河牌浅树 ≈0.0006。
 * 取偏保守的常数把「时间预算」换成迭代上限：宽范围自动收紧、窄范围给足迭代。
 */
const MS_PER_ITER_PER_COMBO: Record<"turn" | "river", Record<BetTreeName, number>> = {
  turn: { default: 0.16, medium: 0.06, lite: 0.06 },
  river: { default: 0.0006, medium: 0.0006, lite: 0.0006 },
};
/** 迭代数下限：组合极大时预算折算可能只剩几次，至少留个位数。 */
const MIN_SOLVE_ITERS = 8;

export interface TrackLimits {
  maxMemoryBytes: number;
  maxCombosTotal: number;
  scenarioPotTolerance: number;
  scenarioStackTolerance: number;
  solve: {
    targetExploitabilityPct?: number;
    maxIterations?: number;
    expandDepth?: number;
    /** 转牌单次求解时间预算（毫秒）；渐进会话里为 advise 的最长等待时间。 */
    turnMsBudget?: number;
    /** 河牌单次求解时间预算（毫秒）。 */
    riverMsBudget?: number;
    /** 渐进会话每批连续迭代数（批间让出事件循环）。 */
    stepBatchIters?: number;
  };
}

export interface TrackEnv {
  solveLib: SolveLibLike;
  /** null = L3 不可用（联机端不跑求解器时传 null）。 */
  solver: SolverLike | null;
  scenarios: readonly ScenarioSpec[];
  limits: TrackLimits;
  /** 解库缓存（advisor 持有，跨 advise 调用复用）。 */
  libCache: Map<string, Promise<FlopSolutionHit>>;
  /** L3 求解缓存：key = 街+牌面+pot+筹码+双方范围串；牌一发下来 prewarm 就建。 */
  solveCache: Map<string, Promise<SolveResult>>;
  /**
   * 渐进求解会话管理（advisor 持有，跨 trackHand 调用复用）。
   * 提供且 solver 实现 startSession 时转/河走渐进路径；缺省回退一次性 solve。
   */
  sessions?: SessionManager;
  /** solveSpec 路径需要的下注树加载器（缺省 = @pp/solver 的 loadBetTree）。 */
  loadBetTree: (name: BetTreeName) => Promise<BetTreeConfig>;
}

// ── 渐进求解会话（T-19：发牌即预热 + 后台持续迭代）──────────────

/** 会话管理器持有的一个渐进求解条目。 */
export interface SessionEntry {
  readonly key: string;
  readonly street: "turn" | "river";
  /** open() 完成后非空。 */
  session: SolverSessionLike | null;
  /** 最近一次 step 的状态；尚未跑过 step 为 null。 */
  status: SessionStatus | null;
  error: unknown | null;
  /** 后台步进循环已结束（收敛/出错/被释放）。 */
  done: boolean;
  disposed: boolean;
  /** 等待方订阅：每次步进完成或 done/error 变化时回调（管理器内部用）。 */
  readonly listeners: Set<() => void>;
  /** 等下一次步进完成或结束，至多 ms 毫秒。 */
  waitNext(ms: number): Promise<void>;
}

export interface SessionManager {
  /**
   * 取或建一个会话：同 key 直接复用；同一条街不同 key 的旧会话先释放
   * （同一街同时最多 1 个会话——内存上限）。
   * 注意不能按「新会话就清全部」：河牌阶段的 trackHand 每次回放都要先经转牌
   * 会话拿快照来收窄转牌动作，转牌会话必须活到本手结束（换手 disposeAll）。
   */
  ensure(opts: {
    key: string;
    street: "turn" | "river";
    maxIters: number;
    open: () => Promise<SolverSessionLike>;
  }): SessionEntry;
  /** 释放全部会话（换手时调用）。 */
  disposeAll(): void;
}

/** 会话管理器：后台 pump 循环逐批 step，批间 setTimeout(0) 让出事件循环。 */
export function createSessionManager(opts: { batchIters?: number } = {}): SessionManager {
  const batchIters = Math.max(1, Math.floor(opts.batchIters ?? 4));
  const byKey = new Map<string, SessionEntry>();
  const yieldLoop = () => new Promise<void>((r) => setTimeout(r, 0));
  const notify = (e: SessionEntry) => {
    for (const f of e.listeners) f();
  };
  const disposeEntry = (e: SessionEntry) => {
    if (e.disposed) return;
    e.disposed = true;
    e.done = true;
    try {
      void e.session?.dispose();
    } catch {
      // 释放失败不阻塞调度
    }
    notify(e);
  };
  const pump = async (
    e: SessionEntry,
    maxIters: number,
    open: () => Promise<SolverSessionLike>,
  ) => {
    try {
      const s = await open();
      if (e.disposed) {
        void s.dispose();
        return;
      }
      e.session = s;
      while (!e.disposed) {
        if (e.status?.converged || (e.status?.iterations ?? 0) >= maxIters) break;
        e.status = await s.step(batchIters);
        notify(e);
        if (e.status.converged || e.status.iterations >= maxIters) break;
        await yieldLoop();
      }
    } catch (err) {
      e.error = err;
      notify(e);
    } finally {
      e.done = true;
      notify(e);
    }
  };
  return {
    ensure({ key, street, maxIters, open }) {
      const hit = byKey.get(key);
      if (hit && !hit.disposed) return hit;
      byKey.delete(key);
      for (const [k, e] of byKey) {
        if (e.street === street) {
          byKey.delete(k);
          disposeEntry(e);
        }
      }
      const listeners = new Set<() => void>();
      const e: SessionEntry = {
        key,
        street,
        session: null,
        status: null,
        error: null,
        done: false,
        disposed: false,
        listeners,
        waitNext(ms: number) {
          if (e.done || e.error != null) return Promise.resolve();
          return new Promise((resolve) => {
            const done = () => {
              clearTimeout(timer);
              listeners.delete(done);
              resolve();
            };
            const timer = setTimeout(done, ms);
            listeners.add(done);
          });
        },
      };
      byKey.set(key, e);
      void pump(e, maxIters, open);
      return e;
    },
    disposeAll() {
      for (const e of byKey.values()) disposeEntry(e);
      byKey.clear();
    },
  };
}

interface PlayerTrack {
  seat: SeatIndex;
  folded: boolean;
  allIn: boolean;
  combos: Map<string, WeightedCombo>;
}

/** 一条街开始时的快照（pot/筹码/范围），L3 子博弈求解的输入来源。 */
export interface StreetSnapshot {
  pot: number;
  stacks: Record<SeatIndex, number>;
  ranges: Record<SeatIndex, WeightedCombo[]>;
}

export interface TrackResult {
  heroSeat: SeatIndex;
  /** 仍在牌局中的座位的当前加权范围（对手已扣公共牌+hero底牌，hero 只扣公共牌）。 */
  ranges: Map<SeatIndex, WeightedCombo[]>;
  foldedSeats: SeatIndex[];
  offGtoLine: boolean;
  /** 全部近似/兜底说明（去重）。 */
  notes: string[];
  /** 座位 → 位置（人数不在 2..6 时为 null）。 */
  positions: Map<SeatIndex, Position6> | null;
  /** 翻前加注/下注次数与最后一次加注者。 */
  preflopRaises: number;
  lastRaiser: SeatIndex | null;
  /** 当前在局且未弃牌恰好 2 人。 */
  headsUp: boolean;
  /** 翻后先/后行动方（单挑时非 null）。 */
  oopSeat: SeatIndex | null;
  ipSeat: SeatIndex | null;
  /** 命中的解库场景（未命中 = 解库未覆盖 → L4 的理由之一）。 */
  scenario: ScenarioSpec | null;
  /** 当前街开始时的快照。 */
  streetStart: StreetSnapshot | null;
  /** 当前决策节点（L2/L3 树还有效覆盖时非空，且 player 应是 hero 一侧）。 */
  node: NodeStrategy | null;
  nodeSuit: "rep" | "actual" | null;
  /** hero 底牌在 node.hands 口径下的手牌名（rep=代表翻牌花色；actual=实际花色）。 */
  heroHandName: string | null;
  /** L2 解库命中（含 exact 翻牌标记与代表翻牌）。 */
  libHit: FlopSolutionHit | null;
  /** 本街 L3 解（已解出时非空）。 */
  solve: SolveResult | null;
  /** L3 被内存门禁拦下的原因；null = 未被拦。 */
  solveGated: string | null;
  /** 等待求解器的累计耗时（毫秒）。 */
  solveMs: number;
}

type ActionEvent = Extract<PublicEvent, { type: "action" }>;

function removeBlockedMap(m: Map<string, WeightedCombo>, dead: readonly Card[]): void {
  if (dead.length === 0) return;
  const s = new Set(dead);
  for (const [k, wc] of m) {
    if (s.has(wc.cards[0]) || s.has(wc.cards[1])) m.delete(k);
  }
}

/** 若干动作范围的并集（权重 = 各动作频率之和，封顶 1；这些动作互斥所以可加）。 */
function unionRanges(lists: readonly WeightedCombo[][]): WeightedCombo[] {
  const acc = new Map<string, WeightedCombo>();
  for (const list of lists) {
    for (const wc of list) {
      const k = `${wc.cards[0]}|${wc.cards[1]}`;
      const cur = acc.get(k);
      acc.set(k, { cards: wc.cards, weight: Math.min(1, (cur?.weight ?? 0) + wc.weight) });
    }
  }
  return [...acc.values()];
}

/** 某局面全部非弃牌动作的范围并集（「表外动作」的可玩集兜底）。 */
function nonFoldUnion(spot: PreflopSpot): WeightedCombo[] {
  return unionRanges([
    rangeOf(spot, "call"),
    rangeOf(spot, "raise"),
    rangeOf(spot, "allin"),
  ]);
}

/** 翻前某个行动者的局面（与 classifyPreflopSpot 同规则，但可对任意座位任意时点）。 */
function spotForActor(
  seat: SeatIndex,
  priorActs: readonly ActionEvent[],
  positions: Map<SeatIndex, Position6>,
  startStacks: ReadonlyMap<SeatIndex, number>,
): PreflopSpot | null {
  const raiseEvents = priorActs.filter(
    (e) => e.action.type === "raise" || e.action.type === "bet",
  );
  const raisers = raiseEvents.map((e) => e.seat);
  const pos = (s: SeatIndex): Position6 => positions.get(s)!;
  switch (raisers.length) {
    case 0:
      return { kind: "rfi", hero: pos(seat) };
    case 1:
      return raisers[0] === seat
        ? null
        : { kind: "vs-rfi", hero: pos(seat), opener: pos(raisers[0]!) };
    case 2:
      return raisers[0] === seat
        ? { kind: "vs-3bet", hero: pos(seat), threeBettor: pos(raisers[1]!) }
        : null;
    case 3: {
      if (raisers[1] !== seat) return null;
      // 与 classifyPreflopSpot 同规则：4bet 全下（事件 allIn 或加到 ≥ 有效筹码
      // ×VS_4BET_ALLIN_MIN_EFFECTIVE_RATIO）→ facing:"allin"，否则缺省（定尺）。
      const fourBet = raiseEvents[2]!;
      const a = fourBet.action;
      const effective = Math.min(
        startStacks.get(seat) ?? 0,
        startStacks.get(raisers[2]!) ?? 0,
      );
      const allin =
        fourBet.allIn ||
        ((a.type === "raise" || a.type === "bet") &&
          a.to >= effective * VS_4BET_ALLIN_MIN_EFFECTIVE_RATIO);
      return {
        kind: "vs-4bet",
        hero: pos(seat),
        fourBettor: pos(raisers[2]!),
        ...(allin ? { facing: "allin" as const } : {}),
      };
    }
    case 4:
      return raisers[2] === seat
        ? { kind: "vs-5bet", hero: pos(seat), fiveBettor: pos(raisers[3]!) }
        : null;
    default:
      return null;
  }
}

const SUIT_TIE: readonly Suit[] = ["s", "h", "d", "c"];

/**
 * 近似翻牌（与代表翻牌不同构）下的 best-effort 花色置换：
 * 两副翻牌各按规范序（点数降序、同点 s>h>d>c）排好后逐位对齐，
 * rep[i] 的花色 → actual[i] 的花色，剩余花色补齐成双射。
 * 不是同构映射（本身就是近似），只用于把解库组合映回实际花色口径。
 */
export function suitPermutationLoose(
  repFlop: readonly Card[],
  actualFlop: readonly Card[],
): Record<Suit, Suit> {
  const sort = (cs: readonly Card[]) =>
    [...cs].sort(
      (a, b) =>
        rankIndex(b) - rankIndex(a) ||
        SUIT_TIE.indexOf(b[1] as Suit) - SUIT_TIE.indexOf(a[1] as Suit),
    );
  const rs = sort(repFlop);
  const as = sort(actualFlop);
  const perm = new Map<Suit, Suit>();
  for (let i = 0; i < Math.min(3, rs.length, as.length); i++) {
    perm.set(rs[i]![1] as Suit, as[i]![1] as Suit);
  }
  const usedTo = new Set(perm.values());
  const restTo = SUITS.filter((s) => !usedTo.has(s));
  let k = 0;
  for (const s of SUITS) {
    if (!perm.has(s)) perm.set(s, restTo[k++]!);
  }
  return Object.fromEntries(perm) as Record<Suit, Suit>;
}

/** hands 数组 → 名字索引（"AhKh" → 下标）。 */
function handIndex(node: NodeStrategy): Map<string, number> {
  const m = new Map<string, number>();
  node.hands?.forEach((h, i) => m.set(h.hand.split(":")[0]!, i));
  return m;
}

/** 组合 → 节点 hands 的下标；两种牌序都试（solver 输出固定降序，防御性兜底）。 */
function findComboIdx(
  idx: ReadonlyMap<string, number>,
  c1: Card,
  c2: Card,
  suit: "rep" | "actual",
  invPerm: Record<Suit, Suit> | null,
): number {
  let name = solverHandOf(c1, c2);
  if (suit === "rep" && invPerm) name = applySuitPermutation(name, invPerm);
  const hit = idx.get(name);
  if (hit !== undefined) return hit;
  const swapped = `${name.slice(2, 4)}${name.slice(0, 2)}`;
  return idx.get(swapped) ?? -1;
}

function actionLabel(e: ActionEvent): string {
  const t = e.action.type;
  const amt = "to" in e.action ? ` ${e.action.to}` : "";
  return tr(`Seat ${e.seat} ${t}${amt}`, `${e.seat} 号位${t}${amt}`);
}

/** 事件动作 → 树节点动作下标（含尺度映射近似说明）；找不到返回 null。 */
function matchNodeAction(
  e: ActionEvent,
  node: NodeStrategy,
  potBefore: number,
  actionScale = 1,
): { idx: number; note: string | null } | null {
  const acts = node.actions ?? [];
  const a = e.action;
  const isWager = a.type === "bet" || a.type === "raise";
  // 候选种类：全下优先匹配 allin；否则先同类型再放宽到其它下注类。
  const kinds = !isWager
    ? [a.type]
    : e.allIn
      ? a.type === "bet"
        ? (["allin", "bet"] as const)
        : (["allin", "raise"] as const)
      : a.type === "bet"
        ? (["bet", "allin"] as const)
        : (["raise", "allin", "bet"] as const);
  let cands: { i: number; amount?: number; kind: string }[] = [];
  for (const k of kinds) {
    cands = acts
      .map((x, i) => ({ i, kind: x.kind, amount: x.amount }))
      .filter((x) => x.kind === k);
    if (cands.length > 0) break;
  }
  if (cands.length === 0) return null;
  let pick = cands[0]!;
  let note: string | null = null;
  if (isWager && "to" in a) {
    // 下注/加注：按「to（本街总下注额）对应底池比例」伪谐波映射到候选尺度，取权重最大分支。
    const scaledPot = Math.max(1, potBefore * actionScale);
    const sizes = cands.map((c) => (c.amount ?? 0) / scaledPot);
    const m = mapBetSize((a.to * actionScale) / scaledPot, sizes);
    let jmax = 0;
    m.weights.forEach((w, j) => {
      if (w > (m.weights[jmax] ?? 0)) jmax = j;
    });
    const ci = sizes.indexOf(m.mapped[jmax]!);
    pick = cands[ci >= 0 ? ci : 0]!;
    if (m.approximated) note = `${actionLabel(e)} ${m.note}`;
  }
  if (pick.kind !== a.type) {
    note =
      note ??
      tr(
        `${actionLabel(e)} approximated as ${pick.kind}`,
        `${actionLabel(e)} 按 ${pick.kind} 近似`,
      );
  }
  return { idx: pick.i, note };
}

/**
 * 回放 obs.events，得到追踪结果。obs 可以是任何时刻的视图；
 * 结果的 node 指向下一个决策点（若仍在树覆盖内）。
 * 纯函数式：除 env.libCache / env.solveCache 两个缓存外不改外部状态。
 */
export async function trackHand(obs: Observation, env: TrackEnv): Promise<TrackResult> {
  const heroSeat = obs.seat;
  const heroHole: Card[] = obs.holeCards ?? [];
  const start = obs.events.find((e) => e.type === "hand-start");
  const activeSeats: SeatIndex[] =
    start && start.type === "hand-start"
      ? start.seats.map((s) => s.seat)
      : obs.seats.filter((s) => s.inHand || s.folded).map((s) => s.seat);
  const startStacks = new Map<SeatIndex, number>(
    start && start.type === "hand-start" ? start.seats.map((s) => [s.seat, s.stack]) : [],
  );

  let positions: Map<SeatIndex, Position6> | null = null;
  try {
    positions = new Map(activeSeats.map((s) => [s, positionOf(s, obs.button, activeSeats)]));
  } catch {
    positions = null;
  }

  const players = new Map<SeatIndex, PlayerTrack>();
  for (const seat of activeSeats) {
    const combos = comboMapOf(allCombos());
    if (seat !== heroSeat) removeBlockedMap(combos, heroHole); // hero 知道对手不可能有自己的牌
    players.set(seat, { seat, folded: false, allIn: false, combos });
  }

  const notes: string[] = [];
  const note = (s: string) => {
    if (!notes.includes(s)) notes.push(s);
  };
  let offGtoLine = false;

  let street: Street = "preflop";
  const committedNow = new Map<SeatIndex, number>(); // 本街各家总下注
  const committedTotal = new Map<SeatIndex, number>(); // 之前各街累计
  const priorActs: ActionEvent[] = []; // 翻前已发生的行动
  let preflopRaises = 0;
  let lastRaiser: SeatIndex | null = null;
  let streetPotStart = 0;
  const boardNow: Card[] = []; // 回放到当前事件为止已发出的公共牌

  let headsUp = false;
  let oopSeat: SeatIndex | null = null;
  let ipSeat: SeatIndex | null = null;
  let scenario: ScenarioSpec | null = null;
  let streetStart: StreetSnapshot | null = null;
  let node: NodeStrategy | null = null;
  /** 本街树分支已走完（无更深子节点）；只有同街后续动作才说明真的出树。 */
  let depthExhausted = false;
  let nodeSuit: "rep" | "actual" | null = null;
  let invPerm: Record<Suit, Suit> | null = null;
  let nodeIdx: Map<string, number> | null = null;
  let libHit: FlopSolutionHit | null = null;
  let solve: SolveResult | null = null;
  let solveMs = 0;
  let solveGated: string | null = null;

  const flushStreet = () => {
    for (const [s, v] of committedNow) {
      committedTotal.set(s, (committedTotal.get(s) ?? 0) + v);
    }
    committedNow.clear();
  };
  const totalCommitted = (s: SeatIndex) => committedTotal.get(s) ?? 0;
  const potNow = () => {
    let p = streetPotStart;
    for (const v of committedNow.values()) p += v;
    return p;
  };
  const snapshot = (): StreetSnapshot => {
    const ranges: Record<SeatIndex, WeightedCombo[]> = {};
    const stacks: Record<SeatIndex, number> = {};
    for (const p of players.values()) {
      if (p.folded) continue;
      ranges[p.seat] = [...p.combos.values()];
      stacks[p.seat] = (startStacks.get(p.seat) ?? 0) - totalCommitted(p.seat);
    }
    return { pot: streetPotStart, stacks, ranges };
  };

  /** 翻后先行动方：从按钮顺时针数第一家（按钮自己记 dist=modulus 即最后）。 */
  const postflopOrder = (s: SeatIndex): number => {
    const modulus = Math.max(...activeSeats, obs.button) + 1;
    const d = (s - obs.button + modulus) % modulus;
    return d === 0 ? modulus : d;
  };

  /** 新一条街：扣新发的公共牌、算 oop/ip、配场景、按需触发 L3 求解。 */
  const enterStreet = async (newStreet: Exclude<Street, "preflop">, newCards: Card[]) => {
    flushStreet();
    street = newStreet;
    boardNow.push(...newCards);
    streetPotStart = 0;
    for (const v of committedTotal.values()) streetPotStart += v;
    node = null;
    nodeIdx = null;
    invPerm = null;
    depthExhausted = false;

    for (const p of players.values()) removeBlockedMap(p.combos, newCards);
    streetStart = snapshot();

    const live = [...players.values()].filter((p) => !p.folded);
    headsUp = live.length === 2;
    if (!headsUp || !positions) return;
    const [a, b] = live;
    oopSeat = postflopOrder(a!.seat) < postflopOrder(b!.seat) ? a!.seat : b!.seat;
    ipSeat = oopSeat === a!.seat ? b!.seat : a!.seat;

    if (newStreet === "flop") {
      // 场景匹配：单挑 + 加注次数受支持 + 位置角色一致 + pot/筹码接近。
      const kind = preflopRaises === 1 ? "srp" : preflopRaises === 2 ? "3bet" : null;
      if (kind && lastRaiser !== null) {
        const callerSeat = lastRaiser === oopSeat ? ipSeat : oopSeat;
        // 解库场景统一按 1bb=100 筹码生成；实战桌可以使用任意盲注，
        // 因此匹配前先换算到解库的筹码单位（默认桌是 1/2）。
        const scenarioScale = 100 / Math.max(1, obs.bigBlind);
        scenario = matchScenario({
          scenarios: env.scenarios,
          kind,
          aggressorPos: positions.get(lastRaiser)!,
          callerPos: positions.get(callerSeat!)!,
          pot: streetPotStart * scenarioScale,
          effectiveStack: Math.min(
            (startStacks.get(oopSeat!) ?? 0) - totalCommitted(oopSeat!),
            (startStacks.get(ipSeat!) ?? 0) - totalCommitted(ipSeat!),
          ) * scenarioScale,
          potTol: env.limits.scenarioPotTolerance,
          stackTol: env.limits.scenarioStackTolerance,
        });
      }
      if (!scenario) return;
      const flop = newCards; // 事件里刚发的三张公共牌（obs.board 可能已含转/河牌）
      const key = `${scenario.id}|${flop.join("")}`;
      let hitP = env.libCache.get(key);
      if (!hitP) {
        hitP = env.solveLib.load(scenario.id, flop);
        env.libCache.set(key, hitP);
      }
      try {
        libHit = await hitP;
      } catch {
        // 该翻牌没有解：本街不收窄（只扣公共牌阻断），但场景仍有效，
        // 转/河继续用 L3 实时求解（范围是翻前口径，记近似说明）。
        note(tr("Flop not solved; ranges not narrowed on flop action", "翻牌未求解，范围未按翻牌行动收窄"));
        libHit = null;
        return;
      }
      let perm: Record<Suit, Suit>; // rep→actual
      try {
        perm = suitPermutation(libHit.flop, flop); // 同构精确映射
      } catch {
        perm = suitPermutationLoose(libHit.flop, flop); // 近似翻牌：按位对齐
      }
      invPerm = Object.fromEntries(
        Object.entries(perm).map(([k, v]) => [v, k]),
      ) as Record<Suit, Suit>;
      node = libHit.solution.root;
      nodeSuit = "rep";
      if (node.kind !== "decision") node = null;
      else nodeIdx = handIndex(node);
      if (!libHit.exact) {
        note(
          tr(
            "Approximated flop (mapped to closest representative flop)",
            "近似翻牌（映射到最近的代表翻牌）",
          ),
        );
      }
      return;
    }

    // 转/河：L3 实时求解子博弈（范围 = 街开始时的追踪范围）。
    if (!env.solver || !scenario) return;
    const snap = streetStart;
    const oopRange = comboMapOf(snap.ranges[oopSeat!] ?? []);
    const ipRange = comboMapOf(snap.ranges[ipSeat!] ?? []);
    // hero 的真实手牌必须出现在自己的求解范围里（否则解面里查不到这手牌）。
    if (obs.holeCards) {
      ensureCombo(heroSeat === oopSeat ? oopRange : ipRange, obs.holeCards, 0.02);
    }
    if (oopRange.size === 0 || ipRange.size === 0) {
      solveGated = tr("Tracked range is empty; cannot solve", "追踪范围为空，无法求解");
      return;
    }
    const eff = Math.min(snap.stacks[oopSeat!] ?? 0, snap.stacks[ipSeat!] ?? 0);
    if (eff <= 0) {
      solveGated = tr("Effective stack is 0", "有效筹码为 0");
      return;
    }
    const oopStr = rangeToCombosString([...oopRange.values()]);
    const ipStr = rangeToCombosString([...ipRange.values()]);
    const combosTotal = countRangeCombos(oopStr) + countRangeCombos(ipStr);
    // 迭代预算：每街时间预算 ÷ 组合数折算（宽范围自动收紧），再被 solve.maxIterations 封顶。
    // 解决「0.5% 可剥削度目标在宽范围转牌要跑几百次迭代 ≈ 30s+」的问题（T-18 返工 1）。
    const msBudget =
      newStreet === "river"
        ? (env.limits.solve.riverMsBudget ?? 800)
        : (env.limits.solve.turnMsBudget ?? 5000);
    // 一次性求解路径的迭代上限：本街时间预算 ÷（组合数×每组合迭代耗时），再被 maxIterations 封顶。
    // 解决「0.5% 可剥削度目标在宽范围转牌要跑几百次迭代 ≈ 30s+」的问题（T-18 返工 1）。
    const cappedIters = (tree: BetTreeName) =>
      Math.min(
        env.limits.solve.maxIterations ?? 600,
        Math.max(
          MIN_SOLVE_ITERS,
          Math.floor(
            msBudget /
              Math.max(
                1,
                combosTotal *
                  (MS_PER_ITER_PER_COMBO[newStreet][tree] ??
                    MS_PER_ITER_PER_COMBO[newStreet].default),
              ),
          ),
        ),
      );
    const baseInput = (tree: BetTreeName): SolveInput => ({
      oopRange: oopStr,
      ipRange: ipStr,
      board: boardNow.slice(),
      pot: snap.pot,
      effectiveStack: eff,
      betTree: tree,
      ...(env.limits.solve.targetExploitabilityPct !== undefined
        ? { targetExploitabilityPct: env.limits.solve.targetExploitabilityPct }
        : {}),
      maxIterations: cappedIters(tree),
    });
    // 内存门禁：注入的 estimateMemory 优先，否则内置按组合数估算；超上限先降 lite。
    const estimate = async (input: SolveInput): Promise<number> => {
      if (env.solver?.estimateMemory) return env.solver.estimateMemory(input);
      return estimateSolveBytes(input);
    };
    let treeName: BetTreeName = (scenario.betTree as BetTreeName) ?? "default";
    let input = baseInput(treeName);
    let est = await estimate(input);
    if (
      (est > env.limits.maxMemoryBytes || combosTotal > env.limits.maxCombosTotal) &&
      treeName !== "lite"
    ) {
      treeName = "lite";
      input = baseInput(treeName);
      est = await estimate(input);
    }
    if (est > env.limits.maxMemoryBytes || combosTotal > env.limits.maxCombosTotal) {
      solveGated = tr(
        `Estimated memory ${Math.round(est / 1048576)}MB / ${combosTotal} combos exceeds limit`,
        `预估内存 ${Math.round(est / 1048576)}MB / 组合 ${combosTotal} 超上限`,
      );
      note(tr("L3 memory limit reached; fell back", "L3 超内存门禁，降级"));
      return;
    }
    const cacheKey = [
      obs.handId,
      street,
      boardNow.join(""),
      snap.pot,
      eff,
      treeName,
      input.oopRange,
      input.ipRange,
    ].join("|");
    const t0 = performance.now();
    try {
      if (env.sessions && env.solver!.startSession) {
        // 渐进会话：同输入复用（prewarm 已开的直接挂上去），后台泵持续迭代。
        // 这里等收敛或本街预算耗尽，再取当前快照（T-19）。
        const maxIters = env.limits.solve.maxIterations ?? 600;
        const entry = env.sessions.ensure({
          key: cacheKey,
          street: newStreet === "river" ? "river" : "turn",
          maxIters,
          open: async () =>
            env.solver!.startSession!({
              ...input,
              betTree: await env.loadBetTree(treeName),
              expandDepth: env.limits.solve.expandDepth ?? 2,
              compression: true,
              maxIterations: maxIters,
            }),
        });
        while (!entry.status?.converged && !entry.done) {
          if (entry.error != null) throw entry.error;
          const remaining = msBudget - (performance.now() - t0);
          if (remaining <= 0) break;
          await entry.waitNext(remaining);
        }
        if (entry.error != null) throw entry.error;
        if (!entry.session) {
          throw new Error(tr("Solver session failed to initialize within budget", "求解会话未能在预算内建立"));
        }
        solve = await entry.session.snapshot();
        if (!entry.status?.converged) {
          const label = newStreet === "river" ? tr("River", "河牌") : tr("Turn", "转牌");
          note(
            tr(
              `${label} solve not fully converged (${solve.exploitabilityPct.toFixed(2)}% exploitability)`,
              `${label}求解未完全收敛（可剥削度 ${solve.exploitabilityPct.toFixed(2)}%）`,
            ),
          );
        }
      } else {
        // 无会话接口的实现（测试假实现等）：一次性求解，沿用求解缓存。
        let p = env.solveCache.get(cacheKey);
        if (!p) {
          p = (async () => {
            if (env.solver!.solveSpec) {
              const cfg = await env.loadBetTree(treeName);
              return env.solver!.solveSpec({
                ...input,
                betTree: cfg,
                expandDepth: env.limits.solve.expandDepth ?? 2,
                compression: true,
              });
            }
            return env.solver!.solve(input);
          })();
          env.solveCache.set(cacheKey, p);
        }
        solve = await p;
      }
    } catch (err) {
      const errMsg = String(err instanceof Error ? err.message : err);
      solveGated = tr(`Solve failed: ${errMsg}`, `求解失败：${errMsg}`);
      note(solveGated);
      return;
    } finally {
      solveMs += performance.now() - t0;
    }
    node = solve.root;
    nodeSuit = "actual";
    if (node.kind !== "decision") node = null;
    else nodeIdx = handIndex(node);
  };

  /** 翻后一次行动：匹配树分支、按频率收窄、下降一层。 */
  const postflopAction = (e: ActionEvent) => {
    const p = players.get(e.seat);
    if (!p || p.folded) {
      committedNow.set(e.seat, e.committed);
      return;
    }
    const potBefore = potNow();
    committedNow.set(e.seat, e.committed);
    if (e.allIn) p.allIn = true;
    if (e.action.type === "fold") {
      p.folded = true;
      return;
    }
    if (!node || node.kind !== "decision") {
      // 树分支走完后同街还有动作 = 真的超出 expandDepth → 记偏离。
      // （树走完但该街恰好结束——check-check/fold/allin-call——不记。）
      if (depthExhausted) {
        offGtoLine = true;
        note(tr("Past solver tree depth; stopped narrowing ranges this street", "超出解库/求解展开深度，本街范围停止收窄"));
      }
      return; // 无树可用：范围停在翻前口径
    }
    const expectedSide = e.seat === oopSeat ? "oop" : e.seat === ipSeat ? "ip" : null;
    if (node.player !== expectedSide) {
      // 行动方与树不一致（树走岔了），停止本街收窄。
      node = null;
      offGtoLine = true;
      note(tr("Acting player mismatched solve tree; stopped narrowing ranges this street", "行动方与解树不符，本街范围停止收窄"));
      return;
    }
    const match = matchNodeAction(
      e,
      node,
      potBefore,
      nodeSuit === "rep" ? 100 / Math.max(1, obs.bigBlind) : 1,
    );
    if (!match) {
      offGtoLine = true;
      note(tr(`${actionLabel(e)} not in solve tree; kept previous range`, `${actionLabel(e)} 不在解树动作里，保留原范围`));
      node = null;
      return;
    }
    if (match.note) note(match.note);
    const idx = match.idx;
    const idxMap = nodeIdx!;
    const hands = node.hands!;
    const suits = nodeSuit!;
    const perm = invPerm;
    const narrowed = narrowRange(p.combos, (_k, wc) => {
      const hi = findComboIdx(idxMap, wc.cards[0], wc.cards[1], suits, perm);
      if (hi < 0) return undefined; // 组合不在解面 → 保留权重
      return hands[hi]!.freqs[idx] ?? 0;
    });
    if (!narrowed) {
      offGtoLine = true;
      note(tr(`${actionLabel(e)} has 0% frequency in solve; kept previous range`, `${actionLabel(e)} 在解面里频率全为 0，保留原范围`));
    }
    const child = node.children?.[idx];
    if (child && child.kind === "decision" && child.hands?.length) {
      node = child;
      nodeIdx = handIndex(child);
    } else {
      node = null; // 展开深度用完：暂记 flag，同街再有动作才报偏离
      depthExhausted = true;
    }
  };

  /** 翻前一次行动：按表「设置」范围（reach 已含此前频率）。 */
  const preflopAction = (e: ActionEvent) => {
    const p = players.get(e.seat);
    committedNow.set(e.seat, e.committed);
    if (!p || p.folded) return;
    if (e.allIn) p.allIn = true;
    const t = e.action.type;
    if (t === "fold") {
      p.folded = true;
      priorActs.push(e);
      return;
    }
    if (t === "check") {
      priorActs.push(e);
      return; // 大盲免费过牌：不收窄
    }
    if (t === "raise" || t === "bet") {
      preflopRaises++;
      lastRaiser = e.seat;
    }
    if (!positions) {
      note(tr("Table size/positions unavailable; preflop ranges not narrowed", "人数/位置不可用，翻前范围未收窄"));
      priorActs.push(e);
      return;
    }
    const spot = spotForActor(e.seat, priorActs, positions, startStacks);
    const setRange = (combos: WeightedCombo[]) => {
      const m = comboMapOf(combos);
      removeBlockedMap(m, heroSeat === e.seat ? [] : heroHole);
      // 注意：只能扣「已发出」的公共牌。obs.board 是终局全量——转/河视角回放时
      // 会把还没发的转/河牌错剔掉，导致同一街的求解输入随观察时点漂移（缓存 miss）。
      removeBlockedMap(m, boardNow);
      p.combos = m;
    };
    if (t === "call") {
      const raisers = priorActs.filter(
        (x) => x.action.type === "raise" || x.action.type === "bet",
      ).length;
      if (raisers === 0) {
        // limp：表里没有 → RFI 可玩集近似。
        const rfi: PreflopSpot = { kind: "rfi", hero: positions.get(e.seat)! };
        const u = nonFoldUnion(rfi);
        if (u.length > 0) setRange(u);
        offGtoLine = true;
        note(tr("Limp is off the GTO line; approximated with RFI playable range", "溜入（limp）不在 GTO 主线，按 RFI 可玩集近似"));
      } else if (spot) {
        const r = rangeOf(spot, "call");
        if (r.length > 0) {
          setRange(r);
        } else {
          const u = nonFoldUnion(spot);
          if (u.length > 0) setRange(u);
          offGtoLine = true;
          note(tr("Call not in chart for this spot; approximated with non-fold union", "该局面下 call 不在表内，按非弃牌并集近似"));
        }
      } else {
        // 冷跟 3bet+：用对首个加注者的 vs-rfi 跟注范围近似。
        const first = priorActs.find(
          (x) => x.action.type === "raise" || x.action.type === "bet",
        )!;
        const approx: PreflopSpot = {
          kind: "vs-rfi",
          hero: positions.get(e.seat)!,
          opener: positions.get(first.seat)!,
        };
        const r = rangeOf(approx, "call");
        const u = r.length > 0 ? r : nonFoldUnion({ kind: "rfi", hero: positions.get(e.seat)! });
        if (u.length > 0) setRange(u);
        offGtoLine = true;
        note(tr("Cold-calling a raise is off-tree; approximated with vs-RFI calling range", "冷跟加注不在主线，按 vs-rfi 跟注范围近似"));
      }
    } else {
      // bet/raise（含全下）
      const name = e.allIn ? "allin" : "raise";
      if (spot) {
        let r = rangeOf(spot, name);
        if (r.length === 0 && name === "allin") {
          r = rangeOf(spot, "raise");
          if (r.length > 0) note(tr("All-in approximated with raise range for this spot", "全下按该局面加注范围近似"));
        }
        if (r.length > 0) {
          setRange(r);
          const table = getPreflopTable(spot);
          if (
            !e.allIn &&
            table?.raiseSizeBb !== undefined &&
            "to" in e.action &&
            Math.abs(e.action.to - table.raiseSizeBb * obs.bigBlind) > 1
          ) {
            note(
              tr(
                `Preflop raise size differs from chart (${e.action.to} vs ${table.raiseSizeBb}bb)`,
                `翻前加注尺度偏离表（${e.action.to} vs ${table.raiseSizeBb}bb）`,
              ),
            );
          }
        } else {
          const u = nonFoldUnion(spot);
          if (u.length > 0) setRange(u);
          offGtoLine = true;
          note(tr("Raise action not in chart; approximated with non-fold union", "该加注动作不在表内，按非弃牌并集近似"));
        }
      } else {
        offGtoLine = true;
        note(tr("Preflop raise sequence outside chart coverage; kept previous range", "翻前加注序列超出表覆盖，保留原范围"));
      }
    }
    priorActs.push(e);
  };

  for (const e of obs.events) {
    switch (e.type) {
      case "post-blind":
        committedNow.set(e.seat, e.amount);
        break;
      case "action":
        if (e.street === "preflop") preflopAction(e);
        else postflopAction(e);
        break;
      case "board":
        await enterStreet(e.street, e.cards);
        break;
      case "uncalled-return":
        committedNow.set(e.seat, Math.max(0, (committedNow.get(e.seat) ?? 0) - e.amount));
        break;
      default:
        break;
    }
  }

  flushStreet();
  const ranges = new Map<SeatIndex, WeightedCombo[]>();
  const foldedSeats: SeatIndex[] = [];
  for (const p of players.values()) {
    if (p.folded) {
      foldedSeats.push(p.seat);
      continue;
    }
    ranges.set(p.seat, [...p.combos.values()]);
  }

  // hero 底牌在当前节点 hands 口径下的名字（L2 映回代表翻牌花色）。
  let heroHandName: string | null = null;
  if (node && obs.holeCards) {
    const [h1, h2] = obs.holeCards;
    heroHandName =
      nodeSuit === "rep" && invPerm
        ? applySuitPermutation(solverHandOf(h1, h2), invPerm)
        : solverHandOf(h1, h2);
  }

  return {
    heroSeat,
    ranges,
    foldedSeats,
    offGtoLine,
    notes,
    positions,
    preflopRaises,
    lastRaiser,
    headsUp,
    oopSeat,
    ipSeat,
    scenario,
    streetStart,
    node,
    nodeSuit,
    heroHandName,
    libHit,
    solve,
    solveGated,
    solveMs,
  };
}
