// 胜率计算：equity = win + tie 平分份额（k 人平分时每人记 1/k）。
// - equityExact：手牌对手牌，穷举剩余公共牌（exact = true）。
// - equityVsRanges / rangeVsRange：默认按权重蒙特卡洛；对手组合元组数 ×
//   公共牌补牌组合数小于 exactWhenUnder（默认 200000）时 equityVsRanges 精确枚举。
// 这里只算"谁的牌力最大"，不处理边池等规则层概念。
import { FULL_DECK, isCard, type Card } from "./cards";
import { randInt, type Rng } from "./rng";
import { evalCodes, toCode } from "./evaluate";
import type { HandValue } from "./api";
import type { WeightedCombo } from "./range";

export interface EquityResult {
  /** equity[i] = win[i] + tie[i]，范围 [0,1] */
  equity: number[];
  /** 独赢（无人并列）时赢下底池的比例 */
  win: number[];
  /** 参与平分（每人分到 1/k）的比例之和 */
  tie: number[];
  /** 精确枚举的（组合元组 × 公共牌）数，或蒙特卡洛完成的迭代数 */
  samples: number;
  exact: boolean;
}

const ALL_CODES: readonly number[] = FULL_DECK.map(toCode);
const DECK_SIZE = ALL_CODES.length; // 52
const DEFAULT_ITERATIONS = 20000;
const DEFAULT_EXACT_WHEN_UNDER = 200_000;

function nCr(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

function checkCard(c: Card, what: string): number {
  if (!isCard(c)) throw new Error(`${what}: invalid card ${String(c)}`);
  return toCode(c);
}

/** 校验输入牌并汇总已用编码；所有输入牌（底牌+公共牌+dead）不得重复。 */
function collectUsed(
  hands: readonly (readonly Card[])[],
  board: readonly Card[],
  dead: readonly Card[],
  what: string,
): { used: Set<number>; boardCodes: number[]; holeCodes: [number, number][] } {
  const used = new Set<number>();
  const add = (c: Card): number => {
    const code = checkCard(c, what);
    if (used.has(code)) throw new Error(`${what}: duplicate card`);
    used.add(code);
    return code;
  };
  const boardCodes = board.map(add);
  for (const c of dead) add(c);
  const holeCodes: [number, number][] = [];
  for (const h of hands) {
    if (h.length !== 2) throw new Error(`${what}: each hand needs exactly 2 hole cards`);
    const a = add(h[0]!);
    const b = add(h[1]!);
    holeCodes.push([a, b]);
  }
  return { used, boardCodes, holeCodes };
}

/** 迭代 n 选 k 的所有下标组合。 */
function forEachCombo(n: number, k: number, fn: (idx: readonly number[]) => void): void {
  if (k === 0) {
    fn([]);
    return;
  }
  if (k > n) return;
  const idx = new Array<number>(k);
  for (let i = 0; i < k; i++) idx[i] = i;
  while (true) {
    fn(idx);
    let i = k - 1;
    while (i >= 0 && idx[i] === n - k + i) i--;
    if (i < 0) return;
    idx[i]!++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1]! + 1;
  }
}

/** buf[0..6] = 两张底牌 + 五张公共牌 → HandValue。buf 由调用方复用。 */
function evalShowdown(buf: number[], hole: readonly [number, number], board5: readonly number[]): HandValue {
  buf[0] = hole[0];
  buf[1] = hole[1];
  for (let j = 0; j < 5; j++) buf[2 + j] = board5[j]!;
  return evalCodes(buf);
}

/** 按 active 标记取最大 HandValue 的玩家累计 win/tie（k 人平分各记 1/k）。 */
function tally(
  scores: readonly HandValue[],
  active: readonly boolean[],
  winCount: number[],
  tieCount: number[],
  weight = 1,
): void {
  let best = -Infinity;
  for (let i = 0; i < scores.length; i++) {
    if (active[i] && scores[i]! > best) best = scores[i]!;
  }
  let winners = 0;
  for (let i = 0; i < scores.length; i++) if (active[i] && scores[i] === best) winners++;
  const share = weight / winners;
  for (let i = 0; i < scores.length; i++) {
    if (active[i] && scores[i] === best) {
      if (winners === 1) winCount[i]! += weight;
      else tieCount[i]! += share;
    }
  }
}

function finalize(winCount: readonly number[], tieCount: readonly number[], samples: number, exact: boolean): EquityResult {
  const win = winCount.map((x) => x / samples);
  const tie = tieCount.map((x) => x / samples);
  return { equity: win.map((w, i) => w + tie[i]!), win, tie, samples, exact };
}

/**
 * 手牌对手牌精确胜率：穷举剩余公共牌。
 * hands 2～9 组底牌；board 0～5 张公共牌（不足 5 张时补齐）；dead 为额外不可用牌。
 */
export function equityExact(
  hands: readonly [Card, Card][],
  board: readonly Card[] = [],
  dead: readonly Card[] = [],
): EquityResult {
  if (hands.length < 2 || hands.length > 9) {
    throw new Error(`equityExact: need 2-9 hands, got ${hands.length}`);
  }
  if (board.length > 5) throw new Error(`equityExact: board has ${board.length} cards (>5)`);
  const { used, boardCodes, holeCodes } = collectUsed(hands, board, dead, "equityExact");
  const need = 5 - boardCodes.length;
  const remaining = ALL_CODES.filter((c) => !used.has(c));
  if (remaining.length < need) {
    throw new Error(`equityExact: not enough cards left for board (${remaining.length} < ${need})`);
  }

  const p = hands.length;
  const winCount = new Array<number>(p).fill(0);
  const tieCount = new Array<number>(p).fill(0);
  const buf = new Array<number>(7);
  const scores = new Array<HandValue>(p);
  const active = new Array<boolean>(p).fill(true);
  const board5 = new Array<number>(5);
  let samples = 0;

  const settle = (runoutCodes: readonly number[]) => {
    for (let j = 0; j < 5; j++) board5[j] = j < boardCodes.length ? boardCodes[j]! : runoutCodes[j - boardCodes.length]!;
    for (let i = 0; i < p; i++) scores[i] = evalShowdown(buf, holeCodes[i]!, board5);
    tally(scores, active, winCount, tieCount);
    samples++;
  };

  if (need === 0) {
    settle([]);
  } else {
    forEachCombo(remaining.length, need, (idx) => {
      const codes = new Array<number>(need);
      for (let j = 0; j < need; j++) codes[j] = remaining[idx[j]!]!;
      settle(codes);
    });
  }
  return finalize(winCount, tieCount, samples, true);
}

// ---------- 蒙特卡洛 / 精确枚举：手牌+范围、范围对范围 ----------

interface PreparedRange {
  /** 与静态已用牌（底牌+公共牌）不冲突的组合，cum 为累计权重 */
  n: number;
  c1: Int32Array;
  c2: Int32Array;
  w: Float64Array;
  cum: Float64Array;
  total: number;
}

interface Participant {
  /** fixed：固定底牌；range：按权重抽样（n=0 时每次都弃牌） */
  kind: "fixed" | "range";
  hole: [number, number] | null;
  range: PreparedRange | null;
}

function prepareRange(
  range: readonly WeightedCombo[],
  staticUsed: ReadonlySet<number>,
  what: string,
): PreparedRange {
  const c1s: number[] = [];
  const c2s: number[] = [];
  const ws: number[] = [];
  for (const wc of range) {
    if (wc.cards.length !== 2) throw new Error(`${what}: combo needs 2 cards`);
    const a = checkCard(wc.cards[0], what);
    const b = checkCard(wc.cards[1], what);
    if (a === b) throw new Error(`${what}: duplicate card in combo`);
    if (!Number.isFinite(wc.weight) || wc.weight <= 0) {
      throw new Error(`${what}: weight must be a positive finite number`);
    }
    if (staticUsed.has(a) || staticUsed.has(b)) continue; // 与底牌/公共牌冲突的组合永不入样
    c1s.push(a);
    c2s.push(b);
    ws.push(wc.weight);
  }
  const n = c1s.length;
  const c1 = new Int32Array(n);
  const c2 = new Int32Array(n);
  const w = new Float64Array(n);
  const cum = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    c1[i] = c1s[i]!;
    c2[i] = c2s[i]!;
    w[i] = ws[i]!;
    total += ws[i]!;
    cum[i] = total;
  }
  return { n, c1, c2, w, cum, total };
}

/** 按权重抽一个组合；与已用牌冲突则重抽，返回下标或 -1（无牌可打→弃牌）。 */
function sampleCombo(
  pr: PreparedRange,
  isUsed: (code: number) => boolean,
  rng: Rng,
): number {
  const { n, cum, total } = pr;
  for (let attempt = 0; attempt < 64; attempt++) {
    const u = rng.next() * total;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid]! <= u) lo = mid + 1;
      else hi = mid;
    }
    if (!isUsed(pr.c1[lo]!) && !isUsed(pr.c2[lo]!)) return lo;
  }
  // 冲突太多时退化为全扫描（罕见路径）
  let avail = 0;
  for (let i = 0; i < n; i++) if (!isUsed(pr.c1[i]!) && !isUsed(pr.c2[i]!)) avail += pr.w[i]!;
  if (avail <= 0) return -1;
  let x = rng.next() * avail;
  for (let i = 0; i < n; i++) {
    if (!isUsed(pr.c1[i]!) && !isUsed(pr.c2[i]!)) {
      x -= pr.w[i]!;
      if (x <= 0) return i;
    }
  }
  return -1;
}

function parseIterations(v: number | undefined, dflt: number, what: string): number {
  if (v === undefined) return dflt;
  if (!Number.isInteger(v) || v < 1) throw new Error(`${what}: iterations must be a positive integer`);
  return v;
}

interface McContext {
  participants: Participant[];
  boardCodes: number[];
  need: number;
  staticMark: Uint8Array; // 静态已用牌（底牌+公共牌）
  dynMark: Int32Array; // 每次迭代的动态标记（值=迭代戳）
  stamp: number;
  rng: Rng;
  // 迭代内复用的 scratch
  chosen: Int32Array;
  active: boolean[];
  avail: number[];
  board5: number[];
  scores: HandValue[];
  buf: number[];
}

function isUsedCtx(ctx: McContext, code: number): boolean {
  return ctx.staticMark[code] === 1 || ctx.dynMark[code] === ctx.stamp;
}

/** 一次蒙特卡洛迭代：抽各家范围、发公共牌、摊牌累计。 */
function mcIteration(ctx: McContext, winCount: number[], tieCount: number[]): void {
  const { participants, boardCodes, need } = ctx;
  const p = participants.length;
  ctx.stamp++;
  ctx.active.fill(false);

  for (let i = 0; i < p; i++) {
    const pt = participants[i]!;
    if (pt.kind === "fixed") {
      ctx.active[i] = true;
      continue;
    }
    const pr = pt.range!;
    if (pr.n === 0) continue; // 范围被底牌/公共牌全阻挡 → 每次都弃牌
    const isUsed = (code: number) => isUsedCtx(ctx, code);
    const idx = sampleCombo(pr, isUsed, ctx.rng);
    if (idx >= 0) {
      ctx.chosen[i] = idx;
      ctx.dynMark[pr.c1[idx]!] = ctx.stamp;
      ctx.dynMark[pr.c2[idx]!] = ctx.stamp;
      ctx.active[i] = true;
    } // else 弃牌
  }

  // 发公共牌：剩余牌里均匀不放回抽 need 张（部分 Fisher–Yates）
  let m = 0;
  for (let c = 0; c < DECK_SIZE; c++) {
    if (!isUsedCtx(ctx, c)) ctx.avail[m++] = c;
  }
  for (let i = 0; i < need; i++) {
    const j = i + randInt(ctx.rng, m - i);
    const t = ctx.avail[i]!;
    ctx.avail[i] = ctx.avail[j]!;
    ctx.avail[j] = t;
  }
  for (let j = 0; j < 5; j++) ctx.board5[j] = j < boardCodes.length ? boardCodes[j]! : ctx.avail[j - boardCodes.length]!;

  for (let i = 0; i < p; i++) {
    if (!ctx.active[i]) continue;
    const pt = participants[i]!;
    const hole: [number, number] =
      pt.kind === "fixed" ? pt.hole! : [pt.range!.c1[ctx.chosen[i]!]!, pt.range!.c2[ctx.chosen[i]!]!];
    ctx.scores[i] = evalShowdown(ctx.buf, hole, ctx.board5);
  }
  tally(ctx.scores, ctx.active, winCount, tieCount);
}

/** 构建蒙特卡洛上下文；fixedHands 为固定底牌，ranges 为按权重抽样的范围。 */
function buildMcContext(
  fixedHands: readonly (readonly [Card, Card])[],
  ranges: readonly (readonly WeightedCombo[])[],
  board: readonly Card[],
  rng: Rng,
  what: string,
): McContext {
  if (board.length > 5) throw new Error(`${what}: board has ${board.length} cards (>5)`);
  const staticUsed = new Set<number>();
  const boardCodes: number[] = [];
  for (const c of board) {
    const code = checkCard(c, what);
    if (staticUsed.has(code)) throw new Error(`${what}: duplicate card`);
    staticUsed.add(code);
    boardCodes.push(code);
  }
  const participants: Participant[] = [];
  for (const h of fixedHands) {
    if (h.length !== 2) throw new Error(`${what}: each hand needs exactly 2 hole cards`);
    const a = checkCard(h[0], what);
    const b = checkCard(h[1], what);
    if (a === b || staticUsed.has(a) || staticUsed.has(b)) {
      throw new Error(`${what}: hole cards conflict with board`);
    }
    staticUsed.add(a);
    staticUsed.add(b);
    participants.push({ kind: "fixed", hole: [a, b], range: null });
  }
  for (const r of ranges) {
    const pr = prepareRange(r, staticUsed, what);
    participants.push({ kind: "range", hole: null, range: pr });
  }
  const p = participants.length;
  const staticMark = new Uint8Array(DECK_SIZE);
  for (const c of staticUsed) staticMark[c] = 1;
  return {
    participants,
    boardCodes,
    need: 5 - boardCodes.length,
    staticMark,
    dynMark: new Int32Array(DECK_SIZE),
    stamp: 0,
    rng,
    chosen: new Int32Array(p),
    active: new Array<boolean>(p).fill(false),
    avail: new Array<number>(DECK_SIZE),
    board5: new Array<number>(5),
    scores: new Array<HandValue>(p),
    buf: new Array<number>(7),
  };
}

function mcRun(ctx: McContext, iterations: number): { winCount: number[]; tieCount: number[]; samples: number } {
  const p = ctx.participants.length;
  const winCount = new Array<number>(p).fill(0);
  const tieCount = new Array<number>(p).fill(0);
  for (let it = 0; it < iterations; it++) mcIteration(ctx, winCount, tieCount);
  return { winCount, tieCount, samples: iterations };
}

/**
 * 手牌 vs 若干对手范围。villains 1～8 个范围。
 * 组合空间（各对手有效组合数之积 × 公共牌补牌组合数）小于 exactWhenUnder
 * （默认 200000）时精确枚举，否则蒙特卡洛 iterations 次（默认 20000）。
 * 结果 equity[0] 为 hero，其后按 villains 顺序。
 */
export function equityVsRanges(
  hero: readonly [Card, Card],
  villains: readonly (readonly WeightedCombo[])[],
  board: readonly Card[],
  opts: { rng: Rng; iterations?: number; exactWhenUnder?: number },
): EquityResult {
  if (villains.length < 1 || villains.length > 8) {
    throw new Error(`equityVsRanges: need 1-8 villain ranges, got ${villains.length}`);
  }
  const iterations = parseIterations(opts.iterations, DEFAULT_ITERATIONS, "equityVsRanges");
  const exactWhenUnder = opts.exactWhenUnder ?? DEFAULT_EXACT_WHEN_UNDER;
  if (!Number.isFinite(exactWhenUnder) || exactWhenUnder < 0) {
    throw new Error(`equityVsRanges: exactWhenUnder must be a non-negative number`);
  }
  const ctx = buildMcContext([hero], villains, board, opts.rng, "equityVsRanges");
  const p = ctx.participants.length;

  // 参与精确枚举的对手：范围非空（n>0）。范围全被阻挡的对手每次都弃牌。
  const depths: number[] = [];
  for (let i = 1; i < p; i++) {
    if (ctx.participants[i]!.range!.n > 0) depths.push(i);
  }
  const v = depths.length;

  // 组合空间估计：有效对手组合数之积 × 公共牌补牌组合数（上界，忽略对手间互斥）
  const remCount = DECK_SIZE - 2 - ctx.boardCodes.length - 2 * v;
  const runouts = nCr(remCount, ctx.need);
  let space = runouts;
  let goExact = true;
  for (const d of depths) {
    space *= ctx.participants[d]!.range!.n;
    if (space >= exactWhenUnder) {
      goExact = false;
      break;
    }
  }

  if (!goExact) {
    const { winCount, tieCount, samples } = mcRun(ctx, iterations);
    return finalize(winCount, tieCount, samples, false);
  }

  // 精确枚举：与蒙特卡洛同分布——按对手顺序抽组合，权重用条件概率
  // w_e / W(prefix)（W = 与已选组合兼容的权重和）；某层无兼容组合时该对手
  // 在此子树弃牌。叶权重之积 = MC 的逐迭代联合概率，样本空间归一化为 1。
  const winNum = new Array<number>(p).fill(0);
  const tieNum = new Array<number>(p).fill(0);
  const chosen = new Int32Array(v);
  const mark = new Set<number>(); // 已选对手的底牌编码
  const buf = new Array<number>(7);
  const board5 = new Array<number>(5);
  const scores = new Array<HandValue>(p);
  const active = new Array<boolean>(p).fill(false);
  for (let i = 0; i < p; i++) {
    const pt = ctx.participants[i]!;
    active[i] = pt.kind === "fixed" || pt.range!.n > 0;
  }
  let totalTupleWeight = 0;
  let pairSamples = 0;
  const depthOf = new Int32Array(p).fill(-1);
  for (let d = 0; d < v; d++) depthOf[depths[d]!] = d;

  const enumerateTuples = (depth: number, weight: number): void => {
    if (depth === v) {
      totalTupleWeight += weight;
      // 剩余公共牌（弃牌对手不占牌，rem 相应变多）
      const rem: number[] = [];
      for (let c = 0; c < DECK_SIZE; c++) {
        if (ctx.staticMark[c] !== 1 && !mark.has(c)) rem.push(c);
      }
      const rcount = nCr(rem.length, ctx.need);
      pairSamples += rcount;
      const wShare = weight / rcount; // 每个 runout 摊到的权重
      forEachCombo(rem.length, ctx.need, (idx) => {
        for (let j = 0; j < 5; j++) {
          board5[j] = j < ctx.boardCodes.length ? ctx.boardCodes[j]! : rem[idx[j - ctx.boardCodes.length]!]!;
        }
        for (let i = 0; i < p; i++) {
          if (!active[i]) continue;
          const pt = ctx.participants[i]!;
          if (pt.kind === "fixed") {
            scores[i] = evalShowdown(buf, pt.hole!, board5);
          } else {
            const pr = pt.range!;
            const e = chosen[depthOf[i]!]!;
            scores[i] = evalShowdown(buf, [pr.c1[e]!, pr.c2[e]!], board5);
          }
        }
        tally(scores, active, winNum, tieNum, wShare);
      });
      return;
    }
    const pi = depths[depth]!;
    const pr = ctx.participants[pi]!.range!;
    // 与已选组合兼容的权重和（pr 已预过滤静态冲突，只需查 mark）
    let compatW = 0;
    for (let e = 0; e < pr.n; e++) {
      if (!mark.has(pr.c1[e]!) && !mark.has(pr.c2[e]!)) compatW += pr.w[e]!;
    }
    if (compatW <= 0) {
      // 此对手在当前前缀下无牌可打 → 本子树弃牌（权重原样传递）
      active[pi] = false;
      enumerateTuples(depth + 1, weight);
      active[pi] = true;
      return;
    }
    for (let e = 0; e < pr.n; e++) {
      const a = pr.c1[e]!;
      const b = pr.c2[e]!;
      if (mark.has(a) || mark.has(b)) continue; // 与已选对手冲突
      chosen[depth] = e;
      mark.add(a);
      mark.add(b);
      enumerateTuples(depth + 1, (weight * pr.w[e]!) / compatW);
      mark.delete(a);
      mark.delete(b);
    }
  };
  enumerateTuples(0, 1);

  // 叶权重和恒为 1（条件概率归一化），win/tie 已按 runout 数摊薄
  const win = winNum.map((x) => x / totalTupleWeight);
  const tie = tieNum.map((x) => x / totalTupleWeight);
  return { equity: win.map((w, i) => w + tie[i]!), win, tie, samples: pairSamples, exact: true };
}

/**
 * 两个范围对打。equity[0] 为 a，equity[1] 为 b。
 * 始终蒙特卡洛 iterations 次（默认 20000）。
 */
export function rangeVsRange(
  a: readonly WeightedCombo[],
  b: readonly WeightedCombo[],
  board: readonly Card[],
  opts: { rng: Rng; iterations?: number },
): EquityResult {
  const iterations = parseIterations(opts.iterations, DEFAULT_ITERATIONS, "rangeVsRange");
  const ctx = buildMcContext([], [a, b], board, opts.rng, "rangeVsRange");
  const { winCount, tieCount, samples } = mcRun(ctx, iterations);
  return finalize(winCount, tieCount, samples, false);
}
