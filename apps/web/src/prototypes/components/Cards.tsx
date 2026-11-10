// 像素扑克牌。花色四色：♠ 墨黑 / ♥ 红 / ♦ 蓝 / ♣ 绿（与 HUD 效果图 v2 一致）。
import { SUIT_CLASS, SUIT_SYMBOL } from "../data";

export function PlayingCard({
  card,
  size = "md",
  dim = false,
  back = false,
}: {
  card?: string;
  size?: "xs" | "sm" | "md";
  dim?: boolean;
  back?: boolean;
}): React.ReactNode {
  if (back || !card) {
    return <span className={`pcard pcard-${size} back`} aria-label="未翻开的牌" />;
  }
  const rank = card[0] ?? "?";
  const suit = card[1] ?? "s";
  return (
    <span className={`pcard pcard-${size} ${SUIT_CLASS[suit] ?? ""} ${dim ? "dim" : ""}`}>
      <span className="pc-r">{rank}</span>
      <span className="pc-s">{SUIT_SYMBOL[suit] ?? suit}</span>
    </span>
  );
}

export function CardRow({
  cards,
  size = "sm",
  className,
  dim,
}: {
  cards: readonly string[];
  size?: "xs" | "sm" | "md";
  className?: string;
  dim?: boolean;
}): React.ReactNode {
  return (
    <span className={`card-row ${className ?? ""}`}>
      {cards.map((c) => (
        <PlayingCard key={c} card={c} size={size} dim={dim} />
      ))}
    </span>
  );
}
