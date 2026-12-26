// 13×13 范围热力图（PLAN 6.5.2 / 6.5.3 / 6.5.7）。
// 专业模式：每格按动作频率分色填充 + 字母标签（照顾色弱），当前手牌高亮，
// 点格子看该类别下每个具体组合的频率和 EV；不在范围里的格子留白。
// 简明模式：把范围归成 5–6 个强度档（顶对 / 中对及以下拆开），每档一根动作配比条。
import { useState, type ReactNode } from "react";
import { HAND_CLASSES, type HandClass } from "@pp/evaluator";
import type { StrategyActionView } from "@pp/coach";
import {
  actionClass,
  actionLetter,
  actionName,
  actionShort,
  evText,
  combosText,
  freqText,
  pct,
  signedChips,
} from "./format";
import { tierNoteFor, type TierBucket } from "./tiers";
import type { ClassCell, ClassMap } from "./ranges";
import { tr } from "../i18n";

const GUIDE_KEY = "pp.viz.guide.heatmap.v1";

function guideSeen(): boolean {
  try {
    return globalThis.localStorage?.getItem(GUIDE_KEY) === "1";
  } catch {
    return false;
  }
}

function markGuideSeen(): void {
  try {
    globalThis.localStorage?.setItem(GUIDE_KEY, "1");
  } catch {
    // 隐私模式下只影响本次会话
  }
}

/** 频率最高的动作（只有 >1% 的才算，免得全 0 的格子乱标字母）。 */
function dominantActionOf(
  freqs: readonly number[],
  actions: readonly StrategyActionView[],
): StrategyActionView | null {
  let best = -1;
  let bestFreq = 0.01;
  for (let i = 0; i < freqs.length; i++) {
    if ((freqs[i] ?? 0) > bestFreq) {
      best = i;
      bestFreq = freqs[i] ?? 0;
    }
  }
  return best >= 0 ? (actions[best] ?? null) : null;
}

export interface HeatmapProps {
  /** 有逐组合策略时用这个（专业模式按频率着色）。 */
  classes: ClassMap | null;
  /** 没有 rangeStrategy 时的说明（热力图位置显示降级提示）。 */
  missingNote?: string;
  mode: "simple" | "pro";
  actions: StrategyActionView[];
  /** 当前手牌（HAND_CLASSES 口径），高亮。 */
  heroClass: HandClass | null;
  /** 首次打开的引导（复盘页里已经看过就关掉）。 */
  guide?: boolean;
  title?: string;
  /** 简明模式的档位条数据（没有逐组合策略时仍可按范围算）。 */
  simpleBuckets: TierBucket[];
  /** 点击档位条里的档（可选）。 */
  onTierClick?: (tier: string) => void;
  /** 简明模式底部的「切到专业看完整 13×13」（可选）。 */
  onShowPro?: () => void;
  testid?: string;
  /** 大盲（筹码）：金额和 EV 按 bb 显示。 */
  bigBlind?: number;
}

export function RangeHeatmap({
  classes,
  missingNote,
  mode,
  actions,
  heroClass,
  guide = true,
  title,
  simpleBuckets,
  onTierClick,
  onShowPro,
  testid = "viz-heatmap",
  bigBlind,
}: HeatmapProps): ReactNode {
  const [selected, setSelected] = useState<HandClass | null>(heroClass ?? null);
  const [hover, setHover] = useState<HandClass | null>(null);
  const [showGuide, setShowGuide] = useState(() => guide && !guideSeen());
  const active = hover ?? selected ?? heroClass;
  const cell = active && classes ? classes.cell(active) : null;
  const hasStrategy = classes !== null && missingNote === undefined;

  return (
    <section className="vz-panel vz-heatmap" data-testid={testid}>
      <div className="vz-panel-head">
        <b>{title ?? tr("13×13 range heatmap", "13×13 范围热力图")}</b>
        <span className="vz-tag">{mode === "pro" ? tr("Pro", "专业") : tr("Simple", "简明")}</span>
      </div>

      {showGuide ? (
        <div className="vz-guide" data-testid="viz-heatmap-guide">
          <span>
            <b>{tr("First time here:", "首次使用：")}</b>
            {tr(
              " Each cell is a starting hand class — pairs on the diagonal, suited (s) above, offsuit (o) below. Read color and letter together: F Fold, X Check, C Call, B Bet, R Raise, A All-in.",
              "每格是一类起手牌 —— 对角线是对子，右上是同花（s），左下是不同花（o）。颜色和字母一起看：F 弃牌、X 过牌、C 跟注、B 下注、R 加注、A 全下。",
            )}
          </span>
          <button
            type="button"
            className="vz-btn vz-btn-ghost"
            data-testid="viz-guide-close"
            onClick={() => {
              setShowGuide(false);
              markGuideSeen();
            }}
          >
            {tr("Got it", "知道了")}
          </button>
        </div>
      ) : null}

      {mode === "simple" ? (
        <div className="vz-tier-bars" data-testid="viz-tier-bars">
          {simpleBuckets.map((t) => (
            <button
              type="button"
              className="vz-tier"
              key={t.key}
              data-testid={`viz-tier-${t.key}`}
              onClick={() => onTierClick?.(t.key)}
              disabled={!onTierClick}
            >
              <span className="vz-tier-name">{t.label}</span>
              <span className="vz-tier-bar">
                {(t.mix ?? []).map((v, i) => {
                  const a = actions[i];
                  if (!a || v <= 0.002) return null;
                  return (
                    <i
                      key={i}
                      className={actionClass(a)}
                      style={{ width: `${v * 100}%` }}
                      title={`${actionName(a, bigBlind)} ${freqText(v, mode)}`}
                    />
                  );
                })}
              </span>
              <span className="vz-tier-n">{tr(`${combosText(t.combos)} combos`, `${combosText(t.combos)} 组`)}</span>
            </button>
          ))}
          <p className="vz-note">{tierNoteFor(simpleBuckets)}</p>
          {onShowPro ? (
            <button
              type="button"
              className="vz-btn"
              data-testid="viz-heatmap-to-pro"
              onClick={onShowPro}
            >
              {tr("Switch to Pro for full 13×13 →", "切到专业看完整 13×13 →")}
            </button>
          ) : null}
        </div>
      ) : hasStrategy ? (
        <div className="vz-grid-wrap">
          <div className="vz-grid13" data-testid="viz-grid-13" role="grid" aria-label={tr("13×13 starting hand range", "13×13 起手牌范围")}>
            {HAND_CLASSES.map((hc) => {
              const c = classes.cell(hc);
              const a = dominantActionOf(c.freqs, actions);
              const cellAria = c.inRange
                ? tr(
                    `${hc}, ${actions.map((x, i) => `${actionName(x, bigBlind)} ${pct(c.freqs[i] ?? 0)}`).join(", ")}`,
                    `${hc}，${actions.map((x, i) => `${actionName(x, bigBlind)} ${pct(c.freqs[i] ?? 0)}`).join("，")}`,
                  )
                : tr(`${hc}, out of range`, `${hc}，不在范围`);
              return (
                <button
                  type="button"
                  key={hc}
                  className={`vz-gcell${c.inRange ? " in" : " out"}${hc === heroClass ? " me" : ""}${hc === active ? " sel" : ""}`}
                  data-testid={`viz-cell-${hc}`}
                  data-in-range={c.inRange ? "true" : "false"}
                  data-hero={hc === heroClass ? "true" : undefined}
                  onMouseEnter={() => setHover(hc)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(hc)}
                  onBlur={() => setHover(null)}
                  onClick={() => setSelected(hc)}
                  aria-label={cellAria}
                >
                  {c.inRange ? (
                    <span className="vz-gfill">
                      {actions.map((x, i) => {
                        const v = c.freqs[i] ?? 0;
                        if (v <= 0.002) return null;
                        return (
                          <i
                            key={i}
                            className={actionClass(x)}
                            style={{ height: `${v * 100}%` }}
                          />
                        );
                      })}
                    </span>
                  ) : null}
                  <span className="vz-glabel">{hc}</span>
                  {c.inRange && a ? <span className="vz-gletter">{actionLetter(a.kind)}</span> : null}
                  {hc === heroClass ? <span className="vz-gme">{tr("You", "你")}</span> : null}
                </button>
              );
            })}
          </div>

          <CellDetail
            hc={active}
            cell={cell}
            actions={actions}
            mode={mode}
            hasStrategy={hasStrategy}
            {...(bigBlind ? { bigBlind } : {})}
          />
        </div>
      ) : (
        <div className="vz-missing" data-testid="viz-heatmap-missing">
          <b>{tr("No full range strategy for this spot (heuristic)", "这个局面没有完整范围策略（启发式）")}</b>
          <p>{missingNote ?? tr("Advisor did not provide per-combo strategies. Range comparison still uses both ranges.", "advisor 没有给出逐组合策略，范围对比仍按双方范围显示。")}</p>
          {classes ? (
            <div className="vz-grid13 vz-grid13-mono" data-testid="viz-grid-13" role="grid" aria-label={tr("13×13 starting hand range (weights only)", "13×13 起手牌范围（只有权重）")}>
              {HAND_CLASSES.map((hc) => {
                const c = classes.cell(hc);
                const share = c.freqs[0] ?? 0;
                return (
                  <span
                    key={hc}
                    className={`vz-gcell${c.inRange ? " in" : " out"}${hc === heroClass ? " me" : ""}`}
                    data-testid={`viz-cell-${hc}`}
                    data-in-range={c.inRange ? "true" : "false"}
                    style={{ opacity: 0.18 + 0.82 * Math.min(1, share) }}
                  >
                    <span className="vz-glabel">{hc}</span>
                  </span>
                );
              })}
            </div>
          ) : null}
        </div>
      )}

      <div className="vz-legend" data-testid="viz-heatmap-legend">
        {actions.map((a, i) => (
          <span key={i}>
            <i className={actionClass(a)} />
            {actionName(a, bigBlind)} <b>{actionLetter(a.kind)}</b>
          </span>
        ))}
        <span>
          <i className="vz-f-out" />{tr("Out of range", "不在范围")}
        </span>
      </div>
    </section>
  );
}

function CellDetail({
  hc,
  cell,
  actions,
  mode,
  hasStrategy,
  bigBlind,
}: {
  hc: HandClass | null;
  cell: ClassCell | null;
  actions: StrategyActionView[];
  mode: "simple" | "pro";
  hasStrategy: boolean;
  bigBlind?: number;
}): ReactNode {
  if (!hc) return null;
  return (
    <div className="vz-cell-detail" data-testid="viz-cell-detail" data-class={hc}>
      <div className="vz-cd-head">
        <b>{hc}</b>
        {cell?.inRange ? (
          <span>
            {tr(`${combosText(cell.combos)} combos`, `${combosText(cell.combos)} 组`)}
            {cell.evs ? <>・EV {signedChips(weightedEv(cell.evs, cell.freqs))}</> : null}
          </span>
        ) : (
          <span className="vz-muted">{tr("Out of range at this node", "不在该节点范围")}</span>
        )}
      </div>
      {cell?.inRange ? (
        <>
          <div className="vz-cd-actions">
            {actions.map((a, i) => (
              <div className="vz-cd-row" key={i}>
                <span className="vz-cd-name">{actionName(a, bigBlind)}</span>
                <span className="vz-cd-bar">
                  <i className={actionClass(a)} style={{ width: `${(cell.freqs[i] ?? 0) * 100}%` }} />
                </span>
                <span className="vz-cd-freq">{freqText(cell.freqs[i] ?? 0, mode)}</span>
                <span className="vz-cd-ev">{cell.evs ? evText(cell.evs[i] ?? 0, bigBlind) : "—"}</span>
              </div>
            ))}
          </div>
          {hasStrategy && cell.combosDetail.length > 0 ? (
            <div className="vz-combo-list" data-testid="viz-combo-list">
              <span className="vz-muted vz-small">{tr("Combos (different suits in the same class can play differently):", "具体组合（同类别不同花色可能不一样）：")}</span>
              <div className="vz-combos">
                {cell.combosDetail.map((c) => (
                  <span className="vz-combo" key={c.combo} data-testid={`viz-combo-${c.combo}`}>
                    <b>{c.combo}</b>{" "}
                    {actions
                      .map((a, i) => `${actionShort(a)} ${pct(c.freqs[i] ?? 0)}`)
                      .join(" · ")}
                    {c.evs ? ` · EV ${evText(weightedEv(c.evs, c.freqs), bigBlind)}` : ""}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <p className="vz-note">{tr("This hand is not in the current node's range (or is blocked by the board).", "这手牌不在当前节点的范围里（或者已经被牌面挡住）。")}</p>
      )}
    </div>
  );
}

function weightedEv(evs: readonly number[], freqs: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < evs.length; i++) s += (evs[i] ?? 0) * (freqs[i] ?? 0);
  return s;
}
