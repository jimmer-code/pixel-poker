// 共享约定（由 Claude 定义，子任务不要改动签名）。
// 牌用两个字符表示：点数 + 花色，例如 "As" "Td" "2c"。
export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"] as const;
export const SUITS = ["c", "d", "h", "s"] as const;
export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];
export type Card = `${Rank}${Suit}`;

/** 完整一副牌，固定顺序：2c 2d 2h 2s 3c ... As */
export const FULL_DECK: readonly Card[] = RANKS.flatMap((r) => SUITS.map((s) => `${r}${s}` as Card));

export function isCard(x: string): x is Card {
  return x.length === 2 && (RANKS as readonly string[]).includes(x[0]!) && (SUITS as readonly string[]).includes(x[1]!);
}

/** "AsKd" 或 "As Kd" → ["As","Kd"]；非法时抛错 */
export function parseCards(s: string): Card[] {
  const t = s.replace(/[\s,]/g, "");
  if (t.length % 2 !== 0) throw new Error(`bad cards: ${s}`);
  const out: Card[] = [];
  for (let i = 0; i < t.length; i += 2) {
    const c = t.slice(i, i + 2);
    if (!isCard(c)) throw new Error(`bad card: ${c}`);
    out.push(c);
  }
  return out;
}

/** 点数数值：2→0 ... A→12 */
export function rankIndex(c: Card): number {
  return RANKS.indexOf(c[0] as Rank);
}
