import { useEffect, useState } from "react";
import type { Action } from "@pp/engine";
import type { GameView } from "../game/controller";
import type { LayoutMode } from "../game/layout";
import { clampToRange, raiseTarget, type BetFraction } from "../game/betting";

const PRESETS: { label: string; fraction: BetFraction }[] = [
  { label: "1/3 池", fraction: 1 / 3 },
  { label: "1/2 池", fraction: 1 / 2 },
  { label: "2/3 池", fraction: 2 / 3 },
  { label: "满池", fraction: 1 },
  { label: "全下", fraction: "allin" },
];

interface Props {
  view: GameView;
  mode: LayoutMode;
  onAction: (action: Action) => void;
}

export function ActionBar({ view, mode, onAction }: Props) {
  const legal = view.legal;
  const range = legal?.betRange ?? null;
  const canAct = view.waitingForHero && legal !== null;
  const [amount, setAmount] = useState(0);
  const [preset, setPreset] = useState<BetFraction | null>(null);
  const [confirmAllIn, setConfirmAllIn] = useState<number | null>(null);

  useEffect(() => {
    if (range) setAmount(range.min);
    setPreset(null);
    setConfirmAllIn(null);
  }, [view.legal, view.handId, view.street]);

  const targetName = view.seats.find((s) => s.seat === view.toAct)?.name;

  const commitRaise = (to: number): void => {
    if (!range) return;
    onAction({ type: range.kind, to });
    setConfirmAllIn(null);
  };

  const requestRaise = (to: number): void => {
    if (!range) return;
    if (mode === "mobile" && to === range.max) {
      setConfirmAllIn(range.max);
      return;
    }
    commitRaise(to);
  };

  const choosePreset = (fraction: BetFraction): void => {
    const target = raiseTarget(view, fraction);
    if (target === null) return;
    setAmount(target);
    setPreset(fraction);
  };

  useEffect(() => {
    if (!canAct) return;
    const handler = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "f") {
        event.preventDefault();
        onAction({ type: "fold" });
      } else if (key === "c") {
        event.preventDefault();
        onAction(legal?.canCheck ? { type: "check" } : { type: "call" });
      } else if (key === "r") {
        event.preventDefault();
        requestRaise(amount);
      } else if (key >= "1" && key <= "5") {
        const item = PRESETS[Number(key) - 1];
        if (item) {
          event.preventDefault();
          choosePreset(item.fraction);
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  const status = view.waitingForHero
    ? "轮到你行动"
    : view.phase === "hand-end"
      ? "本手结束，正在结算"
      : view.phase === "done"
        ? "自动对局结束"
        : view.phase === "rebuy"
          ? "等待补码"
          : targetName
            ? `${targetName} 正在思考…`
            : "等待发牌…";

  const callLabel = !legal ? "跟注" : legal.canCheck ? "过牌" : `跟注 ${legal.callAmount}bb`;
  const raiseLabel = !range
    ? "加注"
    : amount >= range.max
      ? `全下 ${amount}bb`
      : range.kind === "bet"
        ? `下注 ${amount}bb`
        : `加注到 ${amount}bb`;

  return (
    <div
      className="action-bar"
      data-testid="action-bar"
      data-waiting={view.waitingForHero}
      data-mode={mode}
    >
      <div className="action-status" data-active={view.waitingForHero}>
        {status}
      </div>
      <div className="action-body">
        <div className="action-main">
          <button
            type="button"
            className="act-btn act-fold"
            data-testid="btn-fold"
            disabled={!canAct}
            onClick={() => onAction({ type: "fold" })}
          >
            <span className="act-label">弃牌</span>
            <small className="act-hint">F · fold</small>
          </button>
          <button
            type="button"
            className="act-btn act-call"
            data-testid="btn-call"
            disabled={!canAct}
            onClick={() => onAction(legal?.canCheck ? { type: "check" } : { type: "call" })}
          >
            <span className="act-label">{callLabel}</span>
            <small className="act-hint">C · call</small>
          </button>
          <button
            type="button"
            className="act-btn act-raise"
            data-testid="btn-raise"
            disabled={!canAct || !range}
            onClick={() => requestRaise(amount)}
          >
            <span className="act-label">{raiseLabel}</span>
            <small className="act-hint">R · raise</small>
          </button>
        </div>

        <div className="bet-controls">
          <div className="preset-row">
            {PRESETS.map((item) => (
              <button
                type="button"
                key={item.label}
                className={`preset-btn${preset === item.fraction ? " on" : ""}`}
                data-testid={`preset-${item.label}`}
                disabled={!canAct || !range}
                onClick={() => choosePreset(item.fraction)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="slider-row">
            <input
              type="range"
              className="bet-slider"
              aria-label="下注金额滑条"
              data-testid="bet-slider"
              min={range?.min ?? 0}
              max={range?.max ?? 0}
              step={1}
              value={amount}
              disabled={!canAct || !range}
              onChange={(event) => {
                setAmount(clampToRange(view, Number(event.target.value)));
                setPreset(null);
              }}
            />
            <div className="amount-box">
              {mode === "pc" ? (
                <input
                  type="number"
                  className="amount-input"
                  aria-label="下注金额"
                  data-testid="bet-amount"
                  min={range?.min ?? 0}
                  max={range?.max ?? 0}
                  step={1}
                  value={amount}
                  disabled={!canAct || !range}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isFinite(next)) {
                      setAmount(clampToRange(view, next));
                      setPreset(null);
                    }
                  }}
                />
              ) : (
                <span className="amount-value" data-testid="bet-amount">
                  {amount}
                </span>
              )}
              <span className="amount-unit">bb</span>
            </div>
          </div>
        </div>
      </div>

      {confirmAllIn !== null && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="dialog" data-testid="allin-confirm">
            <h3>确认全下？</h3>
            <p>全下 {confirmAllIn} 筹码，输掉就无法再追回本手。</p>
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={() => setConfirmAllIn(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                data-testid="confirm-allin"
                onClick={() => commitRaise(confirmAllIn)}
              >
                确认全下
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
