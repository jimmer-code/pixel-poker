// 出题共用工具：随机发牌、牌面渲染、快速牌型分类、组合枚举。
// 不用 describeHand 的地方用 categoryOf 轻量分类（只数点数/花色/顺子，不走完整评估）。
import {
  describeHand,
  evaluate,
  FULL_DECK,
  rankIndex,
  seededRng,
  SUITS,
  type Card,
  type HandCategory,
  type Rng,
  type Suit,
  type WeightedCombo,
} from "@pp/evaluator";
import { tr } from "@pp/i18n";
import type { HoleCards } from "./types";

/** 牌 → 中文渲染："Kd" → "K♦" */
const SUIT_GLYPH: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };
export function cardText(c: Card): string {
  return `${c[0]}${SUIT_GLYPH[c[1]!]}`;
}
export function cardsText(cs: readonly Card[]): string {
  return cs.map(cardText).join(" ");
}
export function holeText(h: HoleCards): string {
  return cardsText(h);
}

/** 整数 [0, n) */
export function pickIndex(rng: Rng, n: number): number {
  return Math.floor(rng.next() * n);
}
export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[pickIndex(rng, items.length)]!;
}

/** 从一副牌里无放回抽 n 张（消耗 rng） */
export function deal(rng: Rng, n: number, exclude: readonly Card[] = []): Card[] {
  const ex = new Set<Card>(exclude);
  const pool = FULL_DECK.filter((c) => !ex.has(c));
  const out: Card[] = [];
  for (let i = 0; i < n; i++) {
    const j = i + pickIndex(rng, pool.length - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    out.push(pool[i]!);
  }
  return out;
}

/** 由主流 rng 派生子 rng（保证 generate 全程只吃传入的 rng） */
export function subRng(rng: Rng): Rng {
  return seededRng(Math.floor(rng.next() * 0xffffffff));
}

/** 全部 1326 个起手牌组合（每对只出现一次） */
export const ALL_COMBOS: readonly HoleCards[] = (() => {
  const out: HoleCards[] = [];
  for (let i = 0; i < FULL_DECK.length; i++) {
    for (let j = i + 1; j < FULL_DECK.length; j++) {
      out.push([FULL_DECK[i]!, FULL_DECK[j]!]);
    }
  }
  return out;
})();

/** combo 与 dead 牌无冲突 */
export function live(hole: HoleCards, dead: ReadonlySet<Card>): boolean {
  return !dead.has(hole[0]) && !dead.has(hole[1]);
}

// ---------- 7 张牌的快速牌型分类（只用于出题筛选，不算 outs 答案） ----------

const CAT_ORDER: HandCategory[] = [
  "high-card", "pair", "two-pair", "trips", "straight",
  "flush", "full-house", "quads", "straight-flush",
];
export function catRank(c: HandCategory): number {
  return CAT_ORDER.indexOf(c);
}

/** 5–7 张牌的牌型分类。与 describeHand 的 category 语义一致，但不做求值。 */
export function categoryOf(cards: readonly Card[]): HandCategory {
  const rankCnt = new Array<number>(13).fill(0);
  const suitCnt = new Array<number>(4).fill(0);
  let mask = 0;
  for (const c of cards) {
    rankCnt[rankIndex(c)]!++;
    suitCnt[SUITS.indexOf(c[1] as Suit)]!++;
    mask |= 1 << rankIndex(c);
  }
  const flush = suitCnt.some((n) => n >= 5);
  // 顺子：mask 上连续 5 位，或轮子（A + 2345）
  let straight = false;
  for (let hi = 12; hi >= 4 && !straight; hi--) {
    if ((mask & (0x1f << (hi - 4))) === 0x1f << (hi - 4)) straight = true;
  }
  if (!straight && (mask & 0x100f) === 0x100f) straight = true; // A-2-3-4-5
  const counts = rankCnt.filter((n) => n > 0).sort((a, b) => b - a);
  const pairs = counts.filter((n) => n === 2).length;
  if (flush && straight) return "straight-flush";
  if (counts[0] === 4) return "quads";
  if (counts[0] === 3 && (counts[1] === 2 || counts[1] === 3)) return "full-house";
  if (flush) return "flush";
  if (straight) return "straight";
  if (counts[0] === 3) return "trips";
  if (counts[0] === 2 && pairs >= 2) return "two-pair";
  if (counts[0] === 2) return "pair";
  return "high-card";
}

/** 加权范围在牌面上 ≥ minCat 档位的权重占比（removeBlocked 后按权重统计） */
export function tierShare(
  range: readonly WeightedCombo[],
  board: readonly Card[],
  minCat: HandCategory,
): number {
  const dead = new Set<Card>(board);
  const min = catRank(minCat);
  let tot = 0;
  let hit = 0;
  for (const wc of range) {
    if (!live(wc.cards, dead)) continue;
    tot += wc.weight;
    const c = describeHand([...wc.cards, ...board]).category;
    if (catRank(c) >= min) hit += wc.weight;
  }
  if (tot === 0) throw new Error("tierShare: empty range after removeBlocked");
  return hit / tot;
}

/** 该牌面的"顶对"门槛：底牌恰好一张配对牌面最高点数，或成牌 ≥ 两对 */
export function isTopPairOrBetter(hole: HoleCards, board: readonly Card[]): boolean {
  const cat = categoryOf([...hole, ...board]);
  if (catRank(cat) >= catRank("two-pair")) return true;
  const top = Math.max(...board.map(rankIndex));
  const hit =
    (rankIndex(hole[0]) === top ? 1 : 0) + (rankIndex(hole[1]) === top ? 1 : 0);
  return cat === "pair" && hit === 1;
}

/**
 * outs 枚举（不靠手写规则）：对每张没见过的牌，比较 hero/villain 在
 * 「当前牌面 + 该牌」上的牌力。严格领先记 1 张 out；能提升自己的牌型
 * 但仍落后的记为脏 outs。返回明细供出题和自洽校验。
 */
/**
 * 「脏 outs」只算真正让自己牌型升级的牌：牌型类别（高牌→一对→两对…）变高，
 * 而且不是单纯把公共牌配成对（那样对手同样受益，不是你的听牌）。
 * 只是踢脚变大（求值分数变高但类别不变）不算。
 */
function isRealImprovement(hero: HoleCards, board: readonly Card[], c: Card): boolean {
  const before = catRank(categoryOf([...hero, ...board]));
  const after = catRank(categoryOf([...hero, ...board, c]));
  if (after <= before) return false;
  const r = rankIndex(c);
  const pairsBoardOnly =
    board.some((b) => rankIndex(b) === r) && !hero.some((h) => rankIndex(h) === r);
  const suitedWithHero = hero.some((h) => h[1] === c[1]);
  // 配对公共牌带来的升级（一对/两对/三条）不算；同花、顺子等需要用到自己手牌的升级照算。
  if (pairsBoardOnly && !(suitedWithHero && after >= catRank("flush"))) return false;
  return true;
}

export function enumerateOuts(
  hero: HoleCards,
  villain: HoleCards,
  board: readonly Card[],
): { outs: Card[]; dirty: Card[]; live: number } {
  const dead = new Set<Card>([...hero, ...villain, ...board]);
  const heroNow = evaluate([...hero, ...board]);
  const outs: Card[] = [];
  const dirty: Card[] = [];
  let liveN = 0;
  for (const c of FULL_DECK) {
    if (dead.has(c)) continue;
    liveN++;
    const h = evaluate([...hero, ...board, c]);
    const v = evaluate([...villain, ...board, c]);
    if (h > v) outs.push(c);
    else if (isRealImprovement(hero, board, c)) dirty.push(c);
  }
  return { outs, dirty, live: liveN };
}

/** "BTN" 这类位置名到中文标签 */
export const POS_CN: Record<string, string> = {
  UTG: "枪口（UTG）", HJ: "劫持（HJ）", CO: "关位（CO）",
  BTN: "按钮（BTN）", SB: "小盲（SB）", BB: "大盲（BB）",
};

const POS_EN: Record<string, string> = {
  UTG: "UTG",
  HJ: "HJ",
  CO: "CO",
  BTN: "the Button (BTN)",
  SB: "the Small Blind (SB)",
  BB: "the Big Blind (BB)",
};

export function posLabel(pos: string): string {
  return tr(POS_EN[pos] ?? pos, POS_CN[pos] ?? pos);
}

export function pct(x: number, digits = 1): string {
  return (x * 100).toFixed(digits) + "%";
}
