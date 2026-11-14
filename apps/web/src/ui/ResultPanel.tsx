import type { HandResult, SeatView } from "../game/controller";
import { MiniCard } from "./MiniCard";

interface Props {
  result: HandResult | null;
  seats: SeatView[];
  heroSeat: number;
  variant: "sidebar" | "drawer";
  /**
   * 一手结束时「复盘这手」（T-30）。不传时仍然显示按钮：点击后派发
   * `pp:open-review` 事件（App 监听后切到复盘屏），这样 T-29 的 TableScreen
   * 不用改签名也能接线。
   */
  onReviewHand?: () => void;
}

/** 「复盘这手」按钮派发的事件名（App 监听）。 */
export const OPEN_REVIEW_EVENT = "pp:open-review";

export function ResultPanel({ result, seats, heroSeat, variant, onReviewHand }: Props) {
  if (!result) return null;
  const heroWon = result.winners.some((w) => w.seat === heroSeat);
  const signedBb = (value: number): string => `${value >= 0 ? "+" : ""}${value.toFixed(2)}bb`;
  const payoutText = (amount: number): string => result.bigBlind ? `+${(amount / result.bigBlind).toFixed(2)}bb` : `+${amount}`;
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

      {result.heroProfitBb !== undefined && result.sessionProfitBb !== undefined ? (
        <div className={`result-profit${result.heroProfitBb >= 0 ? " is-positive" : " is-negative"}`} data-testid="result-profit">
          本手盈亏 <b>{signedBb(result.heroProfitBb)}</b> · 本局累计 <b>{signedBb(result.sessionProfitBb)}</b>
        </div>
      ) : null}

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

      <button
        type="button"
        className="btn result-review-btn"
        data-testid="review-this-hand"
        onClick={() => {
          if (onReviewHand) {
            onReviewHand();
            return;
          }
          globalThis.dispatchEvent(new CustomEvent(OPEN_REVIEW_EVENT));
        }}
      >
        复盘这手
      </button>

      <div className="result-winners">
        {result.winners.map((win) => (
          <span
            key={win.seat}
            className={`winner-chip${win.seat === heroSeat ? " hero" : ""}`}
          >
            {win.name} <b>{payoutText(win.amount)}</b>
          </span>
        ))}
      </div>
    </div>
  );
}
