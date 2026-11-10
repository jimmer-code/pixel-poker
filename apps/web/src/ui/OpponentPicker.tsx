// 开局前的选对手界面：新手桌 / 混合桌 / 自选，选完点「开始牌局」。
// 视觉沿用主菜单的像素风卡片；窄屏下模式卡片竖排、座位选择两列。
import {
  DIFFICULTIES,
  DIFFICULTY_LABELS,
  ROSTER_MODES,
  ROSTER_STYLES,
  ROSTER_STYLE_LABELS,
  seatName,
  seatsOf,
  type RosterStyle,
  type TableRoster,
} from "../game/roster";

interface Props {
  roster: TableRoster;
  onChange: (roster: TableRoster) => void;
  onStart: () => void;
  onBack: () => void;
}

export function OpponentPicker({ roster, onChange, onStart, onBack }: Props) {
  const setSeat = (index: number, style: RosterStyle): void => {
    const seats = [...roster.seats];
    seats[index] = style;
    onChange({ ...roster, seats });
  };

  return (
    <div className="menu-screen roster-screen">
      <div className="roster-card" data-testid="roster-picker">
        <header className="roster-head">
          <button type="button" className="btn btn-ghost" data-testid="roster-back" onClick={onBack}>
            ← 菜单
          </button>
          <span className="menu-kicker">自由桌 · 选对手</span>
        </header>

        <h1 className="roster-title">这桌坐谁？</h1>
        <p className="roster-sub">
          100bb / 盲注 1/2。换一桌不同风格的对手练手，选好的阵容会记住。
        </p>

        <div className="roster-modes" role="group" aria-label="牌桌阵容">
          {ROSTER_MODES.map((mode) => (
            <button
              type="button"
              key={mode.value}
              className={`roster-mode${roster.mode === mode.value ? " on" : ""}`}
              data-testid={`roster-mode-${mode.value}`}
              aria-pressed={roster.mode === mode.value}
              onClick={() => onChange({ ...roster, mode: mode.value })}
            >
              <b>{mode.label}</b>
              <small>{mode.hint}</small>
            </button>
          ))}
        </div>

        {roster.mode === "custom" ? (
          <div className="roster-custom" data-testid="roster-custom">
            <div className="roster-seat-list">
              {roster.seats.map((style, index) => (
                <label className="roster-seat-row" key={index}>
                  <span className="roster-seat-no">座位 {index + 2}</span>
                  <select
                    data-testid={`roster-seat-${index}`}
                    value={style}
                    onChange={(event) => setSeat(index, event.target.value as RosterStyle)}
                  >
                    {ROSTER_STYLES.map((item) => (
                      <option key={item} value={item}>
                        {ROSTER_STYLE_LABELS[item]}
                      </option>
                    ))}
                    <option value="gto" disabled>
                      GTO（即将开放）
                    </option>
                  </select>
                </label>
              ))}
            </div>

            <div className="roster-difficulty">
              <span className="roster-label">统一难度</span>
              <div className="seg-group roster-diff-group" data-testid="roster-difficulties">
                {DIFFICULTIES.map((item) => (
                  <button
                    type="button"
                    key={item}
                    className={`seg-btn${roster.difficulty === item ? " on" : ""}`}
                    data-testid={`roster-difficulty-${item}`}
                    aria-pressed={roster.difficulty === item}
                    onClick={() => onChange({ ...roster, difficulty: item })}
                  >
                    {DIFFICULTY_LABELS[item]}
                  </button>
                ))}
              </div>
            </div>
            <p className="roster-hint">
              「新手」用自带的新手策略，难度只影响岩石 / 疯子 / 鱼 / 老手。
            </p>
          </div>
        ) : (
          <div className="roster-preview" data-testid="roster-preview">
            {seatsOf(roster).map((style, index) => (
              <span className="roster-chip" data-style={style} key={index}>
                {seatName(style, index + 1)}
              </span>
            ))}
          </div>
        )}

        <div className="roster-foot">
          <span className="roster-hint">
            「GTO」风格即将开放：浏览器端 GTO 环境接入后可选。
          </span>
          <button
            type="button"
            className="btn btn-primary roster-start"
            data-testid="roster-start"
            onClick={onStart}
          >
            开始牌局
          </button>
        </div>
      </div>
    </div>
  );
}
