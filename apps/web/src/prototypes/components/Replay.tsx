// 复盘页（PLAN 6.1C / 6.5.4）：逐街回放 + 每个决策点的 GTO 频率与 EV 损失 +
// 双方范围热力图随街变化 + 权益曲线 + 反事实滑条（拖动对手下注额看结论翻转）。
import { useState, type ReactNode } from "react";
import { evCall, potOdds } from "@pp/strategy";
import { Num } from "./How";
import { PlayingCard } from "./Cards";
import { RangeHeatmap } from "./RangeHeatmap";
import { actionClass, actionName, chips, chipsSigned, freq, freqTight, prob, type Mode } from "../format";
import { criticalBet } from "../data";
import type { ReplayFixture } from "../types";
import { specArithmetic, specEvCall, specPotOdds } from "../specs";

export function Replay({ replay, mode }: { replay: ReplayFixture; mode: Mode }): ReactNode {
  const [streetIdx, setStreetIdx] = useState(2);
  const [side, setSide] = useState(0);
  const [bet, setBet] = useState(150);
  const street = replay.streets[streetIdx] ?? replay.streets[0]!;
  const sideIdx = street.rangeAlt && side === 1 ? 1 : 0;
  const snapshot = sideIdx === 1 && street.rangeAlt ? street.rangeAlt : street.range;

  return (
    <section className="panel replay" data-testid="replay">
      <div className="panel-head">
        <div className="ph-left">
          <b>复盘 · 一手牌逐街回放</b>
          <span className="tag">PLAN 6.1C</span>
        </div>
        <span className="ph-note">K♦8♦ · 10/20 · BTN vs BB</span>
      </div>

      <div className="replay-wide">
        <div className="replay-col replay-left">
          <div className="street-tabs" data-testid="street-tabs">
            {replay.streets.map((s, i) => (
              <button
                key={s.key}
                className={`street-tab ${i === streetIdx ? "on" : ""}`}
                data-testid={`replay-street-${s.key}`}
                onClick={() => {
                  setStreetIdx(i);
                  setSide(0);
                }}
                aria-pressed={i === streetIdx}
              >
                <b>{s.label}</b>
                <small>{s.board.length > 0 ? s.board.map((c) => `${c[0]}${c[1] === "d" ? "♦" : c[1] === "h" ? "♥" : c[1] === "c" ? "♣" : "♠"}`).join(" ") : "—"}</small>
              </button>
            ))}
          </div>

          <div className="replay-table" data-testid="replay-table">
            <div className="rt-pot">
              底池 <b>{chips(street.potAfter)}</b>
            </div>
            <div className="rt-board">
              {street.board.map((c) => (
                <PlayingCard key={c} card={c} size="sm" />
              ))}
            </div>
            <div className="rt-hero">
              <span>你</span>
              <span className="rt-cards">
                {replay.hero.map((c) => (
                  <PlayingCard key={c} card={c} size="sm" />
                ))}
              </span>
              <span className="rt-eq">
                权益 <b>{prob(street.equity, mode)}</b>
                {street.equityExact ? <small> 精确</small> : <small> 抽样</small>}
              </span>
            </div>
          </div>

          <div className="events" data-testid="replay-events">
            {street.events.map((e, i) => (
              <div className="event" key={i}>
                <span className={`ev-who ${e.actor}`}>{e.actor === "hero" ? "你" : "BB"}</span>
                <span>{e.text}</span>
              </div>
            ))}
          </div>

          <div className="decisions" data-testid="replay-decisions">
            {street.decisions.map((d) => (
              <div className="decision" key={d.key} data-testid={`decision-${d.key}`}>
                <div className="dec-head">
                  <b>{d.title}</b>
                  {d.rating ? (
                    <span className={`badge badge-sm ${ratingClass(d.rating)}`} data-testid={`replay-rating-${d.key}`}>
                      {d.rating}
                    </span>
                  ) : (
                    <span className="badge badge-sm r-none">未求解</span>
                  )}
                </div>
                <div className="dec-action">你的动作：{d.action}</div>
                {d.available ? (
                  <>
                    <div className="dec-gto">
                      {d.gto.map((g) => (
                        <div className="dec-row" key={`${g.kind}-${g.amount ?? ""}`}>
                          <span className="dec-n">{actionName(g.kind)}</span>
                          <span className="dec-bar">
                            <i className={`f-${actionClass(g.kind)}`} style={{ width: `${g.freq * 100}%` }} />
                          </span>
                          <span className="dec-f">{freqTight(g.freq, mode)}</span>
                          <span className="dec-ev">{g.ev === null ? "—" : chipsSigned(g.ev)}</span>
                        </div>
                      ))}
                    </div>
                    <div className="dec-loss">
                      {d.evLossChips === null ? (
                        <span className="muted">翻前表没有 EV，只按频率评级。</span>
                      ) : d.evLossChips <= 0.01 ? (
                        <span>和最佳动作一样：EV 损失 ≈ 0。</span>
                      ) : (
                        <>
                          EV 损失{" "}
                          <b>
                            <Num
                              spec={specArithmetic("EV 损失", "最佳动作 EV − 你的动作 EV", `${chips(d.evLossChips)} 筹码`, chipsSigned(-d.evLossChips))}
                              testid={`loss-${d.key}`}
                            >
                              {chips(d.evLossChips)}
                            </Num>{" "}
                            筹码
                          </b>
                          · 每 100 手 {mode === "pro" ? `${(d.evLossBb100 ?? 0).toFixed(0)} bb` : `${Math.round(d.evLossBb100 ?? 0)} bb`}
                        </>
                      )}
                    </div>
                    {d.mixed ? <div className="dec-mixed">混合策略：按频率随机化</div> : null}
                    <p className="dec-note">{d.note}</p>
                  </>
                ) : (
                  <p className="dec-note">{d.note}</p>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="replay-col replay-mid">
          {street.rangeAlt ? (
            <div className="range-toggle" data-testid="replay-range-toggle">
              {[street.range, street.rangeAlt].map((snap, i) => (
                <button
                  key={i}
                  className={sideIdx === i ? "on" : ""}
                  data-testid={`range-side-${i}`}
                  onClick={() => setSide(i)}
                  aria-pressed={sideIdx === i}
                >
                  {shortRangeName(snap)}
                </button>
              ))}
            </div>
          ) : null}
          <RangeHeatmap
            snapshot={snapshot}
            mode={mode}
            heroClass="K8s"
            title={`${street.label} · ${shortRangeName(snapshot)}`}
            testid="replay-range"
            guide={false}
          />
        </div>

        <div className="replay-col replay-right">
          <EquityCurve replay={replay} mode={mode} active={streetIdx} onPick={setStreetIdx} />
          <Counterfactual replay={replay} mode={mode} bet={bet} setBet={setBet} />
        </div>
      </div>
    </section>
  );
}

function shortRangeName(snap: { label: string }): string {
  if (snap.label.startsWith("BB")) return "BB 范围";
  if (snap.label.startsWith("BTN")) return "BTN 范围";
  return "范围";
}

function ratingClass(r: string): string {
  if (r === "最佳") return "r-best";
  if (r === "可接受") return "r-ok";
  if (r === "失误") return "r-warn";
  return "r-bad";
}

function EquityCurve({
  replay,
  mode,
  active,
  onPick,
}: {
  replay: ReplayFixture;
  mode: Mode;
  active: number;
  onPick: (i: number) => void;
}): ReactNode {
  const n = replay.streets.length;
  const pts = replay.streets.map((s, i) => ({
    x: 12 + (i * 232) / Math.max(1, n - 1),
    y: 88 - s.equity * 74,
    s,
    i,
  }));
  return (
    <div className="equity-card" data-testid="replay-equity">
      <div className="sub-head">
        <b>权益曲线</b>
        <span className="muted small">K♦8♦ 对 BB 范围</span>
      </div>
      <svg viewBox="0 0 260 112" role="img" aria-label="权益曲线">
        {[0, 0.5, 1].map((g) => (
          <line key={g} x1="12" x2="244" y1={88 - g * 74} y2={88 - g * 74} className="chart-grid" />
        ))}
        <polyline points={pts.map((p) => `${p.x},${p.y}`).join(" ")} className="eq-line" />
        {pts.map((p) => (
          <g key={p.s.key} onClick={() => onPick(p.i)} className="eq-pt" role="button" aria-label={`${p.s.label} ${(p.s.equity * 100).toFixed(1)}%`}>
            <circle cx={p.x} cy={p.y} r={p.i === active ? 4 : 2.6} className={p.i === active ? "eq-dot on" : "eq-dot"} />
            <text x={p.x} y={p.y - 7} textAnchor="middle" className="chart-label">
              {(p.s.equity * 100).toFixed(0)}%
            </text>
            <text x={p.x} y="103" textAnchor="middle" className="chart-label">
              {p.s.label}
            </text>
          </g>
        ))}
        <text x="12" y="12" className="chart-label muted">100%</text>
        <text x="12" y="86" className="chart-label muted">0%</text>
      </svg>
      <p className="muted small">
        权益 = 摊牌时赢的概率（含平分）。翻牌 62% 是听牌 + 高张的权益；河牌掉到 {prob(replay.streets[3]!.equity, mode)}，
        因为 K 高没成牌。
      </p>
    </div>
  );
}

function Counterfactual({
  replay,
  mode,
  bet,
  setBet,
}: {
  replay: ReplayFixture;
  mode: Mode;
  bet: number;
  setBet: (n: number) => void;
}): ReactNode {
  const cf = replay.counterfactual;
  const needed = potOdds(cf.pot, bet);
  const ev = evCall(cf.equity, cf.pot + bet, bet);
  const call = cf.equity > needed;
  const crit = criticalBet(cf.pot, cf.equity);
  return (
    <div className="cf-card" data-testid="counterfactual-panel">
      <div className="sub-head">
        <b>反事实滑条</b>
        <span className="muted small">拖动对手下注额</span>
      </div>
      <div className="slider-wrap">
        <input
          type="range"
          data-testid="bet-slider"
          min={cf.minBet}
          max={cf.maxBet}
          step={cf.step}
          value={bet}
          onChange={(e) => setBet(Number(e.target.value))}
          aria-label="对手下注额"
        />
        <div className="slider-labels">
          <span>{cf.minBet}</span>
          <b data-testid="slider-bet">{bet}</b>
          <span>{cf.maxBet}</span>
        </div>
      </div>
      <div className="cf-grid">
        <div className="kv">
          <span>需要的胜率</span>
          <b>
            <Num spec={specPotOdds(cf.pot, bet)} testid="cf-needed">
              {prob(needed, mode)}
            </Num>
          </b>
        </div>
        <div className="kv">
          <span>你的胜率（15 outs）</span>
          <b>{prob(cf.equity, mode)}</b>
        </div>
        <div className="kv">
          <span>跟注 EV（单街）</span>
          <b>
            <Num spec={specEvCall(cf.equity, cf.pot + bet, bet)} testid="cf-ev">
              {chipsSigned(ev)}
            </Num>
          </b>
        </div>
      </div>
      <div className={`cf-verdict ${call ? "call" : "fold"}`} data-testid="counterfactual-verdict">
        {call ? "跟注" : "弃牌"} <small>{call ? "胜算 ≥ 需要的胜算" : "胜算 < 需要的胜算"}</small>
      </div>
      <div className="cf-scale" aria-hidden="true">
        <span className="cf-line" />
        <span className="cf-crit" style={{ left: `${((crit - cf.minBet) / (cf.maxBet - cf.minBet)) * 100}%` }}>
          <i />
        </span>
        <span className="cf-now" style={{ left: `${((bet - cf.minBet) / (cf.maxBet - cf.minBet)) * 100}%` }} />
      </div>
      <div className="cf-note">
        临界点{" "}
        <b>
          <Num spec={specArithmetic("结论翻转的临界下注额", "b ÷ (p + 2b) = 胜率 → b = 胜率 × p ÷ (1 − 2 × 胜率)", `${(cf.equity * cf.pot).toFixed(1)} ÷ (1 − ${(2 * cf.equity).toFixed(3)}) = ${crit.toFixed(1)}`, `${crit.toFixed(0)}`)} testid="cf-critical">
            {crit.toFixed(0)}
          </Num>
        </b>
        ：下注小于它就跟，大于它就弃（单街账本口径）。
      </div>
    </div>
  );
}
