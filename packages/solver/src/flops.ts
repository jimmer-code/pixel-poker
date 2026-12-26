// 翻牌花色同构规范化 + 代表翻牌查询（PLAN 7.3：1755 种翻牌、~150 个代表、
// 未覆盖的映射到最相似代表）。
//
// 规范形式：三张牌按点数降序（同点数按固定花色序 s>h>d>c，仅用于确定性），
// 花色按出现顺序抽象成 a/b/c，输出 6 字符 key。例如：
//   ["As","Kd","Qh"] → "AaKbQc"（彩虹）  ["As","Ks","Qs"] → "AaKaQa"（同花）
//   ["As","Ah","Kd"] → "AaAbKc"          ["As","Ah","Ad"] → "AaAbAc"（三条面）
// 直接引叶子模块（相对路径 + .ts）：data 生成脚本要用 Node 原生 type-stripping 跑本文件，
// 而 @pp/evaluator 入口 index.ts 内部是无扩展名 import，Node 无法解析；语义与包入口一致。
import { tr } from "@pp/i18n";
import { isCard, rankIndex, SUITS, type Card, type Suit } from "../../evaluator/src/cards.ts";

const SUIT_TIE: readonly Suit[] = ["s", "h", "d", "c"];
const LABELS = ["a", "b", "c"] as const;

function checkFlop(cards: readonly Card[]): void {
  if (cards.length !== 3) throw new Error(`flop needs 3 cards, got ${cards.length}`);
  const seen = new Set<string>();
  for (const c of cards) {
    if (!isCard(c)) throw new Error(`canonicalFlop: bad card ${String(c)}`);
    if (seen.has(c)) throw new Error(`canonicalFlop: duplicate card ${c}`);
    seen.add(c);
  }
}

/** 内部排序：点数降序；同点数按 s>h>d>c（确定性起点，规范形还要在同点牌序上取最小 key）。 */
function sortForCanon(cards: readonly Card[]): Card[] {
  return [...cards].sort(
    (a, b) =>
      rankIndex(b) - rankIndex(a) ||
      SUIT_TIE.indexOf(b[1] as Suit) - SUIT_TIE.indexOf(a[1] as Suit),
  );
}

function keyOfOrder(sorted: readonly Card[]): string {
  const label = new Map<Suit, string>();
  let out = "";
  for (const c of sorted) {
    const s = c[1] as Suit;
    let l = label.get(s);
    if (l === undefined) {
      l = LABELS[label.size]!;
      label.set(s, l);
    }
    out += c[0] + l;
  }
  return out;
}

/**
 * 规范序：同点数的牌存在多种排列（对子两种、三条六种），花色标签按出现顺序分配，
 * 不同排法可能给出不同 key（如 AsAhKs → AaAbKa / AaAbKb，属同一同构类）。
 * 规范序 = 给出字典序最小 key 的那个排列；key 与序一起返回，保证下游一致。
 */
function canonOrder(cards: readonly Card[]): { key: string; order: Card[] } {
  const sorted = sortForCanon(cards);
  const variants: Card[][] = [sorted];
  for (let i = 0; i < 2; i++) {
    if (rankIndex(sorted[i]!) === rankIndex(sorted[i + 1]!)) {
      const alt = sorted.slice();
      [alt[i], alt[i + 1]] = [alt[i + 1]!, alt[i]!];
      variants.push(alt);
    }
  }
  let best = { key: keyOfOrder(sorted), order: sorted };
  for (const v of variants.slice(1)) {
    const k = keyOfOrder(v);
    if (k < best.key) best = { key: k, order: v };
  }
  return best;
}

/** 三张公共牌 → 花色同构规范 key（6 字符）。同构翻牌（只差花色名）得到同一 key。 */
export function canonicalFlop(cards: readonly Card[]): string {
  checkFlop(cards);
  return canonOrder(cards).key;
}

// ── 纹理特征 ──────────────────────────────────────────────────

export type Pairing = "unpaired" | "paired" | "trips";
/**
 * 花色结构：mono 三色同花；tt0/tt1/tt2 两张同花（非对子面下标 = 点数降序序列中
 * 「单花色那张」的位置）；rainbow 三张各不相同。
 * 对子两色面只有一类同构纹理（对子的两张必然异色，唯一可能是踢脚与对子其一
 * 同花），统一记 tt1；三条面三花色必然全异 → rainbow。
 */
export type SuitShape = "mono" | "tt0" | "tt1" | "tt2" | "rainbow";

export interface FlopShape {
  pairing: Pairing;
  suitShape: SuitShape;
  /** 点数降序（rankIndex：2→0 … A→12），对子/三条保留重复位 */
  ranks: [number, number, number];
}

/** 翻牌 → 纹理特征（分层选代表与相似度距离共用）。按规范序取奇偶位置，同构翻牌结果一致。 */
export function flopShape(cards: readonly Card[]): FlopShape {
  checkFlop(cards);
  const sorted = canonOrder(cards).order;
  const ranks = sorted.map(rankIndex) as [number, number, number];
  const [s0, s1, s2] = sorted.map((c) => c[1]) as [Suit, Suit, Suit];

  const pairing: Pairing =
    ranks[0] === ranks[2] ? "trips" : ranks[0] === ranks[1] || ranks[1] === ranks[2] ? "paired" : "unpaired";

  let suitShape: SuitShape;
  if (s0 === s1 && s1 === s2) suitShape = "mono";
  else if (s0 !== s1 && s1 !== s2 && s0 !== s2) suitShape = "rainbow";
  else if (pairing === "paired") suitShape = "tt1"; // 对子两色面：唯一同构类
  else {
    const odd = s0 === s1 ? 2 : s0 === s2 ? 1 : 0;
    suitShape = `tt${odd}` as SuitShape;
  }
  return { pairing, suitShape, ranks };
}

const PAIR_ORD: Record<Pairing, number> = { unpaired: 0, paired: 1, trips: 2 };
const SUIT_ORD: Record<SuitShape, number> = { mono: 0, tt0: 1, tt1: 2, tt2: 3, rainbow: 4 };

/**
 * 翻牌相似度距离（越小越相似）：对子结构差 ×100 + 花色结构差 ×10 +
 * 逐位点数差（降序序列的 |Δr| 之和）。同纹理的翻牌按点数距离取最近代表。
 */
export function flopDistance(a: FlopShape, b: FlopShape): number {
  return (
    100 * Math.abs(PAIR_ORD[a.pairing] - PAIR_ORD[b.pairing]) +
    10 * Math.abs(SUIT_ORD[a.suitShape] - SUIT_ORD[b.suitShape]) +
    Math.abs(a.ranks[0] - b.ranks[0]) +
    Math.abs(a.ranks[1] - b.ranks[1]) +
    Math.abs(a.ranks[2] - b.ranks[2])
  );
}

// ── 花色置换 ──────────────────────────────────────────────────

/**
 * repFlop → actualFlop 的花色置换。要求两翻牌同构（canonicalFlop 相同），否则抛错。
 * 映射规则：两副翻牌各自取规范序（min-key 排列）后逐位对齐；同规范标签的位置花色
 * 一致，故 σ 必然是双射且把 rep 牌面正好映到 actual 牌面；没上板的花色按剩余顺序补齐。
 */
export function suitPermutation(
  repFlop: readonly Card[],
  actualFlop: readonly Card[],
): Record<Suit, Suit> {
  const rc = canonOrder(repFlop);
  const ac = canonOrder(actualFlop);
  if (rc.key !== ac.key) {
    throw new Error(`suitPermutation: flops not isomorphic (${rc.key} vs ${ac.key})`);
  }
  const rs = rc.order;
  const as = ac.order;
  const perm = new Map<Suit, Suit>();
  for (let i = 0; i < 3; i++) perm.set(rs[i]![1] as Suit, as[i]![1] as Suit);
  const usedTo = new Set(perm.values());
  const restTo = SUITS.filter((s) => !usedTo.has(s));
  let k = 0;
  for (const s of SUITS) {
    if (!perm.has(s)) perm.set(s, restTo[k++]!);
  }
  return Object.fromEntries(perm) as Record<Suit, Suit>;
}

/** 按花色置换改写组合字符串（"AsKd"、"As" 等偶数长卡串都支持）。 */
export function applySuitPermutation(cards: string, perm: Record<Suit, Suit>): string {
  let out = "";
  for (let i = 0; i + 1 < cards.length; i += 2) {
    out += cards[i]! + perm[cards[i + 1] as Suit];
  }
  return out;
}

/** 把解库（代表翻牌）里的组合映射回实际翻牌的花色。 */
export function remapHands(
  hands: readonly string[],
  repFlop: readonly Card[],
  actualFlop: readonly Card[],
): string[] {
  const perm = suitPermutation(repFlop, actualFlop);
  return hands.map((h) => applySuitPermutation(h, perm));
}

// ── 代表翻牌索引（data/flops/index.json，由 gen-flops.mjs 生成） ──

export interface FlopIndexEntry {
  /** canonical key，如 "AaKbQc" */
  key: string;
  /** 同构权重：映射到该规范形的真实翻牌数（Σ = 22100） */
  weight: number;
  /** 该同构类的一个具体实例（排序后） */
  example: Card[];
}

export interface RepresentativeFlop {
  /** 代表翻牌自身的 canonical key */
  key: string;
  /** 代表翻牌的具体花色（库文件名 = flop.join("")） */
  flop: Card[];
}

export interface FlopIndex {
  version: number;
  flops: FlopIndexEntry[];
  reps: RepresentativeFlop[];
  /** canonical key → reps 下标 */
  map: Record<string, number>;
}

let flopIndex: FlopIndex | null = null;

/** 预注册索引（浏览器 Web Worker / 测试用）。 */
export function registerFlopIndex(idx: FlopIndex): void {
  flopIndex = idx;
}

const isNode = typeof process !== "undefined" && !!process.versions?.node;

/** 读 data/flops/index.json：Node 走文件系统，浏览器走 fetch（应用自行托管该目录）。 */
export async function loadFlopIndex(): Promise<FlopIndex> {
  if (flopIndex) return flopIndex;
  const url = new URL("../../../data/flops/index.json", import.meta.url);
  let idx: FlopIndex;
  if (isNode) {
    const [{ readFile }, { fileURLToPath }] = await Promise.all([
      import("node:fs/promises"),
      import("node:url"),
    ]);
    idx = JSON.parse(await readFile(fileURLToPath(url), "utf8")) as FlopIndex;
  } else {
    const res = await fetch(url);
    if (!res.ok) throw new Error(tr(`fetch flop index failed: HTTP ${res.status}`, `fetch flop index 失败: HTTP ${res.status}`));
    idx = (await res.json()) as FlopIndex;
  }
  flopIndex = idx;
  return idx;
}

/**
 * 翻牌 → 最相似的代表翻牌。
 * exact = true 表示该翻牌与同构的代表完全同构（经花色置换即得精确解）；
 * false 表示映射到距离最近的代表（界面上要标「近似翻牌」）。
 */
export function representativeOf(flop: readonly Card[]): { flop: Card[]; exact: boolean } {
  if (!flopIndex) {
    throw new Error(
      tr(
        "representativeOf: call loadFlopIndex() or registerFlopIndex() first",
        "representativeOf: 先 loadFlopIndex() 或 registerFlopIndex()",
      ),
    );
  }
  const key = canonicalFlop(flop);
  const ri = flopIndex.map[key];
  if (ri === undefined) {
    throw new Error(tr(`representativeOf: unknown flop key ${key}`, `representativeOf: 未知翻牌 key ${key}`));
  }
  const rep = flopIndex.reps[ri]!;
  return { flop: rep.flop, exact: rep.key === key };
}
