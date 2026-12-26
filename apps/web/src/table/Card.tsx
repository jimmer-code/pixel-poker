import type { CSSProperties } from "react";
import { tr } from "../i18n";

const SUIT_GLYPH: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
const SUIT_NAME_PAIRS: Record<string, readonly [string, string]> = {
  s: ["Spades", "黑桃"],
  h: ["Hearts", "红桃"],
  d: ["Diamonds", "方块"],
  c: ["Clubs", "梅花"],
};

function suitLabel(suit: string, rank: string): string {
  const pair = SUIT_NAME_PAIRS[suit];
  if (!pair) return rank;
  return tr(`${rank} of ${pair[0]}`, `${pair[1]}${rank}`);
}

export interface CardProps {
  /** "As"、"Td"；null = 牌背。 */
  card: string | null;
  className?: string;
  style?: CSSProperties;
  /** 新发出的牌带一个短的落下动画。 */
  deal?: boolean;
  dim?: boolean;
  highlight?: boolean;
}

/** 一张牌：四色牌面（♠ 黑、♥ 红、♦ 蓝、♣ 绿），点数用窄体大字。 */
export function Card({ card, className = "", style, deal, dim, highlight }: CardProps) {
  const cls = ["pt-card", deal ? "is-deal" : "", dim ? "is-dim" : "", highlight ? "is-hl" : "", className].filter(Boolean).join(" ");
  if (!card) return <span className={`${cls} is-back`} style={style} aria-hidden="true" />;
  const rank = card[0] === "T" ? "10" : card[0]!;
  const suit = card[1]!;
  return (
    <span className={`${cls} suit-${suit}`} style={style} role="img" aria-label={suitLabel(suit, rank)} data-card={card}>
      <span className="pt-rank">{rank}</span>
      <span className="pt-suit">{SUIT_GLYPH[suit] ?? suit}</span>
    </span>
  );
}

/** 一行小牌（列表、讲解里引用具体的牌）。 */
export function CardRow({ cards, className = "" }: { cards: readonly string[]; className?: string }) {
  return (
    <span className={`pt-cardrow ${className}`}>
      {cards.map((c) => <Card key={c} card={c} />)}
    </span>
  );
}
