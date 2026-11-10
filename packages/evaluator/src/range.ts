// 起手牌范围解析与阻断过滤。
import { rankIndex, RANKS, SUITS, type Card, type Rank, type Suit } from "./cards";
import { combosOf, type HandClass } from "./handclass";

export interface WeightedCombo {
  cards: [Card, Card];
  /** 权重 ∈ (0,1]，用于按权重抽样 */
  weight: number;
}

const COMBO_RE = /^([2-9TJQKA][cdhs])([2-9TJQKA][cdhs])$/;
const PAIR_RE = /^([2-9TJQKA])\1$/;
const XY_RE = /^([2-9TJQKA])([2-9TJQKA])([so]?)$/;

/** 具体两张牌 → 规范顺序（点数降序，相同点数按花色序）。 */
function canonPair(c1: Card, c2: Card): [Card, Card] {
  const i = rankIndex(c1);
  const j = rankIndex(c2);
  if (i !== j) return i > j ? [c1, c2] : [c2, c1];
  return SUITS.indexOf(c1[1] as Suit) <= SUITS.indexOf(c2[1] as Suit) ? [c1, c2] : [c2, c1];
}

type Atom =
  | { kind: "pair"; rank: Rank }
  | { kind: "xy"; hi: Rank; lo: Rank; suffix: "" | "s" | "o" };

function parseAtom(tok: string): Atom {
  const pm = PAIR_RE.exec(tok);
  if (pm) return { kind: "pair", rank: pm[1] as Rank };
  const xm = XY_RE.exec(tok);
  if (xm) {
    const hi = xm[1]!;
    const lo = xm[2]!;
    // RANKS 按点数升序（2→A），indexOf 即点数强弱
    if (RANKS.indexOf(lo as Rank) > RANKS.indexOf(hi as Rank)) {
      throw new Error(`parseRange: rank order reversed in "${tok}" (high card first)`);
    }
    if (hi === lo) throw new Error(`parseRange: "${tok}" is a pair, write it as "${hi}${hi}"`);
    return { kind: "xy", hi: hi as Rank, lo: lo as Rank, suffix: (xm[3] || "") as "" | "s" | "o" };
  }
  throw new Error(`parseRange: bad token "${tok}"`);
}

function pairClass(r: Rank): HandClass {
  return `${r}${r}`;
}
function xyClass(hi: Rank, lo: Rank, s: "s" | "o"): HandClass {
  return `${hi}${lo}${s}`;
}

/** rankIndex ∈ [lo, min(hi-1, 12)] 的所有点数（升序）。 */
function loRanksBetween(lo: Rank, capBelow: Rank): Rank[] {
  const loIdx = RANKS.indexOf(lo);
  const capIdx = Math.min(RANKS.indexOf(capBelow) - 1, 12);
  const out: Rank[] = [];
  for (let i = loIdx; i <= capIdx; i++) out.push(RANKS[i]!);
  return out;
}

function ranksBetween(a: Rank, b: Rank): Rank[] {
  const i = RANKS.indexOf(a);
  const j = RANKS.indexOf(b);
  const [lo, hi] = i <= j ? [i, j] : [j, i];
  const out: Rank[] = [];
  for (let k = lo; k <= hi; k++) out.push(RANKS[k]!);
  return out;
}

/** 单个类别原子 → HandClass 列表（"AK" 展开为 AKs+AKo）。 */
function atomToClasses(a: Atom): HandClass[] {
  if (a.kind === "pair") return [pairClass(a.rank)];
  if (a.suffix === "s") return [xyClass(a.hi, a.lo, "s")];
  if (a.suffix === "o") return [xyClass(a.hi, a.lo, "o")];
  return [xyClass(a.hi, a.lo, "s"), xyClass(a.hi, a.lo, "o")];
}

/** "X+"：该类别及更强的同族类别。 */
function plusToClasses(a: Atom): HandClass[] {
  if (a.kind === "pair") {
    const start = RANKS.indexOf(a.rank);
    const out: HandClass[] = [];
    for (let i = start; i <= 12; i++) out.push(pairClass(RANKS[i]!));
    return out;
  }
  const out: HandClass[] = [];
  for (const z of loRanksBetween(a.lo, a.hi)) {
    if (a.suffix !== "o") out.push(xyClass(a.hi, z, "s"));
    if (a.suffix !== "s") out.push(xyClass(a.hi, z, "o"));
  }
  return out;
}

/** "X-Y"：两个端点必须同族同大牌（对子↔对子，XYs↔XYs，XYo↔XYo）。 */
function rangeToClasses(a: Atom, b: Atom): HandClass[] {
  if (a.kind === "pair" && b.kind === "pair") {
    return ranksBetween(a.rank, b.rank).map(pairClass);
  }
  if (a.kind === "xy" && b.kind === "xy" && a.hi === b.hi && a.suffix !== "" && a.suffix === b.suffix) {
    return ranksBetween(a.lo, b.lo)
      .filter((z) => RANKS.indexOf(z) < RANKS.indexOf(a.hi))
      .map((z) => xyClass(a.hi, z, a.suffix as "s" | "o"));
  }
  throw new Error(`parseRange: incompatible range endpoints`);
}

/** 一个类别 token → HandClass 列表（具体组合 "AhKh" 由调用方先行拦截）。 */
function tokenToClasses(tok: string): HandClass[] {
  let plus = false;
  let body = tok;
  if (body.endsWith("+")) {
    plus = true;
    body = body.slice(0, -1);
  }
  if (body.includes("-")) {
    if (plus) throw new Error(`parseRange: bad token "${tok}"`);
    const parts = body.split("-");
    if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
      throw new Error(`parseRange: bad range "${tok}"`);
    }
    return rangeToClasses(parseAtom(parts[0]!), parseAtom(parts[1]!));
  }
  const atom = parseAtom(body);
  return plus ? plusToClasses(atom) : atomToClasses(atom);
}

/**
 * 解析范围字符串 → 加权具体组合。
 * 支持："AA"、"AKs"、"AKo"、"AK"(=s+o)、"TT+"、"A2s+"、"KTo+"、"22-55"、
 * "A5s-A2s"、具体组合 "AhKh"、权重 "AKs:0.5"，逗号/空格分隔。
 * 同一组合重复出现时取最后一次的权重。
 */
export function parseRange(s: string): WeightedCombo[] {
  const out = new Map<string, WeightedCombo>();
  const trimmed = s.trim();
  if (trimmed === "") return [];
  for (const raw of trimmed.split(/[\s,]+/)) {
    if (raw === "") continue;
    let tok = raw;
    let weight = 1;
    const ci = tok.lastIndexOf(":");
    if (ci >= 0) {
      const w = Number(tok.slice(ci + 1));
      if (!Number.isFinite(w) || w <= 0 || w > 1) {
        throw new Error(`parseRange: bad weight in "${raw}"`);
      }
      weight = w;
      tok = tok.slice(0, ci);
    }
    const cm = COMBO_RE.exec(tok);
    if (cm && cm[1] === cm[2]) {
      throw new Error(`parseRange: identical cards in "${raw}"`);
    }
    const combos: [Card, Card][] = cm
      ? [canonPair(cm[1] as Card, cm[2] as Card)]
      : tokenToClasses(tok).flatMap((hc) => combosOf(hc));
    for (const [c1, c2] of combos) {
      const key = c1 < c2 ? `${c1}${c2}` : `${c2}${c1}`;
      out.set(key, { cards: [c1, c2], weight });
    }
  }
  return [...out.values()];
}

/** 去掉与 dead 牌冲突的组合。 */
export function removeBlocked(range: readonly WeightedCombo[], dead: readonly Card[]): WeightedCombo[] {
  if (dead.length === 0) return range.slice();
  const deadSet = new Set<Card>(dead);
  return range.filter((wc) => !deadSet.has(wc.cards[0]) && !deadSet.has(wc.cards[1]));
}
