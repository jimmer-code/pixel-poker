// 牌桌 + 动作条。原型不实现完整牌局，只把三个固定局面画出来，供 HUD/点评卡联动。
import { PlayingCard } from "./Cards";
import { actionClass, actionText, chips, freqShort, type Mode } from "../format";
import type { AnyFixture, FixtureA, FixtureB, HeroFreq } from "../types";
import type { ScenarioKey } from "../data";

export function TableStage({
  kind,
  fixture,
  mode,
  variant,
  chosen,
  onChoose,
  showFreq,
  withDock = true,
}: {
  kind: ScenarioKey;
  fixture: AnyFixture;
  mode: Mode;
  variant: "pc" | "mobile";
  chosen: HeroFreq | null;
  onChoose: (f: HeroFreq) => void;
  showFreq: boolean;
  withDock?: boolean;
}): React.ReactNode {
  const a = fixture as FixtureA;
  const b = fixture as FixtureB;
  const board = kind === "B" ? [] : kind === "A" ? [...a.board, "back"] : fixture.board;
  const pot = fixture.pot;
  const heroStack = kind === "B" ? 2000 : a.stack;
  const villainStack = kind === "B" ? 2000 : kind === "A" ? a.stack - a.bet : (fixture as FixtureA).stack;
  const betLabel = kind === "B" ? `开池 ${chips(b.openSize)}` : kind === "A" ? `下注 ${chips(a.bet)}` : "过牌";

  return (
    <div className={`table-stage ${variant}`} data-testid="table-stage">
      <div className="felt">
        <div className="felt-inner">
          <div className="table-pos">6max · 10/20 · SRP</div>
          <div className="pot">
            底池 <b>{chips(pot)}</b>
          </div>
          <div className="board">
            {board.map((c, i) => (
              <PlayingCard key={`${c}-${i}`} card={c === "back" ? undefined : c} back={c === "back"} size={variant === "pc" ? "md" : "sm"} />
            ))}
            {kind === "B" ? <span className="no-board">翻前 · 无公共牌</span> : null}
          </div>

          <div className="villain">
            <div className="seat-plate">
              <b>{kind === "B" ? "BTN 开池" : "BB 对手"}</b>
              <span>{chips(villainStack)}</span>
            </div>
            <div className="bet-chip">{betLabel}</div>
          </div>

          <div className="hero">
            <div className="hero-cards">
              {fixture.hero.map((c) => (
                <PlayingCard key={c} card={c} size={variant === "pc" ? "md" : "sm"} />
              ))}
            </div>
            <div className="seat-plate hero-plate">
              <b>你 · {kind === "B" ? "BB" : "BTN"}</b>
              <span>{chips(heroStack)}</span>
            </div>
          </div>

          <div className="seat ghost left">SB</div>
          <div className="seat ghost right">{kind === "B" ? "CO" : "UTG"}</div>
          {chosen ? <div className="chosen-flag" data-testid="chosen-flag">已选择：{actionText(chosen)}</div> : null}
        </div>
      </div>

      {withDock ? (
        <ActionDock kind={kind} fixture={fixture} mode={mode} chosen={chosen} onChoose={onChoose} showFreq={showFreq} />
      ) : null}
    </div>
  );
}

export function ActionDock({
  kind,
  fixture,
  mode,
  chosen,
  onChoose,
  showFreq,
}: {
  kind: ScenarioKey;
  fixture: AnyFixture;
  mode: Mode;
  chosen: HeroFreq | null;
  onChoose: (f: HeroFreq) => void;
  showFreq: boolean;
}): React.ReactNode {
  const same = (a: HeroFreq | null, b: HeroFreq): boolean => !!a && a.kind === b.kind && a.amount === b.amount;
  return (
    <div className="action-dock" data-testid="action-dock">
      <div className="dock-hint">
        <span>{kind === "B" ? "轮到你（BB）行动" : kind === "A" ? "转牌 · 轮到你行动" : "河牌 · 轮到你行动"}</span>
        {showFreq ? <span className="muted small">按钮下方白条 = GTO 选这个动作的频率</span> : <span className="muted small">L1/L2：不显示 GTO 频率</span>}
      </div>
      <div className="actions">
        {fixture.heroFreqs.map((f) => (
          <button
            key={`${f.kind}-${f.amount ?? ""}`}
            className={`act f-${actionClass(f.kind)} ${same(chosen, f) ? "on" : ""}`}
            data-testid={`action-${f.kind}`}
            onClick={() => onChoose(f)}
            aria-pressed={same(chosen, f)}
          >
            <span className="act-t">{actionText(f)}</span>
            {showFreq ? (
              <>
                <span className="act-sub">{freqShort(f.freq, mode)}</span>
                <span className="gto">
                  <i style={{ width: `${f.freq * 100}%` }} />
                </span>
              </>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}
