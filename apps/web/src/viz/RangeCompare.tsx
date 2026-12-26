// 范围对比（PLAN 6.5.3 / 6.5.7）：
// - 简明：双方档位左右对照条形图（范围优势、坚果优势一眼能看出）；
// - 专业：权益分布（范围内每手牌对对手范围的权益，20 个 5% 桶）+ 各档组合数。
// 权益分布分片异步计算，显示进度，结果按局面缓存。
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { seededRng, type Card, type WeightedCombo } from "@pp/evaluator";
import {
  equityCacheKey,
  equityDistribution,
  type EquityDistribution,
} from "./ranges";
import type { TierBucket } from "./tiers";
import { actionClass, actionName, combosText, freqText, pct } from "./format";
import type { StrategyActionView } from "@pp/coach";
import { tr } from "../i18n";

const DIST_CACHE = new Map<string, EquityDistribution>();
const MAX_CACHE = 24;

export interface RangeCompareSide {
  label: string;
  range: readonly WeightedCombo[];
  buckets: TierBucket[];
}

export interface RangeCompareProps {
  mode: "simple" | "pro";
  /** 左边通常是 hero，右边是对手。 */
  left: RangeCompareSide;
  right: RangeCompareSide;
  board: readonly Card[];
  actions: StrategyActionView[];
  /** 没有逐组合策略时隐藏「范围优势」（那是按动作配比算的，权重-only 算不出来）。 */
  hideAggression?: boolean;
  testid?: string;
  /** 大盲（筹码）：动作金额按 bb 显示。 */
  bigBlind?: number;
}

function totalCombos(buckets: readonly TierBucket[]): number {
  return buckets.reduce((s, b) => s + b.combos, 0);
}

/** 坚果优势：最强两档（超强牌 + 强牌）占自己范围的比例。 */
function nutShare(buckets: readonly TierBucket[]): number {
  const total = totalCombos(buckets);
  if (total <= 0) return 0;
  const nuts = buckets
    .filter((b) => b.key === "nuts" || b.key === "strong" || b.key === "premium")
    .reduce((s, b) => s + b.combos, 0);
  return nuts / total;
}

/** 进攻频率：各档 mix 里 bet/raise/allin 的加权占比。 */
function aggression(buckets: readonly TierBucket[], actions: readonly StrategyActionView[]): number {
  const total = totalCombos(buckets);
  if (total <= 0) return 0;
  let s = 0;
  for (const b of buckets) {
    if (!b.mix) continue;
    for (let i = 0; i < b.mix.length; i++) {
      const a = actions[i];
      if (!a) continue;
      if (a.kind === "bet" || a.kind === "raise" || a.kind === "allin") s += (b.mix[i] ?? 0) * b.combos;
    }
  }
  return s / total;
}

export function RangeCompare({
  mode,
  left,
  right,
  board,
  actions,
  hideAggression = false,
  testid = "viz-compare",
  bigBlind,
}: RangeCompareProps): ReactNode {
  const keys = left.buckets
    .map((b) => b.key)
    .filter((k) => left.buckets.some((b) => b.key === k && b.combos > 0) || right.buckets.some((b) => b.key === k && b.combos > 0));
  const maxCombos = Math.max(
    1,
    ...keys.map((k) =>
      Math.max(
        left.buckets.find((b) => b.key === k)?.combos ?? 0,
        right.buckets.find((b) => b.key === k)?.combos ?? 0,
      ),
    ),
  );

  return (
    <section className="vz-panel vz-compare" data-testid={testid}>
      <div className="vz-panel-head">
        <b>{tr("Range comparison", "范围对比")}</b>
        <span className="vz-tag">{mode === "pro" ? tr("Equity distribution", "权益分布") : tr("Tier breakdown", "档位对照")}</span>
      </div>

      <div className="vz-compare-summary">
        {hideAggression ? null : (
          <div>
            <span className="vz-muted vz-small">{tr("Range advantage (aggression)", "范围优势（进攻频率）")}</span>
            <b>
              {pct(aggression(left.buckets, actions), 0)} <span className="vz-vs">vs</span>{" "}
              {pct(aggression(right.buckets, actions), 0)}
            </b>
          </div>
        )}
        <div>
          <span className="vz-muted vz-small">{tr("Nut advantage (Very strong + Strong)", "坚果优势（超强+强）")}</span>
          <b>
            {pct(nutShare(left.buckets), 0)} <span className="vz-vs">vs</span> {pct(nutShare(right.buckets), 0)}
          </b>
        </div>
        <div>
          <span className="vz-muted vz-small">{tr("Combos", "组合数")}</span>
          <b>
            {combosText(totalCombos(left.buckets))} <span className="vz-vs">vs</span>{" "}
            {combosText(totalCombos(right.buckets))}
          </b>
        </div>
      </div>

      {mode === "simple" ? (
        <div className="vz-compare-simple" data-testid="viz-compare-simple">
          <div className="vz-vs-head">
            <span>{left.label}</span>
            <span />
            <span>{right.label}</span>
          </div>
          {keys.map((k) => {
            const a = left.buckets.find((b) => b.key === k);
            const b = right.buckets.find((x) => x.key === k);
            const label = a?.label ?? b?.label ?? k;
            return (
              <div className="vz-vs-row" key={k} data-testid={`viz-vs-${k}`}>
                <div className="vz-vs-side left">
                  <span className="vz-vs-n">{combosText(a?.combos ?? 0)}</span>
                  <div className="vz-vs-bar">
                    {a && a.combos > 0 ? <i style={{ width: `${(a.combos / maxCombos) * 100}%` }} /> : null}
                  </div>
                </div>
                <span className="vz-vs-mid">{label}</span>
                <div className="vz-vs-side right">
                  <div className="vz-vs-bar">
                    {b && b.combos > 0 ? <i style={{ width: `${(b.combos / maxCombos) * 100}%` }} /> : null}
                  </div>
                  <span className="vz-vs-n">{combosText(b?.combos ?? 0)}</span>
                </div>
              </div>
            );
          })}
          <p className="vz-note">
            {tr(
              `Left = ${left.label}, Right = ${right.label}. Bars share the same scale; longer bars mean more combos.`,
              `左边 = ${left.label}，右边 = ${right.label}。同一条横条用同一比例尺，越长组合越多。`,
            )}
          </p>
        </div>
      ) : (
        <div className="vz-compare-pro" data-testid="viz-compare-pro">
          <EquityPanel
            left={left}
            right={right}
            board={board}
            mode={mode}
            actions={actions}
            {...(bigBlind ? { bigBlind } : {})}
          />
          <div className="vz-tier-table" data-testid="viz-tier-table">
            <div className="vz-tt-head">
              <span>{tr("Tier", "档位")}</span>
              <span>{left.label}<small>{tr(" combos · action mix", " 组合数 · 动作配比")}</small></span>
              <span>{right.label}<small>{tr(" combos · action mix", " 组合数 · 动作配比")}</small></span>
            </div>
            {keys.map((k) => {
              const a = left.buckets.find((b) => b.key === k);
              const b = right.buckets.find((x) => x.key === k);
              return (
                <div className="vz-tt-row" key={k}>
                  <span>{a?.label ?? b?.label ?? k}</span>
                  <span>
                    <b>{combosText(a?.combos ?? 0)}</b> {tr("combos", "组合")}
                    {a?.mix ? <small className="vz-tt-mix">{mixText(a.mix, actions, mode, bigBlind)}</small> : null}
                  </span>
                  <span>
                    <b>{combosText(b?.combos ?? 0)}</b> {tr("combos", "组合")}
                    {b?.mix ? <small className="vz-tt-mix">{mixText(b.mix, actions, mode, bigBlind)}</small> : null}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

function mixText(
  mix: readonly number[] | null | undefined,
  actions: readonly StrategyActionView[],
  mode: "simple" | "pro",
  bigBlind?: number,
): string {
  if (!mix) return "";
  const parts: string[] = [];
  for (let i = 0; i < mix.length; i++) {
    const v = mix[i] ?? 0;
    const a = actions[i];
    if (!a || v <= 0.02) continue;
    parts.push(`${actionName(a, bigBlind)} ${freqText(v, mode)}`);
  }
  return parts.join(" · ");
}

function EquityPanel({
  left,
  right,
  board,
  mode,
  actions,
  bigBlind,
}: {
  left: RangeCompareSide;
  right: RangeCompareSide;
  board: readonly Card[];
  mode: "simple" | "pro";
  actions: readonly StrategyActionView[];
  bigBlind?: number;
}): ReactNode {
  const key = useMemo(
    () => equityCacheKey(left.range, right.range, board),
    [left.range, right.range, board],
  );
  const [dist, setDist] = useState<EquityDistribution | null>(() => DIST_CACHE.get(key) ?? null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef(0);

  useEffect(() => {
    const cached = DIST_CACHE.get(key);
    if (cached) {
      setDist(cached);
      setProgress(null);
      return;
    }
    setDist(null);
    setError(null);
    const id = ++runId.current;
    const signal = { aborted: false };
    void equityDistribution(left.range, right.range, board, {
      rng: seededRng(0x9e3779b9),
      iterations: 320,
      chunk: 6,
      signal,
      onProgress: (p) => {
        if (id === runId.current) setProgress(p);
      },
    })
      .then((d) => {
        if (id !== runId.current) return;
        if (DIST_CACHE.size >= MAX_CACHE) {
          const first = DIST_CACHE.keys().next().value;
          if (first !== undefined) DIST_CACHE.delete(first);
        }
        DIST_CACHE.set(key, d);
        setDist(d);
        setProgress(null);
      })
      .catch((e: unknown) => {
        if (id !== runId.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setProgress(null);
      });
    return () => {
      signal.aborted = true;
    };
  }, [key, left.range, right.range, board]);

  if (error) {
    return (
      <div className="vz-equity vz-equity-error" data-testid="viz-equity">
        <p>{tr(`Failed to compute equity distribution: ${error}`, `权益分布计算失败：${error}`)}</p>
      </div>
    );
  }
  if (!dist) {
    const done = progress?.done ?? 0;
    const total = progress?.total ?? 0;
    const share = total > 0 ? Math.round((done / total) * 100) : 0;
    return (
      <div className="vz-equity" data-testid="viz-equity" data-loading="true">
        <div className="vz-progress" data-testid="viz-equity-progress">
          <span className="vz-progress-bar" style={{ width: `${share}%` }} />
        </div>
        <p className="vz-note">
          {tr(
            `Computing equity distribution (each hand vs villain range)… ${done}/${total || "…"} combos`,
            `正在分片计算权益分布（每手牌对对手范围）… ${done}/${total || "…"} 个组合`,
          )}
        </p>
      </div>
    );
  }

  const max = Math.max(1, ...dist.bins.map((b) => b.weight));
  return (
    <div className="vz-equity" data-testid="viz-equity" data-loading="false">
      <div className="vz-equity-head">
        <span>
          {tr("Average equity ", "平均权益 ")}<b>{mode === "pro" ? pct(dist.mean) : pct(dist.mean, 0)}</b>
        </span>
        <span className="vz-muted vz-small">
          {tr(`${combosText(dist.combos)} combos · ${dist.samples} samples`, `${combosText(dist.combos)} 组 · ${dist.samples} 次抽样`)}
        </span>
      </div>
      <svg viewBox="0 0 260 96" role="img" aria-label={tr("Equity distribution", "权益分布")} className="vz-chart">
        {dist.bins.map((b, i) => {
          const h = (b.weight / max) * 66;
          return (
            <rect
              key={i}
              x={6 + i * (248 / 20)}
              y={80 - h}
              width={248 / 20 - 1.5}
              height={Math.max(0.5, h)}
              className={`vz-chart-bar${b.from >= 0.5 ? " hi" : ""}`}
            />
          );
        })}
        <line x1="6" x2="254" y1="80" y2="80" className="vz-chart-axis" />
        <line x1="6" x2="6" y1="8" y2="80" className="vz-chart-axis" />
        <line
          x1={6 + dist.mean * 248}
          x2={6 + dist.mean * 248}
          y1="6"
          y2="80"
          className="vz-chart-mean"
        />
        <text x="6" y="92" className="vz-chart-label">0%</text>
        <text x="124" y="92" className="vz-chart-label">50%</text>
        <text x="242" y="92" className="vz-chart-label">100%</text>
      </svg>
      <p className="vz-note">{dist.method}</p>
      <div className="vz-mix-legend">
        {actions.map((a, i) => (
          <span key={i}>
            <i className={actionClass(a)} />
            {actionName(a, bigBlind)}
          </span>
        ))}
      </div>
    </div>
  );
}
