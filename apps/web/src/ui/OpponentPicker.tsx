// 开局前选对手（PLAN 10.1）：直接在牌桌上点座位换人。新手桌 / 混合桌是一键阵容，
// 点任意座位就进入自选；选好的阵容会记住。
import { useState, type ReactNode } from "react";
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  ROSTER_MODES,
  ROSTER_STYLES,
  ROSTER_STYLE_LABELS,
  opponentNames,
  seatsOf,
  type RosterStyle,
  type TableRoster,
} from "../game/roster";
import { PokerTable } from "../table/PokerTable";
import { seatColor, type SeatStyle } from "../table/seatStyle";
import { positionRecord, type TableFrame } from "../table/frame";
import { useLayoutMode } from "./useLayoutMode";
import "./picker.css";
import { tr } from "../i18n";
import { ThemeToggle } from "./ThemeToggle";

interface Props {
  roster: TableRoster;
  onChange: (roster: TableRoster) => void;
  resetStacksEachHand: boolean;
  onResetStacksEachHandChange: (value: boolean) => void;
  onStart: () => void;
  onBack: () => void;
}

const STYLE_HINT: Record<RosterStyle, string> = {
  novice: tr("Makes basic mistakes", "常犯基础错误"),
  rock: tr("Plays only strong hands, rarely bluffs", "只玩好牌，很少诈唬"),
  maniac: tr("Raises constantly, bluffs a lot", "频繁加注，诈唬多"),
  fish: tr("Calls too much, hates folding", "跟得太多，不爱弃牌"),
  reg: tr("Close to solid standard play", "接近正常打法"),
  gto: tr("Solver strategy, hardest to exploit", "求解器打法，最难剥削"),
};

function rosterFrame(roster: TableRoster): TableFrame {
  const styles = seatsOf(roster);
  const names = opponentNames(roster);
  const seat = (i: number, name: string, style?: SeatStyle) => ({
    seat: i,
    name,
    style,
    stack: 200,
    bet: 0,
    folded: false,
    allIn: false,
    inHand: true,
    isHero: i === 0,
    cards: null,
    lastAct: null,
    won: 0,
    thinking: false,
  });
  const seats = [seat(0, tr("You", "你")), ...names.map((n, i) => seat(i + 1, n, styles[i]))];
  return {
    seats,
    button: 0,
    heroSeat: 0,
    positionBySeat: positionRecord(seats.map((s) => s.seat), 0),
    board: [],
    pot: 0,
    bigBlind: 2,
    street: "preflop",
    toAct: null,
    finished: false,
  };
}

export function OpponentPicker({ roster, onChange, resetStacksEachHand, onResetStacksEachHandChange, onStart, onBack }: Props): ReactNode {
  const layout = useLayoutMode();
  const [picked, setPicked] = useState<number | null>(null);
  const seats = seatsOf(roster);

  const pickSeat = (seat: number): void => {
    // 新手桌 / 混合桌上点座位：带着当前阵容切到自选。
    if (roster.mode !== "custom") onChange({ ...roster, mode: "custom", seats });
    setPicked(seat);
  };
  const setStyle = (style: RosterStyle): void => {
    if (picked === null) return;
    const next = [...seats];
    next[picked - 1] = style;
    onChange({ ...roster, mode: "custom", seats: next });
  };
  const pickedStyle = picked !== null ? seats[picked - 1] : undefined;

  return (
    <div className="scr" data-testid="roster-picker">
      <header className="bar">
        <button type="button" className="bar-back" data-testid="roster-back" onClick={onBack}>← {tr("Home", "首页")}</button>
        <span className="bar-title">{tr("Practice Table", "自由桌")}</span>
        <span className="bar-sp" />
        <span className="bar-chip">{tr("100bb · 6-max", "100bb · 盲注 1/2")}</span>
        <ThemeToggle />
      </header>
      <div className={`op${layout === "mobile" ? " is-tall" : ""}`}>
        <div className="pt-stage op-stage">
          <PokerTable
            frame={rosterFrame(roster)}
            shape={layout === "mobile" ? "tall" : "wide"}
            onSeatClick={pickSeat}
            selectedSeat={picked}
            testId="roster-table"
          />
        </div>
        <aside className="op-side">
          <div className="seg2 op-modes" role="group" aria-label={tr("Table lineup", "牌桌阵容")}>
            {ROSTER_MODES.map((mode) => (
              <button
                type="button"
                key={mode.value}
                data-testid={`roster-mode-${mode.value}`}
                aria-pressed={roster.mode === mode.value}
                title={mode.hint}
                onClick={() => {
                  onChange({ ...roster, mode: mode.value });
                  if (mode.value !== "custom") setPicked(null);
                }}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {picked !== null && roster.mode === "custom" ? (
            <div className="op-styles" data-testid="roster-custom">
              <div className="op-styles-h">{tr(`Seat ${picked + 1}`, `座位 ${picked + 1}`)}<span className="bar-sp" /><button type="button" className="op-x" aria-label={tr("Done", "完成")} onClick={() => setPicked(null)}>{tr("Done", "完成")}</button></div>
              <div className="op-style-grid">
                {ROSTER_STYLES.map((style) => (
                  <button
                    type="button"
                    key={style}
                    className={`op-style${pickedStyle === style ? " is-on" : ""}`}
                    data-testid={`roster-style-${style}`}
                    aria-pressed={pickedStyle === style}
                    onClick={() => setStyle(style)}
                  >
                    <i style={{ background: seatColor(style) }}>{ROSTER_STYLE_LABELS[style].slice(0, 1)}</i>
                    <b>{ROSTER_STYLE_LABELS[style]}</b>
                    <small>{STYLE_HINT[style]}</small>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="op-tip">{tr("Tap a seat on the table to change the opponent", "点桌上的座位换人")}</p>
          )}

          {roster.mode === "custom" ? (
            <div className="op-row">
              <span>{tr("Difficulty", "难度")}</span>
              <div className="seg2" data-testid="roster-difficulties">
                {DIFFICULTIES.map((item) => (
                  <button
                    type="button"
                    key={item}
                    data-testid={`roster-difficulty-${item}`}
                    aria-pressed={roster.difficulty === item}
                    onClick={() => onChange({ ...roster, difficulty: item })}
                  >
                    {DIFFICULTY_LABELS[item]}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <label className="op-row op-toggle" data-testid="reset-stacks-toggle">
            <span>{tr("Reset to 100bb every hand", "每手补满 100bb")}</span>
            <input type="checkbox" checked={resetStacksEachHand} onChange={(event) => onResetStacksEachHandChange(event.target.checked)} />
          </label>

          <button type="button" className="op-start" data-testid="roster-start" onClick={onStart}>{tr("Start session", "开始牌局")}</button>
        </aside>
      </div>
    </div>
  );
}
