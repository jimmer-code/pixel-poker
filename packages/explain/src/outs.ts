// outs 枚举：剩余牌里能让 hero 牌力「再进一步」的牌——未成形时跨进成牌
// （顺子及以上类别），已成牌时升到更高类别（如已是顺子则只数同花以上）。
// 分组 = 成牌后的类别（同花 / 顺子 / 葫芦…）；脏 outs = 会让牌面成对、可能被对手反超的牌。
import {
  describeHand,
  FULL_DECK,
  rankIndex,
  type Card,
  type HandCategory,
} from "@pp/evaluator";
import type { OutsGroup } from "./types";

export const CATEGORY_RANK: Record<HandCategory, number> = {
  "high-card": 0,
  pair: 1,
  "two-pair": 2,
  trips: 3,
  straight: 4,
  flush: 5,
  "full-house": 6,
  quads: 7,
  "straight-flush": 8,
};

const MADE_MIN = CATEGORY_RANK["straight"];

/**
 * out 的类别下限：未成形（顺子以下）时为 MADE_MIN；已成形时要求严格更高类别
 * ——否则已有顺子的手牌会把几乎整副牌都数成「outs」（发出任何牌都仍是顺子）。
 */
function outMinRank(hole: readonly [Card, Card], board: readonly Card[]): number {
  const cur = CATEGORY_RANK[categoryOf([...hole, ...board])];
  return Math.max(MADE_MIN, cur + 1);
}

export interface OutsResult {
  total: number;
  /** 未发出来的牌数（52 − 底牌 − 公共牌）。 */
  unseen: number;
  groups: OutsGroup[];
  /** 所有 outs 牌（分组合并）。 */
  cards: Card[];
  dirty: Card[];
}

function usedSet(hole: readonly Card[], board: readonly Card[]): Set<Card> {
  return new Set<Card>([...hole, ...board]);
}

function categoryOf(cards: readonly Card[]): HandCategory {
  return describeHand(cards).category;
}

/**
 * 枚举 outs：board 需 3–4 张（河牌没有下一张可发，返回 0）。
 * 一张牌算 out 当且仅当它把 hero 的成牌类别抬到 outMinRank 以上——未成形时
 * ≥ 顺子（对子/两对/三条的增强不算成牌——面对下注它们通常仍落后，教学口径与
 * PLAN 6.5.3 的 outs 定义一致）；已成形时须严格升档。
 */
export function enumerateOuts(
  hole: readonly [Card, Card],
  board: readonly Card[],
): OutsResult {
  const used = usedSet(hole, board);
  const boardRanks = new Set(board.map((c) => rankIndex(c)));
  const min = board.length >= 5 ? Infinity : outMinRank(hole, board);
  const unseen: Card[] = [];
  const byCat = new Map<HandCategory, { cards: Card[]; dirty: Card[] }>();
  let total = 0;
  const dirtyAll: Card[] = [];

  for (const c of FULL_DECK) {
    if (used.has(c)) continue;
    unseen.push(c);
    if (board.length >= 5) continue;
    const cat = categoryOf([...hole, ...board, c]);
    if (CATEGORY_RANK[cat] < min) continue;
    total++;
    const dirty = boardRanks.has(rankIndex(c));
    if (dirty) dirtyAll.push(c);
    const g = byCat.get(cat) ?? { cards: [], dirty: [] };
    g.cards.push(c);
    if (dirty) g.dirty.push(c);
    byCat.set(cat, g);
  }

  const groups: OutsGroup[] = [...byCat.entries()]
    .sort((a, b) => CATEGORY_RANK[b[0]] - CATEGORY_RANK[a[0]])
    .map(([cat, g]) => ({ key: cat, label: cat, cards: g.cards, dirty: g.dirty }));
  return { total, unseen: unseen.length, groups, cards: groups.flatMap((g) => g.cards as Card[]), dirty: dirtyAll };
}

/**
 * 同花听牌的花色：hole+board 里某花色 ≥4 张时返回它（5+ 已是同花，不再算听牌）。
 */
export function flushDrawSuit(hole: readonly Card[], board: readonly Card[]): string | null {
  if (board.length >= 5) return null;
  const count = new Map<string, number>();
  for (const c of [...hole, ...board]) count.set(c[1]!, (count.get(c[1]!) ?? 0) + 1);
  for (const [s, n] of count) if (n >= 4) return s;
  return null;
}

/**
 * 反事实：假装同花听牌不存在，重新数 outs。
 * 对每张 outs 牌：若它是同花花色，则换同点数另一花色再评估——只当成牌靠的点数本身
 * （如 J♦ 在 K♦8♦ 于 T♦9♦6♥Q♣ 上：没有同花它仍是顺子牌，仍算 out）。
 */
export function outsIgnoringFlushDraw(
  hole: readonly [Card, Card],
  board: readonly Card[],
): number {
  const drawSuit = flushDrawSuit(hole, board);
  if (!drawSuit) return enumerateOuts(hole, board).total;
  const used = usedSet(hole, board);
  const base = [...hole, ...board];
  const min = outMinRank(hole, board);
  let total = 0;
  for (const c of FULL_DECK) {
    if (used.has(c)) continue;
    if (c[1] !== drawSuit) {
      if (CATEGORY_RANK[categoryOf([...base, c])] >= min) total++;
      continue;
    }
    // 同花色：换别的花色重评（同点数是否自成顺子及以上）
    for (const s of ["c", "d", "h", "s"]) {
      if (s === drawSuit) continue;
      const alt = `${c[0]}${s}` as Card;
      if (used.has(alt)) continue;
      if (CATEGORY_RANK[categoryOf([...base, alt])] >= min) {
        total++;
        break;
      }
    }
  }
  return total;
}
