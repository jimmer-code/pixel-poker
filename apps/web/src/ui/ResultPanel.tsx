import type { HandResult, SeatView } from "../game/controller";
import { MiniCard } from "./MiniCard";

interface Props {
  result: HandResult | null;
  seats: SeatView[];
  heroSeat: number;
  variant: "sidebar" | "drawer";
}

export function ResultPanel({ result, seats, heroSeat, variant }: Props) {
  if (!result) return null;
  const heroWon = result.winners.some((w) => w.seat === heroSeat);
  return (
    <div
      className={`result-panel result-panel--${variant}${heroWon ? " hero-won" : ""}`}
      data-testid="result-panel"
      data-showdown={result.showdowns.length}
      data-hand={result.handId}
      data-variant={variant}
    >
      <div className="result-head">
        <span>
          第 {result.handId} 手 · {result.byFold ? "收下底池" : "摊牌"}
        </span>
        <span className="result-pot">底池 {result.pot}</span>
      </div>

      {result.showdowns.length > 0 && (
        <div className="showdown-list">
          {result.showdowns.map((show) => (
            <div className="showdown-row" key={show.seat}>
              <span className="showdown-name">
                {show.name}
                {show.seat === heroSeat ? "（你）" : ""}
              </span>
              <span className="mini-cards">
                {show.cards.map((card) => (
                  <MiniCard key={card} card={card} />
                ))}
              </span>
              <span className="showdown-label">{show.label}</span>
            </div>
          ))}
        </div>
      )}

      {result.showdowns.length === 0 && (
        <div className="fold-note">
          {seats
            .filter((s) => s.folded)
            .map((s) => s.name)
            .join("、") || "其他人"}
          弃牌
        </div>
      )}

      <div className="result-winners">
        {result.winners.map((win) => (
          <span
            key={win.seat}
            className={`winner-chip${win.seat === heroSeat ? " hero" : ""}`}
          >
            {win.name} <b>+{win.amount}</b>
          </span>
        ))}
      </div>
    </div>
  );
}
