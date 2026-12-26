// 强度档位（PLAN 6.5.7：简明模式至少 5 档，「一对」必须拆成「顶对」「中对及以下」）。
//
// 这里只做「分类」，不做牌力大小比较：成手牌一律用 @pp/evaluator 的 describeHand
// 给出的 category（同花/葫芦/三条/两对/一对/高牌）来判；听牌用「还差一张能成同花或
// 顺子」的 outs 计数判断（这是 outs 结构，不是另一套牌力排序）。翻前没有公共牌，
// 用注入的「对随机手牌的权益」查表分档 —— 权益本身由 @pp/evaluator 计算
// （见 preflopEquity.ts），所以这里也不自己写翻前牌力。
import {
  describeHand,
  handClassOf,
  rankIndex,
  type Card,
  type HandClass,
} from "@pp/evaluator";
import { tr } from "../i18n";

/** 翻后档位（顺序 = 从强到弱）。 */
export type PostflopTier = "nuts" | "strong" | "topPair" | "pair" | "draw" | "air";
/** 翻前档位（顺序 = 从强到弱）。 */
export type PreflopTier = "premium" | "strong" | "medium" | "marginal" | "weak";
export type TierKey = PostflopTier | PreflopTier;

export const POSTFLOP_TIERS: readonly PostflopTier[] = [
  "nuts",
  "strong",
  "topPair",
  "pair",
  "draw",
  "air",
];

export const PREFLOP_TIERS: readonly PreflopTier[] = [
  "premium",
  "strong",
  "medium",
  "marginal",
  "weak",
];

const TIER_LABEL_PAIRS: Record<TierKey, readonly [string, string]> = {
  nuts: ["Very strong", "超强牌"],
  strong: ["Strong", "强牌"],
  topPair: ["Top pair", "顶对"],
  pair: ["Middle pair & below", "中对及以下"],
  draw: ["Draw", "听牌"],
  air: ["Air", "空气"],
  premium: ["Premium", "超强牌"],
  medium: ["Medium", "中等牌"],
  marginal: ["Marginal", "边缘牌"],
  weak: ["Weak", "弱牌"],
};

export function tierLabel(key: TierKey): string {
  const [en, zh] = TIER_LABEL_PAIRS[key];
  return tr(en, zh);
}

/** 档位标签（按当前语言动态读取，支持运行时切换）。 */
export const TIER_LABEL: Record<TierKey, string> = {
  get nuts() { return tierLabel("nuts"); },
  get strong() { return tierLabel("strong"); },
  get topPair() { return tierLabel("topPair"); },
  get pair() { return tierLabel("pair"); },
  get draw() { return tierLabel("draw"); },
  get air() { return tierLabel("air"); },
  get premium() { return tierLabel("premium"); },
  get medium() { return tierLabel("medium"); },
  get marginal() { return tierLabel("marginal"); },
  get weak() { return tierLabel("weak"); },
};

const TIER_NOTE_EN =
  "Made hands are grouped by @pp/evaluator hand category: straight or better = Very strong, trips / two pair = Strong, one pair split into Top pair (incl. overpairs) and Middle pair & below; unpaired hands with a flush or straight draw = Draw, everything else = Air.";

/** 档位口径说明（界面角标/提示用）。 */
export const TIER_NOTE =
  "成手牌按 @pp/evaluator 的牌型分档：顺子及以上=超强牌，三条/两对=强牌，一对拆成顶对（含超对）和对中及以下；还没成牌但有同花/顺子听牌=听牌，其余=空气。";

const PREFLOP_TIER_NOTE_EN =
  "No community cards yet preflop: hands are grouped by equity vs a random hand (≥70% Premium, ≥62% Strong, ≥55% Medium, ≥47% Marginal, else Weak).";

/** 翻前档位口径。 */
export const PREFLOP_TIER_NOTE =
  "翻前还没有公共牌：按这类起手牌对随机手牌的胜率分档（≥70% 超强、≥62% 强、≥55% 中等、≥47% 边缘，其余弱牌）。";

/** 按档位桶选口径说明：翻前桶用翻前说明，翻后用牌型说明。 */
export function tierNoteFor(buckets: readonly { key: TierKey }[]): string {
  const preflopOnly = new Set<string>(["premium", "medium", "marginal", "weak"]);
  return buckets.some((b) => preflopOnly.has(b.key))
    ? tr(PREFLOP_TIER_NOTE_EN, PREFLOP_TIER_NOTE)
    : tr(TIER_NOTE_EN, TIER_NOTE);
}

/** 翻前权益 → 档位（阈值是经验值；权益由 @pp/evaluator 对随机手牌算出）。 */
export function preflopTierOf(equity: number): PreflopTier {
  if (!Number.isFinite(equity)) throw new Error("preflopTierOf: equity must be finite");
  if (equity >= 0.7) return "premium";
  if (equity >= 0.62) return "strong";
  if (equity >= 0.55) return "medium";
  if (equity >= 0.47) return "marginal";
  return "weak";
}

/** 听牌：还差一张同花。公开牌里某花色已有 4 张，且还有公共牌要发。 */
function isFlushDraw(cards: readonly Card[], board: readonly Card[]): boolean {
  if (board.length >= 5) return false;
  const bySuit = new Map<string, number>();
  for (const c of cards) bySuit.set(c[1]!, (bySuit.get(c[1]!) ?? 0) + 1);
  for (const n of bySuit.values()) if (n === 4) return true;
  return false;
}

/**
 * 听牌：还差一张顺子（两头或卡顺）。
 * 把点数看成 5 连张窗口：任一个窗口里已有 4 个点数，再来一张该窗口的点数就成顺子。
 * A 作 1 的轮子（A2345）单独补一个窗口。
 */
function isStraightDraw(cards: readonly Card[], board: readonly Card[]): boolean {
  if (board.length >= 5) return false;
  const ranks = new Set(cards.map((c) => rankIndex(c)));
  const has = (r: number): boolean => ranks.has(((r % 13) + 13) % 13);
  // 窗口起点：2..T（rankIndex 0..8），再加 A-5 轮子（A=12 当 1）。
  for (let start = 0; start <= 8; start++) {
    let n = 0;
    for (let r = start; r < start + 5; r++) if (has(r)) n++;
    if (n === 4) return true;
  }
  let wheel = 0;
  for (const r of [12, 0, 1, 2, 3]) if (has(r)) wheel++;
  return wheel === 4;
}

/**
 * 翻后档位：5～7 张（底牌 + 公共牌）已经成牌时按 category 分；
 * 只有一对时按「这一对是不是顶对」拆开；没成牌再看听牌。
 */
export function postflopTierOf(cards: readonly [Card, Card], board: readonly Card[]): PostflopTier {
  if (board.length < 3 || board.length > 5) {
    throw new Error(`postflopTierOf: board must be 3-5 cards, got ${board.length}`);
  }
  const all = [...cards, ...board];
  const category = describeHand(all).category;
  if (
    category === "straight-flush" ||
    category === "quads" ||
    category === "full-house" ||
    category === "flush" ||
    category === "straight"
  ) {
    return "nuts";
  }
  if (category === "trips" || category === "two-pair") return "strong";
  if (category === "pair") {
    const boardMax = Math.max(...board.map((c) => rankIndex(c)));
    const [r1, r2] = cards.map((c) => rankIndex(c)) as [number, number];
    // 口袋对高于牌面最高张 = 超对，和对顶对一样算「顶对」档（都强于普通顶对）。
    if (r1 === r2) return r1 >= boardMax ? "topPair" : "pair";
    return r1 === boardMax || r2 === boardMax ? "topPair" : "pair";
  }
  if (isFlushDraw(all, board) || isStraightDraw(all, board)) return "draw";
  return "air";
}

/**
 * 任意局面 → 档位。翻前（公共牌 < 3 张）必须提供 preflopEquity 查表函数；
 * 没有提供时退化为「空气」并说明原因（调用方应总是给）。
 */
export function tierOf(
  cards: readonly [Card, Card],
  board: readonly Card[],
  preflopEquity?: (hc: HandClass) => number,
): TierKey {
  if (board.length >= 3) return postflopTierOf(cards, board);
  if (preflopEquity) return preflopTierOf(preflopEquity(handClassOf(cards[0], cards[1])));
  return "weak";
}

export interface TierEntry {
  cards: readonly [Card, Card];
  weight: number;
  /** 与调用方动作列表对齐的频率；没有策略（只有范围）时传 null。 */
  freqs: readonly number[] | null;
}

export interface TierBucket {
  key: TierKey;
  label: string;
  /** 加权组合数（小数）。 */
  combos: number;
  /** 该档涉及的起手牌类别数。 */
  classes: number;
  /** 与动作列表对齐的加权频率；没有策略时为 null。 */
  mix: number[] | null;
}

/**
 * 把一手范围的每个组合分档汇总。返回**全部**档位（没牌的那档 combos=0），
 * 这样左右/前后对比时行是稳定的。
 */
export function tierBuckets(
  entries: readonly TierEntry[],
  opts: {
    board: readonly Card[];
    actionCount: number;
    preflopEquity?: (hc: HandClass) => number;
  },
): TierBucket[] {
  const preflop = opts.board.length < 3;
  const keys: readonly TierKey[] = preflop ? PREFLOP_TIERS : POSTFLOP_TIERS;
  const acc = new Map<TierKey, { combos: number; classes: Set<HandClass>; mix: number[] }>();
  for (const key of keys) {
    acc.set(key, { combos: 0, classes: new Set(), mix: new Array<number>(opts.actionCount).fill(0) });
  }
  for (const e of entries) {
    if (!(e.weight > 0)) continue;
    const key = tierOf(e.cards, opts.board, opts.preflopEquity);
    const b = acc.get(key);
    if (!b) continue;
    b.combos += e.weight;
    b.classes.add(handClassOf(e.cards[0], e.cards[1]));
    if (e.freqs) {
      for (let i = 0; i < opts.actionCount; i++) {
        b.mix[i] = (b.mix[i] ?? 0) + e.weight * (e.freqs[i] ?? 0);
      }
    }
  }
  return keys.map((key) => {
    const b = acc.get(key)!;
    const mixed = b.combos > 0 && entries.some((e) => e.weight > 0 && e.freqs !== null);
    return {
      key,
      label: TIER_LABEL[key],
      combos: b.combos,
      classes: b.classes.size,
      mix: mixed && b.combos > 0 ? b.mix.map((v) => v / b.combos) : null,
    };
  });
}

