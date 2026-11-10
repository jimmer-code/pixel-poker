// 范围对比（PLAN 6.5.3）：简明的左右档位条形图 / 专业的权益分布曲线。
import type { ReactNode } from "react";
import { Num } from "./How";
import { prob, type Mode } from "../format";
import { specArithmetic, specEquityVsRange } from "../specs";
import type { AnyFixture, EquityDist, FixtureA, FixtureB, FixtureC, TierAgg } from "../types";
import { SCENARIOS, type ScenarioKey } from "../data";

const TIER_ORDER = ["nuts", "strong", "medium", "draw", "air"];

function tierMap(tiers: TierAgg[]): Map<string, TierAgg> {
  return new Map(tiers.map((t) => [t.key, t]));
}

export function RangeCompare({
  kind,
  fixture,
  mode,
}: {
  kind: ScenarioKey;
  fixture: AnyFixture;
  mode: Mode;
}): ReactNode {
  const fa = fixture as FixtureA;
  const fb = fixture as FixtureB;
  const fc = fixture as FixtureC;
  const a = kind === "A" ? fa.tiersHero : kind === "B" ? fb.compareA : fc.tiersHero;
  const b = kind === "A" ? fa.tiersOpp : kind === "B" ? fb.compareB : fc.tiersOpp;
  const labelA = kind === "A" ? "你的继续范围" : kind === "B" ? "BTN 开池范围" : "你的范围";
  const labelB = kind === "A" ? "对手下注范围" : kind === "B" ? "BB 防守范围" : "对手过牌范围";
  const dist = fixture.rangeEquity;

  const ma = tierMap(a);
  const mb = tierMap(b);
  const keys = TIER_ORDER.filter((k) => ma.has(k) || mb.has(k));
  const max = Math.max(1, ...keys.map((k) => Math.max(ma.get(k)?.combos ?? 0, mb.get(k)?.combos ?? 0)));
  const nutsShare = (tiers: TierAgg[]): number => {
    const total = tiers.reduce((s, t) => s + t.combos, 0);
    const nuts = tiers.filter((t) => t.key === "nuts" || t.key === "strong").reduce((s, t) => s + t.combos, 0);
    return total > 0 ? nuts / total : 0;
  };

  return (
    <section className="panel compare" data-testid="range-compare">
      <div className="panel-head">
        <div className="ph-left">
          <b>范围对比</b>
          <span className="tag">{mode === "pro" ? "权益分布" : "档位对照"}</span>
        </div>
        <span className="ph-note">{SCENARIOS.find((s) => s.key === kind)?.sub}</span>
      </div>
      <div className="panel-body">
        <div className="compare-summary">
          <div>
            <span className="muted small">范围平均权益</span>
            <b>
              <Num
                spec={specEquityVsRange(dist.mean, `${labelA} vs ${labelB} 的平均权益`, dist.method)}
                testid="compare-mean"
              >
                {prob(dist.mean, mode)}
              </Num>
            </b>
          </div>
          <div>
            <span className="muted small">坚果 / 强牌占比</span>
            <b>
              {prob(nutsShare(a), mode)} <span className="vs-sep">vs</span> {prob(nutsShare(b), mode)}
            </b>
          </div>
          <div>
            <span className="muted small">组合数</span>
            <b>
              {Math.round(a.reduce((s, t) => s + t.combos, 0))} <span className="vs-sep">vs</span>{" "}
              {Math.round(b.reduce((s, t) => s + t.combos, 0))}
            </b>
          </div>
        </div>

        {mode === "simple" ? (
          <div className="compare-simple" data-testid="compare-simple">
            <div className="vs-head">
              <span>{labelA}</span>
              <span />
              <span>{labelB}</span>
            </div>
            {keys.map((k) => {
              const ta = ma.get(k);
              const tb = mb.get(k);
              const label = ta?.label ?? tb?.label ?? k;
              return (
                <div className="vs-row" key={k} data-testid={`vs-${k}`}>
                  <div className="vs-side left">
                    <span className="vs-n">{ta ? Math.round(ta.combos) : 0}</span>
                    <div className="vs-bar">
                      {ta ? <i style={{ width: `${(ta.combos / max) * 100}%` }} /> : null}
                    </div>
                  </div>
                  <span className="vs-mid">{label.split("（")[0]}</span>
                  <div className="vs-side right">
                    <div className="vs-bar">
                      {tb ? <i style={{ width: `${(tb.combos / max) * 100}%` }} /> : null}
                    </div>
                    <span className="vs-n">{tb ? Math.round(tb.combos) : 0}</span>
                  </div>
                </div>
              );
            })}
            <div className="compare-note">
              左边 = {labelA}，右边 = {labelB}。同一条横条按同一比例尺，越长组合越多。
            </div>
          </div>
        ) : (
          <div className="compare-pro" data-testid="compare-pro">
            <EquityChart dist={dist} mode={mode} />
            <div className="dist-meta">
              <span>
                <Num spec={specArithmetic("抽样次数", "固定种子蒙特卡洛", `${dist.samples} 次`, `${dist.samples} 次`)} testid="dist-samples">
                  {dist.samples} 次抽样
                </Num>
              </span>
              <span className="muted small">曲线 = 「{labelA}」里每手牌对 {labelB} 的权益分布</span>
            </div>
            <div className="tier-table" data-testid="tier-table">
              <div className="tt-head">
                <span>档位</span>
                <span>{labelA}</span>
                <span>{labelB}</span>
              </div>
              {keys.map((k) => {
                const ta = ma.get(k);
                const tb = mb.get(k);
                return (
                  <div className="tt-row" key={k}>
                    <span>{ta?.label ?? tb?.label ?? k}</span>
                    <span>
                      {ta ? Math.round(ta.combos) : 0}
                      <small> {ta ? Object.entries(ta.mix).filter(([, v]) => (v ?? 0) > 0.02).map(([kk, v]) => `${kk} ${mode === "pro" ? ((v ?? 0) * 100).toFixed(1) : Math.round((v ?? 0) * 100)}%`).join(" · ") : ""}</small>
                    </span>
                    <span>
                      {tb ? Math.round(tb.combos) : 0}
                      <small> {tb ? Object.entries(tb.mix).filter(([, v]) => (v ?? 0) > 0.02).map(([kk, v]) => `${kk} ${mode === "pro" ? ((v ?? 0) * 100).toFixed(1) : Math.round((v ?? 0) * 100)}%`).join(" · ") : ""}</small>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function EquityChart({ dist, mode }: { dist: EquityDist; mode: Mode }): ReactNode {
  const max = Math.max(1, ...dist.bins);
  const w = 260;
  const h = 96;
  const meanX = 8 + dist.mean * 244;
  return (
    <div className="chart-wrap" data-testid="equity-chart">
      <svg viewBox="0 0 260 112" role="img" aria-label="权益分布曲线">
        <rect x="0" y="0" width="260" height="112" fill="transparent" />
        {[0, 0.25, 0.5, 0.75, 1].map((g) => (
          <line key={g} x1={8 + g * 244} x2={8 + g * 244} y1="12" y2="88" className="chart-grid" />
        ))}
        {dist.bins.map((n, i) => {
          const bh = (n / max) * 72;
          return (
            <rect
              key={i}
              x={8 + i * (244 / 20)}
              y={88 - bh}
              width={244 / 20 - 1.5}
              height={bh}
              className={`chart-bar ${i * 5 >= 50 ? "hi" : ""}`}
            />
          );
        })}
        <line x1={8} x2={8} y1="10" y2="88" className="chart-axis" />
        <line x1="8" x2="252" y1="88" y2="88" className="chart-axis" />
        <line x1={meanX} x2={meanX} y1="8" y2="88" className="chart-mean" />
        <text x={meanX + 3} y="14" className="chart-label">
          均值 {(dist.mean * 100).toFixed(1)}%
        </text>
        <text x="8" y="102" className="chart-label">0%</text>
        <text x="124" y="102" className="chart-label">50%</text>
        <text x="236" y="102" className="chart-label">100%</text>
        <text x="8" y="111" className="chart-label muted">每根柱子 = 5% 宽</text>
      </svg>
      <div className="chart-note">
        每手牌各抽 240 次发完公共牌；绿色 = 这手牌领先（&gt;50%），橙色 = 落后。当前均值 {mode === "pro" ? `${(dist.mean * 100).toFixed(1)}%` : prob(dist.mean, "simple")}。
      </div>
    </div>
  );
}
