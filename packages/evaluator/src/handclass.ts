// 起手牌类别：169 种，13×13 网格行优先。
// 网格行/列按点数降序 A K Q J T 9 8 7 6 5 4 3 2：
//   对角线是对子（AA KK … 22）；右上（列>行）是同花；左下（列<行）是不同花。
// 例如第 0 行：AA AKs AQs AJs ATs A9s A8s A7s A6s A5s A4s A3s A2s；
// 第 1 行第 0 列是 AKo。
import { isCard, rankIndex, SUITS, type Card, type Rank } from "./cards";

export type HandClass = string;

const GRID_RANKS: readonly Rank[] = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"];

export const HAND_CLASSES: readonly HandClass[] = (() => {
  const out: HandClass[] = [];
  for (let i = 0; i < 13; i++) {
    for (let j = 0; j < 13; j++) {
      const hi = GRID_RANKS[i]!;
      const lo = GRID_RANKS[j]!;
      if (i === j) out.push(`${hi}${hi}`);
      else if (i < j) out.push(`${hi}${lo}s`);
      else out.push(`${lo}${hi}o`); // 左下：列点数更强，强的在前
    }
  }
  return out;
})();

const CLASS_SET = new Set<string>(HAND_CLASSES);

/** 两张牌 → 起手牌类别（"AA" / "AKs" / "AKo"）。 */
export function handClassOf(c1: Card, c2: Card): HandClass {
  if (!isCard(c1) || !isCard(c2)) throw new Error(`handClassOf: bad card`);
  if (c1 === c2) throw new Error(`handClassOf: duplicate card ${c1}`);
  const i = rankIndex(c1);
  const j = rankIndex(c2);
  if (i === j) return `${c1[0]}${c1[0]}` as HandClass;
  // rankIndex 越大点数越大（2→0 … A→12）
  const hi = i > j ? c1 : c2;
  const lo = i > j ? c2 : c1;
  return `${hi[0]}${lo[0]}${hi[1] === lo[1] ? "s" : "o"}` as HandClass;
}

interface ParsedClass {
  kind: "pair" | "suited" | "offsuit";
  hi: Rank;
  lo: Rank; // 对子时与 hi 相同
}

function parseClass(hc: HandClass): ParsedClass {
  if (typeof hc !== "string" || !CLASS_SET.has(hc)) {
    throw new Error(`combosOf: unknown hand class ${String(hc)}`);
  }
  if (hc.length === 2) {
    return { kind: "pair", hi: hc[0] as Rank, lo: hc[1] as Rank };
  }
  return {
    kind: hc[2] === "s" ? "suited" : "offsuit",
    hi: hc[0] as Rank,
    lo: hc[1] as Rank,
  };
}

/** 某类别的全部具体组合：对子 6、同花 4、不同花 12。 */
export function combosOf(hc: HandClass): [Card, Card][] {
  const p = parseClass(hc);
  const out: [Card, Card][] = [];
  if (p.kind === "pair") {
    for (let i = 0; i < SUITS.length; i++) {
      for (let j = i + 1; j < SUITS.length; j++) {
        out.push([`${p.hi}${SUITS[i]}` as Card, `${p.hi}${SUITS[j]}` as Card]);
      }
    }
    return out;
  }
  if (p.kind === "suited") {
    for (const s of SUITS) {
      out.push([`${p.hi}${s}` as Card, `${p.lo}${s}` as Card]);
    }
    return out;
  }
  for (const s1 of SUITS) {
    for (const s2 of SUITS) {
      if (s1 !== s2) out.push([`${p.hi}${s1}` as Card, `${p.lo}${s2}` as Card]);
    }
  }
  return out;
}
