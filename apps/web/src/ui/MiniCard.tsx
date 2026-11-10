import type { Card } from "@pp/evaluator";

const SUIT_SYMBOL: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

export function MiniCard({ card }: { card: Card }) {
  const rank = card.slice(0, 1);
  const suit = card.slice(1);
  return (
    <span className={`mini-card suit-${suit}`} aria-label={`${rank}${suit}`}>
      <span className="mini-rank">{rank}</span>
      <span className="mini-suit">{SUIT_SYMBOL[suit] ?? suit}</span>
    </span>
  );
}
