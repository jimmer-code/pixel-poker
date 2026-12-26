// 复盘深度工具（PLAN 6.1C / 6.5.4）：范围热力图（你 / 对手切换）+ 范围对比、权益曲线、反事实滑条。
// 从旧复盘页拆出来，复盘页把它们放在侧栏的「范围」「走势」两页里。
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { equityVsRanges, handClassOf, seededRng, type Card, type WeightedCombo } from "@pp/evaluator";
import { evCall, potOdds } from "@pp/strategy";
import type { Street } from "@pp/engine";
import type { StrategyActionView } from "@pp/coach";
import type { ExplainMode } from "@pp/explain";
import { RangeHeatmap } from "../viz/RangeHeatmap";
import { RangeCompare, type RangeCompareSide } from "../viz/RangeCompare";
import { classCellsFromRange, classMapOf, type ClassMap } from "../viz/ranges";
import { tierBuckets } from "../viz/tiers";
import { ensurePreflopEquityTable, preflopEquityTable } from "../viz/preflopEquity";
import { freqText } from "../viz/format";
import { fmtBb } from "../table/format";
import { STREET_LABEL, villainRangeOf, type ReplayModel, type ReplayStreet } from "./replay";
import { tr } from "../i18n";

// ───────────────────────── 范围 ─────────────────────────

function villainSeatOf(street: ReplayStreet): number | null {
  for (const d of street.decisions) {
    if (!d.advice) continue;
    for (const s of d.obs.seats) {
      if (s.seat === d.obs.seat || s.folded || !s.inHand) continue;
      if ((d.advice.ranges[s.seat] ?? []).length > 0) return s.seat;
    }
  }
  return null;
}

type BucketInput = { cards: readonly [Card, Card]; weight: number; freqs: readonly number[] | null };

function usePreflopEquityReady(): boolean {
  const [ready, setReady] = useState(() => preflopEquityTable() !== null);
  useEffect(() => {
    if (ready) return;
    let alive = true;
    void ensurePreflopEquityTable(seededRng(20261114)).then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [ready]);
  return ready;
}

export function RangeTools({ model, street, mode }: { model: ReplayModel; street: ReplayStreet; mode: ExplainMode }): ReactNode {
  const [side, setSide] = useState<"hero" | "villain">("hero");
  useEffect(() => setSide("hero"), [street.street]);
  const equityReady = usePreflopEquityReady();

  const withAdvice = street.decisions.find((d) => d.advice);
  const strategy = street.decisions.find((d) => d.advice?.rangeStrategy)?.advice?.rangeStrategy ?? null;
  const actions: StrategyActionView[] = strategy?.actions ?? withAdvice?.advice?.spot.actions.map((a) => a.action) ?? [];
  const heroRange: readonly WeightedCombo[] = withAdvice?.advice?.ranges[model.heroSeat] ?? [];
  const villainSeat = villainSeatOf(street);
  const villainRange: readonly WeightedCombo[] = (villainSeat !== null ? withAdvice?.advice?.ranges[villainSeat] : undefined) ?? [];
  const activeRange = side === "hero" ? heroRange : villainRange;

  const preflop = equityReady && street.board.length < 3 ? preflopEquityTable() : null;
  const opts = useMemo(
    () => (preflop ? { preflopEquity: (hc: string) => preflop.get(hc) ?? 0 } : {}),
    [preflop],
  );

  const strategyInput = useMemo<BucketInput[] | null>(
    () =>
      strategy
        ? strategy.hands
            .filter((h) => h.combo.length === 4 && h.weight > 0)
            .map((h) => ({ cards: [h.combo.slice(0, 2) as Card, h.combo.slice(2, 4) as Card] as const, weight: h.weight, freqs: h.freqs }))
        : null,
    [strategy],
  );
  const rangeInput = (range: readonly WeightedCombo[]): BucketInput[] =>
    range.filter((wc) => wc.weight > 0).map((wc) => ({ cards: wc.cards, weight: wc.weight, freqs: null }));

  const heroBuckets = useMemo(
    () =>
      strategyInput
        ? tierBuckets(strategyInput, { board: street.board, actionCount: strategy?.actions.length ?? 0, ...opts })
        : tierBuckets(rangeInput(heroRange), { board: street.board, actionCount: 0, ...opts }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [strategyInput, heroRange, street.board, opts],
  );
  const villainBuckets = useMemo(
    () => tierBuckets(rangeInput(villainRange), { board: street.board, actionCount: 0, ...opts }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [villainRange, street.board, opts],
  );

  const classMap: ClassMap | null = useMemo(() => {
    if (side === "hero" && strategy) return classMapOf(strategy, street.board);
    if (activeRange.length === 0) return null;
    return classCellsFromRange(activeRange, street.board);
  }, [side, strategy, activeRange, street.board]);

  const heroClass = model.heroCards ? handClassOf(model.heroCards[0], model.heroCards[1]) : null;
  const showStrategy = side === "hero" && strategy !== null;

  return (
    <div className="rt" data-testid="review-range">
      <div className="rt-head">
        <div className="seg2" role="group" aria-label={tr("Switch range", "切换范围")}>
          <button type="button" data-testid="review-range-hero" aria-pressed={side === "hero"} onClick={() => setSide("hero")}>{tr("You", "你")}</button>
          <button type="button" data-testid="review-range-villain" aria-pressed={side === "villain"} disabled={villainRange.length === 0} onClick={() => setSide("villain")}>{tr("Villain", "对手")}</button>
        </div>
        <span className="rt-street">{street.label}</span>
      </div>
      <RangeHeatmap
        classes={classMap}
        {...(showStrategy
          ? {}
          : {
              missingNote: withAdvice?.advice
                ? tr(
                    `${withAdvice.advice.layer === "L4" ? "Heuristic approx." : "Preflop chart"} has no per-combo strategies; shaded by range weight.`,
                    `${withAdvice.advice.layer === "L4" ? "启发式近似" : "翻前表"}没有逐组合策略，这里按范围权重上色。`,
                  )
                : tr("No advice or range data for this street.", "这一街没有建议，也没有范围数据。"),
            })}
        mode={mode === "pro" ? "pro" : "simple"}
        actions={actions}
        heroClass={side === "hero" ? heroClass : null}
        guide={false}
        title={`${street.label} · ${side === "hero" ? tr("Your range", "你的范围") : tr("Villain range", "对手范围")}`}
        simpleBuckets={side === "hero" ? heroBuckets : villainBuckets}
        testid="review-heatmap"
        bigBlind={model.record.history.config.bigBlind}
      />
      {heroRange.length > 0 ? (
        <div data-testid="review-compare">
          <RangeCompare
            mode={mode === "pro" ? "pro" : "simple"}
            left={{ label: tr("You", "你"), range: heroRange, buckets: heroBuckets } satisfies RangeCompareSide}
            right={{ label: tr("Villain", "对手"), range: villainRange, buckets: villainBuckets } satisfies RangeCompareSide}
            board={street.board}
            actions={actions}
            hideAggression
            bigBlind={model.record.history.config.bigBlind}
            testid="review-compare-inner"
          />
        </div>
      ) : null}
    </div>
  );
}

// ───────────────────────── 权益曲线 ─────────────────────────

export interface EquityPoint {
  street: Street;
  equity: number;
  exact: boolean;
}

/** hero 手牌对对手范围逐街胜率（只算有范围数据的街）。 */
export function useEquityCurve(model: ReplayModel): EquityPoint[] {
  const [points, setPoints] = useState<EquityPoint[]>(() => model.streets.map((s) => ({ street: s.street, equity: NaN, exact: false })));
  const cancelled = useRef(false);
  useEffect(() => {
    cancelled.current = false;
    const rng = seededRng(0x5eed);
    const timer = window.setTimeout(() => {
      const next: EquityPoint[] = [];
      for (const s of model.streets) {
        const d = s.decisions.find((x) => x.advice);
        const range = d ? villainRangeOf(d) : [];
        if (!model.heroCards || range.length === 0) {
          next.push({ street: s.street, equity: NaN, exact: false });
          continue;
        }
        if (cancelled.current) return;
        const res = equityVsRanges(model.heroCards, [range], s.board, { rng, iterations: 600, exactWhenUnder: 0 });
        next.push({ street: s.street, equity: res.equity[0] ?? 0, exact: res.exact });
      }
      if (!cancelled.current) setPoints(next);
    }, 0);
    return () => {
      cancelled.current = true;
      window.clearTimeout(timer);
    };
  }, [model]);
  return points;
}

export function EquityCurveChart({ points, active, onPick }: { points: readonly EquityPoint[]; active: number; onPick: (i: number) => void }): ReactNode {
  const n = points.length;
  const W = 300;
  const x = (i: number): number => 22 + (i * (W - 44)) / Math.max(1, n - 1);
  const y = (eq: number): number => 92 - (Number.isFinite(eq) ? eq : 0) * 74;
  const known = points.filter((p) => Number.isFinite(p.equity));
  return (
    <section className="rt-card" data-testid="review-equity">
      <h4>{tr("Equity curve", "胜率走势")}</h4>
      <svg viewBox={`0 0 ${W} 120`} role="img" aria-label={tr("Equity by street", "逐街胜率")}>
        {[0, 0.5, 1].map((g) => (
          <line key={g} x1="22" x2={W - 22} y1={92 - g * 74} y2={92 - g * 74} className={g === 0.5 ? "rt-grid mid" : "rt-grid"} />
        ))}
        {known.length > 1 ? (
          <polyline
            className="rt-line"
            points={points.map((p, i) => (Number.isFinite(p.equity) ? `${x(i)},${y(p.equity)}` : "")).filter(Boolean).join(" ")}
          />
        ) : null}
        {points.map((p, i) => (
          <g key={p.street} className="rt-pt" onClick={() => onPick(i)}>
            <rect x={x(i) - 22} y="0" width="44" height="120" fill="transparent" />
            {Number.isFinite(p.equity) ? (
              <>
                <circle cx={x(i)} cy={y(p.equity)} r={i === active ? 5 : 3.4} className={i === active ? "rt-dot on" : "rt-dot"} />
                <text x={x(i)} y={y(p.equity) - 9} textAnchor="middle" className="rt-val">{Math.round(p.equity * 100)}%</text>
              </>
            ) : (
              <text x={x(i)} y="60" textAnchor="middle" className="rt-lab">—</text>
            )}
            <text x={x(i)} y="112" textAnchor="middle" className={i === active ? "rt-lab on" : "rt-lab"}>{STREET_LABEL[p.street]}</text>
          </g>
        ))}
      </svg>
    </section>
  );
}

// ───────────────────────── 反事实滑条 ─────────────────────────

/**
 * 结论翻转的临界下注额：potOdds(pot, b) 随 b 单调递增，二分找 potOdds ≈ equity 的 b。
 * 始终用 @pp/strategy 的 potOdds，不另写公式；无解时返回 Infinity。
 */
export function criticalBetOf(pot: number, equity: number, maxBet: number): number {
  if (!(equity > 0) || equity >= 0.5) return Number.POSITIVE_INFINITY;
  let lo = 0;
  let hi = maxBet;
  if (potOdds(pot, hi) <= equity) return Number.POSITIVE_INFINITY;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (potOdds(pot, mid) < equity) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function useCounterfactualEquity(model: ReplayModel): { equity: number; known: boolean } {
  const [state, setState] = useState({ equity: 0, known: false });
  useEffect(() => {
    const cf = model.counterfactual;
    if (!cf || !model.heroCards) return;
    const d = model.record.decisions[cf.decisionIndex];
    if (!d) return;
    const res = equityVsRanges(model.heroCards, [cf.villainRange], d.obs.board, { rng: seededRng(0xc0ffee), iterations: 4000, exactWhenUnder: 0 });
    setState({ equity: res.equity[0] ?? 0, known: true });
  }, [model]);
  return state;
}

export function Counterfactual({ model, mode }: { model: ReplayModel; mode: ExplainMode }): ReactNode {
  const cf = model.counterfactual;
  const { equity, known } = useCounterfactualEquity(model);
  const bb = model.record.history.config.bigBlind;
  const [current, setCurrent] = useState(cf?.bet ?? 0);
  if (!cf) return null;
  const minBet = Math.max(1, Math.round(cf.pot * 0.02));
  const maxBet = Math.max(minBet + 1, Math.round(cf.pot * 2));
  const needed = potOdds(cf.pot, current);
  const ev = evCall(equity, cf.pot + current, current);
  const call = equity > needed;
  const critical = criticalBetOf(cf.pot, equity, maxBet);
  const showCrit = Number.isFinite(critical) && critical > 0;
  const at = (v: number): string => `${Math.max(0, Math.min(1, (v - minBet) / (maxBet - minBet))) * 100}%`;
  return (
    <section className="rt-card" data-testid="review-counterfactual">
      <h4>{tr("If villain bets differently", "如果对手下注不一样")}<span>{tr(`${STREET_LABEL[cf.street]} · Pot ${fmtBb(cf.pot, bb)}bb`, `${STREET_LABEL[cf.street]} · 底池 ${fmtBb(cf.pot, bb)}bb`)}</span></h4>
      <div className="rt-cf-track">
        <input
          type="range"
          data-testid="review-bet-slider"
          min={minBet}
          max={maxBet}
          step={Math.max(1, Math.round(cf.pot / 100))}
          value={current}
          aria-label={tr("Villain bet size", "对手下注额")}
          onChange={(e) => setCurrent(Number(e.target.value))}
        />
        <div className="rt-cf-scale" aria-hidden="true">
          {showCrit ? <i className="rt-cf-crit" style={{ left: at(critical) }} /> : null}
          <i className="rt-cf-real" style={{ left: at(cf.bet) }} />
        </div>
      </div>
      <div className="rt-cf-row">
        <div><small>{tr("Villain bet", "对手下注")}</small><b data-testid="review-slider-bet">{fmtBb(current, bb)}bb</b></div>
        <div><small>{tr("Required equity", "需要胜率")}</small><b data-testid="review-cf-needed">{known ? freqText(needed, mode) : "—"}</b></div>
        <div><small>{tr("Your equity", "你的胜率")}</small><b data-testid="review-cf-equity">{known ? freqText(equity, mode) : "…"}</b></div>
        <div><small>{tr("Call EV", "跟注 EV")}</small><b data-testid="review-cf-ev">{known ? `${ev >= 0 ? "+" : "−"}${fmtBb(Math.abs(ev), bb)}bb` : "—"}</b></div>
      </div>
      <div className={`rt-cf-verdict ${call ? "is-call" : "is-fold"}`} data-testid="review-cf-verdict">{call ? tr("Call", "跟注") : tr("Fold", "弃牌")}</div>
      <p className="rt-note" data-testid="review-cf-note">
        {tr("Flip point ", "翻转点 ")}<b data-testid="review-cf-critical">{showCrit ? `${fmtBb(critical, bb)}bb` : equity >= 0.5 ? tr("Always call", "多大都跟") : tr("None", "没有")}</b>
        {showCrit ? tr(": call below, fold above.", "：小于它跟，大于它弃。") : null}
      </p>
    </section>
  );
}
