// 组合级范围工具：组合键、solver 手牌字符串、范围字符串序列化、L3 内存粗估。
// 组合键口径与 postflop-solver 一致：card id = rank*4 + suit（c=0 d=1 h=2 s=3），
// 手牌字符串按 card id 降序（"AsKh"、"3d2c"）。
import { FULL_DECK, rankIndex, type Card, type Suit, type WeightedCombo } from "@pp/evaluator";
import type { SolveInput } from "@pp/solver";

const SUIT_ID: Record<Suit, number> = { c: 0, d: 1, h: 2, s: 3 };

/** 牌 → solver 的 card id（rank<<2 | suit）。 */
export function solverCardId(c: Card): number {
  return rankIndex(c) * 4 + SUIT_ID[c[1] as Suit];
}

/** 组合 → 规范键（card id 小的在前），Map 索引用。 */
export function comboKey(c1: Card, c2: Card): string {
  const [a, b] = solverCardId(c1) < solverCardId(c2) ? [c1, c2] : [c2, c1];
  return `${a}${b}`;
}

/** 组合 → solver 手牌字符串（card id 降序，如 "AsKh"、"3d2c"）。 */
export function solverHandOf(c1: Card, c2: Card): string {
  const [a, b] = solverCardId(c1) >= solverCardId(c2) ? [c1, c2] : [c2, c1];
  return `${a}${b}`;
}

/** 全部 1326 个组合（weight 1）。 */
export function allCombos(): WeightedCombo[] {
  const out: WeightedCombo[] = [];
  for (let i = 0; i < FULL_DECK.length; i++) {
    for (let j = i + 1; j < FULL_DECK.length; j++) {
      out.push({ cards: [FULL_DECK[i]!, FULL_DECK[j]!], weight: 1 });
    }
  }
  return out;
}

/** WeightedCombo[] → 键控 Map（后写覆盖先写）。 */
export function comboMapOf(combos: readonly WeightedCombo[]): Map<string, WeightedCombo> {
  const m = new Map<string, WeightedCombo>();
  for (const wc of combos) m.set(comboKey(wc.cards[0], wc.cards[1]), wc);
  return m;
}

/** 复制一份键控范围。 */
export function cloneRange(m: ReadonlyMap<string, WeightedCombo>): Map<string, WeightedCombo> {
  return new Map(m);
}

/**
 * 按键收窄：freqOf(key) 返回该组合在当前动作上的频率（0..1；组合不在解面里返回
 *  undefined → 保留原权重，宽松兜底）。频率 0 的组合被剔除。
 * 返回 true 表示有收窄发生；freqOf 全 undefined 或全 0 时不动范围（返回 false）。
 */
export function narrowRange(
  m: Map<string, WeightedCombo>,
  freqOf: (key: string, wc: WeightedCombo) => number | undefined,
): boolean {
  let saw = false;
  const out = new Map<string, WeightedCombo>();
  for (const [k, wc] of m) {
    const f = freqOf(k, wc);
    if (f === undefined) {
      out.set(k, wc);
      continue;
    }
    saw = true;
    const w = wc.weight * f;
    if (w > 1e-9) out.set(k, { cards: wc.cards, weight: Math.min(1, w) });
  }
  if (!saw) return false;
  m.clear();
  for (const [k, v] of out) m.set(k, v);
  return true;
}

/** 该范围里每个组合的非弃牌总频率（用于「动作超出树」时的可玩集兜底）。 */
export function keepNonzero(
  m: Map<string, WeightedCombo>,
  keepWeightOf: (key: string, wc: WeightedCombo) => number,
): void {
  for (const [k, wc] of m) {
    const w = keepWeightOf(k, wc);
    m.set(k, { cards: wc.cards, weight: Math.min(1, Math.max(0, w)) });
  }
  for (const [k, wc] of m) if (wc.weight <= 1e-9) m.delete(k);
}

/** 加权范围 → solver 范围字符串（"AsKd:0.5,…"，权重 1 省略冒号）。按权重降序、同权重按键序，确定性输出。 */
export function rangeToCombosString(combos: readonly WeightedCombo[]): string {
  const parts = combos
    .filter((wc) => wc.weight > 1e-9)
    .map((wc) => ({ s: solverHandOf(wc.cards[0], wc.cards[1]), w: wc.weight, k: comboKey(wc.cards[0], wc.cards[1]) }))
    .sort((a, b) => b.w - a.w || (a.k < b.k ? -1 : 1));
  return parts
    .map(({ s, w }) => (w >= 0.999999 ? s : `${s}:${String(Number(w.toFixed(6)))}`))
    .join(",");
}

/** 把指定组合塞进范围（若不在则加入给定权重；若在则权重提到至少 minW）。 */
export function ensureCombo(m: Map<string, WeightedCombo>, cards: [Card, Card], minW: number): void {
  const k = comboKey(cards[0], cards[1]);
  const cur = m.get(k);
  if (!cur) m.set(k, { cards, weight: minW });
  else if (cur.weight < minW) m.set(k, { cards, weight: minW });
}

// ── L3 求解内存粗估 ────────────────────────────────────────────
// postflop-solver 的存储 ≈ Σ节点(组合数×动作数×每元素字节数)，随剩余街数暴涨：
// 河牌只有根+回应；转牌再挂 ~46 个河牌机会节点；翻牌再挂整棵转牌+河牌。
// 以下常数是每「双方组合数之和」的存储字节数上界估计（未压缩存储），用
// T-10 实测（SRP 宽范围 default 树翻牌 ~32GiB 未压缩 / ~1062 组）按剩余街折算
// 并保留余量；宁可高估也不低估（默认上限 1GiB，超了降级）。
const PER_COMBO_BYTES: Record<string, Record<"flop" | "turn" | "river", number>> = {
  default: { flop: 24_000_000, turn: 900_000, river: 24_000 },
  // medium 的转/河子树与 lite 同构（转牌 66%、河牌 75%+全下、加注 3x），翻牌多一个尺度。
  medium: { flop: 12_000_000, turn: 300_000, river: 8_000 },
  lite: { flop: 6_000_000, turn: 300_000, river: 8_000 },
};

/**
 * 粗估一次 solve() 的存储内存（字节）。input.board 决定起始街；input.betTree 决定树大小。
 * 范围按组合 token 数（不是加权数）计 —— 存储按实际组合分配。
 */
export function estimateSolveBytes(input: SolveInput): number {
  const street = input.board.length === 3 ? "flop" : input.board.length === 4 ? "turn" : "river";
  const perCombo = (PER_COMBO_BYTES[input.betTree] ?? PER_COMBO_BYTES.default!)[street];
  return perCombo * (countRangeCombos(input.oopRange) + countRangeCombos(input.ipRange));
}

/** 范围字符串里的组合数：每个逗号 token 展开成组合数（类别按对6/同4/异12，具体牌为1）。 */
export function countRangeCombos(range: string): number {
  let n = 0;
  for (const raw of range.split(/[\s,]+/)) {
    const tok = raw.split(":")[0]!;
    if (tok === "") continue;
    if (/^[2-9TJQKA][cdhs][2-9TJQKA][cdhs]$/.test(tok)) n += 1;
    else if (tok.endsWith("s")) n += 4;
    else if (tok.endsWith("o")) n += 12;
    else if (tok.length === 2 && tok[0] === tok[1]) n += 6;
    else if (tok.length === 2) n += 16; // "AK" = 同花+异花
    else if (tok.endsWith("+")) {
      const body = tok.slice(0, -1);
      // 粗略：+ 展开按平均类别数估计（上界按 13 个类别）
      const per = body.endsWith("s") ? 4 : body.endsWith("o") ? 12 : body.length === 2 && body[0] === body[1] ? 6 : 16;
      n += per * 13;
    } else n += 16;
  }
  return n;
}
