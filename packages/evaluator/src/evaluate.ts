// 牌力评估适配层：@pokertools/evaluator 的所有调用只允许出现在本文件。
// 以后换评估库只改这一个文件；其余模块一律通过这里的导出拿牌力。
import * as pe from "@pokertools/evaluator";
import { tr } from "@pp/i18n";
import { isCard, rankIndex, RANKS, SUITS, type Card, type Suit } from "./cards";
import type { HandCategory, HandEvaluation, HandValue } from "./api";

// Card → 评估库内部编码，初始化时建一次全表（52 张）。
// 用 null-prototype 对象而非 Map：属性查找在热路径上更快。
const CODE_OF: Record<string, number> = Object.create(null);
for (const r of RANKS) {
  for (const s of SUITS) {
    const c = `${r}${s}`;
    CODE_OF[c] = pe.getCardCode(c);
  }
}

/** Card → 评估库编码。仅供本包内部（equity 热路径）使用。 */
export function toCode(c: Card): number {
  const code = CODE_OF[c];
  if (code === undefined) throw new Error(`bad card: ${c}`);
  return code;
}

/**
 * 对 5/6/7 张编码牌求值。库的原始分数越小越强，这里取负让 HandValue 越大越强。
 * codes 必须是合法编码（由 toCode 产生），长度 5～7。
 */
export function evalCodes(codes: readonly number[]): HandValue {
  return -pe.evaluate(codes as number[]);
}

function checkCards(cards: readonly Card[], what: string): void {
  const seen = new Set<Card>();
  for (const c of cards) {
    if (!isCard(c)) throw new Error(`${what}: invalid card ${String(c)}`);
    if (seen.has(c)) throw new Error(`${what}: duplicate card ${c}`);
    seen.add(c);
  }
}

// pe.evaluate 同步读完即返回，不保留数组引用 → 复用 scratch 省分配。
// 长度决定分派，5/6/7 卡必须用等长数组。
const SCRATCH5 = new Array<number>(5);
const SCRATCH6 = new Array<number>(6);
const SCRATCH7 = new Array<number>(7);

/** 牌力：数值越大越强，相等即平局。5～7 张取最佳 5 张。 */
export function evaluate(cards: readonly Card[]): HandValue {
  const n = cards.length;
  if (n < 5 || n > 7) {
    throw new Error(`evaluate: need 5-7 cards, got ${n}`);
  }
  const codes = n === 5 ? SCRATCH5 : n === 6 ? SCRATCH6 : SCRATCH7;
  // 单循环完成 校验 + 编码 + 查重（CODE_OF 查表同时判合法性；掩码零分配）
  let seenLo = 0;
  let seenHi = 0;
  for (let i = 0; i < n; i++) {
    const c = cards[i]!;
    const code = CODE_OF[c];
    if (code === undefined) throw new Error(`evaluate: invalid card ${String(c)}`);
    if (code < 32) {
      const b = 1 << code;
      if (seenLo & b) throw new Error(`evaluate: duplicate card ${c}`);
      seenLo |= b;
    } else {
      const b = 1 << (code - 32);
      if (seenHi & b) throw new Error(`evaluate: duplicate card ${c}`);
      seenHi |= b;
    }
    codes[i] = code;
  }
  return -pe.evaluate(codes);
}

/** a 强于 b 返回正数，弱于返回负数，相等返回 0。 */
export function compareHands(a: readonly Card[], b: readonly Card[]): number {
  if (a.length !== b.length) throw new Error("compareHands: card count mismatch");
  const seen = new Set<Card>();
  for (const c of [...a, ...b]) {
    if (seen.has(c)) throw new Error(`compareHands: duplicate card ${c}`);
    seen.add(c);
  }
  const d = evaluate(a) - evaluate(b);
  return d > 0 ? 1 : d < 0 ? -1 : 0;
}

// ---------- describeHand：选最佳 5 张 + 中文描述 ----------

const RANK_CHAR = RANKS; // rankIndex → "2".."A"
const EN_RANK = [
  "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
  "Nine", "Ten", "Jack", "Queen", "King", "Ace",
] as const;
const EN_RANK_PLURAL = [
  "Twos", "Threes", "Fours", "Fives", "Sixes", "Sevens", "Eights",
  "Nines", "Tens", "Jacks", "Queens", "Kings", "Aces",
] as const;

interface FiveAnalysis {
  category: HandCategory;
  label: string;
}

/** 分析恰好 5 张牌的牌型（描述用，不做评估）。 */
function analyze5(cards: readonly Card[]): FiveAnalysis {
  const rankCnt = new Array<number>(13).fill(0);
  const suitCnt = new Array<number>(4).fill(0);
  const ranks: number[] = [];
  for (const c of cards) {
    const ri = rankIndex(c);
    rankCnt[ri]!++;
    suitCnt[SUITS.indexOf(c[1] as Suit)]!++;
    ranks.push(ri);
  }
  const flush = suitCnt.some((n) => n === 5);
  // 顺子（含轮子 A-5，high 用 5 的 rankIndex=3 表示）
  const uniq = [...new Set(ranks)].sort((a, b) => b - a);
  let straightHigh = -1;
  for (let i = 0; i + 4 <= uniq.length; i++) {
    if (uniq[i]! - uniq[i + 4]! === 4) {
      straightHigh = uniq[i]!;
      break;
    }
  }
  if (
    straightHigh === -1 &&
    uniq.includes(12) && uniq.includes(0) && uniq.includes(1) &&
    uniq.includes(2) && uniq.includes(3)
  ) {
    straightHigh = 3; // 轮子：5 高
  }
  // 同点数组：按数量降序、点数降序
  const groups: { rank: number; count: number }[] = [];
  for (let r = 12; r >= 0; r--) {
    if (rankCnt[r]! > 0) groups.push({ rank: r, count: rankCnt[r]! });
  }
  groups.sort((a, b) => b.count - a.count || b.rank - a.rank);
  const rn = (i: number) => RANK_CHAR[i]!;
  const enr = (i: number) => EN_RANK[i]!;
  const enrp = (i: number) => EN_RANK_PLURAL[i]!;
  const g = groups;
  const maxRank = Math.max(...ranks);

  let category: HandCategory;
  let label: string;
  if (flush && straightHigh >= 0) {
    category = "straight-flush";
    label = straightHigh === 12
      ? tr("Royal flush", "皇家同花顺")
      : tr(`Straight flush, ${enr(straightHigh)} high`, `同花顺，${rn(straightHigh)} 高`);
  } else if (g[0]!.count === 4) {
    category = "quads";
    label = tr(`Four of a kind, ${enrp(g[0]!.rank)}`, `四条，${rn(g[0]!.rank)}`);
  } else if (g[0]!.count === 3 && g[1]!.count === 2) {
    category = "full-house";
    label = tr(`Full house, ${enrp(g[0]!.rank)} full of ${enrp(g[1]!.rank)}`, `葫芦，${rn(g[0]!.rank)} 满 ${rn(g[1]!.rank)}`);
  } else if (flush) {
    category = "flush";
    label = tr(`Flush, ${enr(maxRank)} high`, `同花，${rn(maxRank)} 高`);
  } else if (straightHigh >= 0) {
    category = "straight";
    // 轮子（straightHigh=3 即 5 高）低牌是 A
    label = straightHigh === 3
      ? tr("Straight, Ace to Five", "顺子，A 到 5")
      : tr(`Straight, ${enr(straightHigh - 4)} to ${enr(straightHigh)}`, `顺子，${rn(straightHigh - 4)} 到 ${rn(straightHigh)}`);
  } else if (g[0]!.count === 3) {
    category = "trips";
    label = tr(`Three of a kind, ${enrp(g[0]!.rank)}`, `三条，${rn(g[0]!.rank)}`);
  } else if (g[0]!.count === 2 && g[1]!.count === 2) {
    category = "two-pair";
    label = tr(`Two pair, ${enrp(g[0]!.rank)} and ${enrp(g[1]!.rank)}`, `两对，${rn(g[0]!.rank)} 和 ${rn(g[1]!.rank)}`);
  } else if (g[0]!.count === 2) {
    category = "pair";
    label = tr(`Pair of ${enrp(g[0]!.rank)}`, `一对，${rn(g[0]!.rank)}`);
  } else {
    category = "high-card";
    label = tr(`${enr(maxRank)} high`, `高牌，${rn(maxRank)} 高`);
  }
  return { category, label };
}

/** 5 张牌的所有组合下标（n 选 5，n 为 5/6/7）。 */
function* fiveCombos(n: number): Generator<number[]> {
  const idx = [0, 1, 2, 3, 4];
  while (true) {
    yield idx.slice();
    let i = 4;
    while (i >= 0 && idx[i] === n - 5 + i) i--;
    if (i < 0) return;
    idx[i]!++;
    for (let j = i + 1; j < 5; j++) idx[j] = idx[j - 1]! + 1;
  }
}

/** 完整评估 + 最佳 5 张 + 中文描述。 */
export function describeHand(cards: readonly Card[]): HandEvaluation {
  if (cards.length < 5 || cards.length > 7) {
    throw new Error(`describeHand: need 5-7 cards, got ${cards.length}`);
  }
  checkCards(cards, "describeHand");
  const n = cards.length;
  let bestScore = Infinity;
  let best5: Card[] | null = null;
  if (n === 5) {
    best5 = cards.slice();
    bestScore = pe.evaluate(cards.map(toCode));
  } else {
    for (const idx of fiveCombos(n)) {
      const codes = new Array<number>(5);
      for (let j = 0; j < 5; j++) codes[j] = toCode(cards[idx[j]!]!);
      const s = pe.evaluate(codes);
      if (s < bestScore) {
        bestScore = s;
        best5 = idx.map((i) => cards[i]!);
      }
    }
  }
  const { category, label } = analyze5(best5!);
  return { value: evaluate(cards), category, best5: best5!, label };
}
