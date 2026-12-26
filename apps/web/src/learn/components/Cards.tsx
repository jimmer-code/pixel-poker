// 矢量扑克牌与牌面文字。花色四色：♠ 墨黑 / ♥ 红 / ♦ 蓝 / ♣ 绿（与牌桌和原型一致）。
import type { ReactNode } from "react";
import { SUIT_CLASS, cardText } from "../format";
import { tr } from "../../i18n";

export function PlayingCard({
  card,
  size = "md",
  dim = false,
  back = false,
  label,
}: {
  card?: string;
  size?: "xs" | "sm" | "md";
  dim?: boolean;
  back?: boolean;
  label?: string;
}): ReactNode {
  if (back || !card) {
    return (
      <span
        className={`learn-pcard learn-pcard-${size} back`}
        aria-label={label ?? tr("Face-down card", "未翻开的牌")}
      />
    );
  }
  const rank = card[0] ?? "?";
  const suit = card[1] ?? "s";
  return (
    <span
      className={`learn-pcard learn-pcard-${size} ${SUIT_CLASS[suit] ?? ""} ${dim ? "dim" : ""}`}
      data-card={card}
      aria-label={cardText(card)}
    >
      <span className="learn-pc-r">{rank}</span>
      <span className="learn-pc-s">{cardText(card).slice(1)}</span>
    </span>
  );
}

export function CardRow({
  cards,
  size = "sm",
  dim,
}: {
  cards: readonly string[];
  size?: "xs" | "sm" | "md";
  dim?: boolean;
}): ReactNode {
  return (
    <span className="learn-card-row">
      {cards.map((c) => (
        <PlayingCard key={c} card={c} size={size} dim={dim} />
      ))}
    </span>
  );
}

/**
 * 题面文字：**加粗** 加粗；♠♥♦♣ 按花色着色。
 * 只处理题面需要的两种内联语法，避免把半句 Markdown 渲染成整块 HTML。
 */
export function RichText({ text }: { text: string }): ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return <b key={i}>{suitSpans(part.slice(2, -2))}</b>;
        }
        return <span key={i}>{suitSpans(part)}</span>;
      })}
    </>
  );
}

const SUIT_TOKEN = /([♠♥♦♣])/g;

function suitSpans(text: string): ReactNode[] {
  const pieces = text.split(SUIT_TOKEN);
  return pieces.map((piece, i) => {
    if (piece === "♥" || piece === "♦") {
      return (
        <span key={i} className="learn-suit-h">
          {piece}
        </span>
      );
    }
    if (piece === "♠" || piece === "♣") {
      return (
        <span key={i} className="learn-suit-s">
          {piece}
        </span>
      );
    }
    return <span key={i}>{piece}</span>;
  });
}
