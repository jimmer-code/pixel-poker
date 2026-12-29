import { rankIndex, type Card } from "@pp/evaluator";

export type Texture = "all" | "high" | "flush" | "straight";

export function matchesTexture(board: Card[], card: Card, texture: Texture): boolean {
  if (texture === "all") return true;
  if (texture === "high") return board.every((c) => rankIndex(c) < rankIndex(card));
  if (texture === "flush") return board.filter((c) => c[1] === card[1]).length >= 2;
  const ranks = new Set(board.map(rankIndex));
  const added = rankIndex(card);
  if (ranks.has(added)) return false;
  if (ranks.has(12)) ranks.add(-1);
  for (let low = -1; low <= 8; low++) {
    if (!(low === -1 && added === 12) && (added < low || added > low + 4)) continue;
    if ([...ranks].filter((rank) => rank >= low && rank <= low + 4).length >= 2) return true;
  }
  return false;
}
