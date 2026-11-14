// 牌的像素渲染与选牌器，计算器 / 速练 / 速查卡共用。
import type { Card, Rank, Suit } from "@pp/evaluator";
import { RANKS, SUITS } from "@pp/evaluator";

export const SUIT_GLYPH: Record<Suit, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };

export function CardChip({ card }: { card: Card }) {
  const suit = card[1] as Suit;
  return (
    <span className="mini-card">
      <span>{card[0]}</span>
      <span className={`suit-${suit}`}>{SUIT_GLYPH[suit]}</span>
    </span>
  );
}

export function CardsRow({ cards }: { cards: readonly Card[] }) {
  return (
    <>
      {cards.map((c) => (
        <CardChip key={c} card={c} />
      ))}
    </>
  );
}

interface CardPickerProps {
  /** 已被占用的牌（置灰） */
  used: ReadonlySet<Card>;
  onPick: (c: Card) => void;
}

/** 52 张选牌器：13 行（A→2）× 4 列（花色），手机上每个按钮 ≥44px。 */
export function CardPicker({ used, onPick }: CardPickerProps) {
  const ranks = [...RANKS].reverse();
  return (
    <div className="card-grid" data-testid="card-picker">
      {ranks.map((r: Rank) =>
        SUITS.map((s: Suit) => {
          const c = `${r}${s}` as Card;
          const isUsed = used.has(c);
          return (
            <button
              key={c}
              type="button"
              className={`card-pick${isUsed ? " used" : ""}`}
              data-testid={`pick-${c}`}
              disabled={isUsed}
              onClick={() => onPick(c)}
            >
              <span>{r}</span>
              <span className={`suit-${s}`}>{SUIT_GLYPH[s]}</span>
            </button>
          );
        }),
      )}
    </div>
  );
}
