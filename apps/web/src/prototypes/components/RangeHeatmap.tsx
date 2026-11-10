// 13×13 范围热力图（PLAN 6.5.2 / 6.5.3）：
// 专业模式每格按动作频率分色填充，图案 + 字母照顾色弱；简明模式归成 5–6 档条形图。
import { useState, type ReactNode } from "react";
import { HAND_CLASSES } from "../data";
import { Num } from "./How";
import {
  actionClass,
  actionLetter,
  actionName,
  chipsSigned,
  freq,
  freqShort,
  freqTight,
  mixEntries,
  type Mode,
} from "../format";
import { specCombos as specCombosSafe } from "../specs";
import type { RangeSnapshot, SolverHand } from "../types";

export function RangeHeatmap({
  snapshot,
  mode,
  heroClass,
  hands,
  title,
  testid = "range-grid",
  showEv = true,
  guide: showGuide = true,
  onPro,
}: {
  snapshot: RangeSnapshot;
  mode: Mode;
  heroClass: string;
  hands?: SolverHand[];
  title?: string;
  testid?: string;
  showEv?: boolean;
  /** 复盘里已经看过引导，不再重复占空间 */
  guide?: boolean;
  onPro?: () => void;
}): ReactNode {
  const [selected, setSelected] = useState<string>(heroClass);
  const [hover, setHover] = useState<string | null>(null);
  const [guide, setGuide] = useState(() => {
    if (!showGuide) return false;
    try {
      return globalThis.localStorage?.getItem("pp-proto-guide-closed") !== "1";
    } catch {
      return true;
    }
  });
  const closeGuide = (): void => {
    setGuide(false);
    try {
      globalThis.localStorage?.setItem("pp-proto-guide-closed", "1");
    } catch {
      // 隐私模式下 localStorage 不可用：只影响本次状态。
    }
  };
  const active = hover ?? selected;
  const cell = snapshot.classes[active];
  const actionDefs = snapshot.actions;

  return (
    <section className="panel range" data-testid={testid}>
      <div className="panel-head">
        <div className="ph-left">
          <b>{title ?? "13×13 范围热力图"}</b>
          <span className="tag">{mode === "pro" ? "专业" : "简明"}</span>
        </div>
        <span className="ph-note">{snapshot.label}</span>
      </div>

      {guide ? (
        <div className="guide" data-testid="heatmap-guide">
          <span>
            <b>首次使用：</b>每格是一类起手牌 —— 对角线是对子，右上是同花（s），左下是不同花（o）。颜色和字母一起看；色弱用户不用只靠颜色。
          </span>
          <button className="btn btn-ghost btn-xs" data-testid="guide-close" onClick={closeGuide}>
            知道了
          </button>
        </div>
      ) : null}

      {mode === "simple" ? (
        <div className="panel-body">
          <div className="tiers" data-testid="tier-bars">
            {snapshot.tiers.map((t) => (
              <div className="tier" key={t.key} data-testid={`tier-${t.key}`}>
                <span className="tier-name">{t.label}</span>
                <div className="tier-bar">
                  {mixEntries(t.mix).map((m) => (
                    <div
                      key={m.kind}
                      className={`tseg f-${actionClass(m.kind)}`}
                      style={{ width: `${m.value * 100}%` }}
                      title={`${actionName(m.kind)} ${freq(m.value, mode)}`}
                    />
                  ))}
                </div>
                <span className="tier-n">
                  <Num
                    spec={specCombosSafe(`${t.label}档`, Math.round(t.combos), `该档 ${t.classes} 个起手牌类别，按组合数加权。`)}
                    testid={`tier-num-${t.key}`}
                  >
                    {Math.round(t.combos)} 组
                  </Num>
                </span>
              </div>
            ))}
          </div>
          <div className="tier-legend">
            {actionDefs.map((a) => (
              <span key={a.kind}>
                <i className={`lg f-${actionClass(a.kind)}`} />
                {actionName(a.kind)}
              </span>
            ))}
          </div>
          <p className="muted small">
            简明模式把 169 个类别按真实数据归成 {snapshot.tiers.length} 档。切到专业模式看完整 13×13，点格子看每个组合的频率和 EV。
          </p>
          {onPro ? (
            <button className="btn btn-ghost" data-testid="heatmap-to-pro" onClick={onPro}>
              切到专业模式看完整 13×13 →
            </button>
          ) : null}
        </div>
      ) : (
        <div className="panel-body">
          <div className="grid13" data-testid="grid-13" role="grid" aria-label="13×13 起手牌范围">
            {HAND_CLASSES.map((hc) => {
              const c = snapshot.classes[hc];
              const cellIdx = HAND_CLASSES.indexOf(hc);
              const row = Math.floor(cellIdx / 13);
              const col = cellIdx % 13;
              const kind = c ? dominant(c.freqs, actionDefs) : null;
              return (
                <button
                  key={hc}
                  className={`gcell ${c ? "in" : "out"} ${hc === heroClass ? "me" : ""}`}
                  data-testid={`grid-cell-${hc}`}
                  data-hero={hc === heroClass ? "true" : undefined}
                  onMouseEnter={() => setHover(hc)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(hc)}
                  onBlur={() => setHover(null)}
                  onClick={() => setSelected(hc)}
                  aria-label={`${hc}${c ? `，${actionDefs.map((a, i) => `${actionName(a.kind)} ${Math.round((c.freqs[i] ?? 0) * 100)}%`).join("，")}` : "，不在范围"}`}
                  aria-rowindex={row + 1}
                  aria-colindex={col + 1}
                >
                  {c ? (
                    <span className="gfill">
                      {actionDefs.map((a, i) => {
                        const v = c.freqs[i] ?? 0;
                        if (v <= 0.002) return null;
                        return (
                          <i
                            key={`${a.kind}-${a.amount ?? ""}`}
                            className={`gseg f-${actionClass(a.kind)}`}
                            style={{ height: `${v * 100}%` }}
                          />
                        );
                      })}
                    </span>
                  ) : null}
                  <span className="glabel">{hc}</span>
                  {kind ? <span className="gletter">{actionLetter(kind.kind)}</span> : null}
                  {hc === heroClass ? <span className="gme">你</span> : null}
                </button>
              );
            })}
          </div>
          <div className="grid-legend">
            {actionDefs.map((a) => (
              <span key={a.kind}>
                <i className={`lg f-${actionClass(a.kind)}`} />
                {actionName(a.kind)} {a.amount ? `(${a.amount})` : ""}
              </span>
            ))}
            <span><i className="lg out" />不在范围</span>
          </div>

          <div className="cell-detail" data-testid="grid-detail" data-class={active}>
            <div className="cd-head">
              <b>{active}</b>
              {cell ? (
                <span>
                  <Num spec={specCombosSafe(active, cell.combos, "被公共牌挡住的组合已从节点里剔除。")} testid="detail-combos">
                    {cell.combos} 组
                  </Num>
                  {showEv ? (
                    <>
                      ・EV{" "}
                      <Num
                        spec={{
                          title: `${active} 的 EV`,
                          formula: "同一类别所有剩余组合的 EV 平均",
                          substitution: `${cell.evs.map((e) => e.toFixed(1)).join(" / ") || "—"} → ${cell.ev.toFixed(1)}`,
                          result: `${chipsSigned(cell.ev)} 筹码`,
                          note: "EV 为负说明这手牌在给对手送钱；混合策略下每个动作的 EV 可能很接近。",
                          method: "WASM solve() 的 per-hand EV。",
                        }}
                        testid="detail-ev"
                      >
                        {chipsSigned(cell.ev)}
                      </Num>
                    </>
                  ) : null}
                </span>
              ) : (
                <span className="muted">不在该节点范围</span>
              )}
            </div>
            {cell ? (
              <>
                <div className="cell-actions">
                  {actionDefs.map((a, i) => (
                    <div className="ca-row" key={`${a.kind}-${a.amount ?? ""}`}>
                      <span className="ca-name">{actionName(a.kind)}{a.amount ? ` ${a.amount}` : ""}</span>
                      <span className="ca-bar">
                        <i className={`f-${actionClass(a.kind)}`} style={{ width: `${(cell.freqs[i] ?? 0) * 100}%` }} />
                      </span>
                      <span className="ca-f">{freqTight(cell.freqs[i] ?? 0, mode)}</span>
                      <span className="ca-ev">{showEv && cell.evs[i] !== undefined ? chipsSigned(cell.evs[i]!) : "—"}</span>
                    </div>
                  ))}
                </div>
                {hands ? <ComboList hands={hands.filter((h) => h.cls === active)} mode={mode} actions={actionDefs} /> : null}
              </>
            ) : (
              <p className="muted small">这手牌不在 BB/BTN 的当前范围里（或者已经被牌面挡住）。</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function ComboList({ hands, mode, actions }: { hands: SolverHand[]; mode: Mode; actions: { kind: string }[] }): ReactNode {
  if (hands.length === 0) return null;
  return (
    <div className="combolist" data-testid="combo-list">
      <span className="muted small">具体组合（同花色的策略可能不同）：</span>
      <div className="combo-rows">
        {hands.map((h) => (
          <span className="combo" key={h.hand}>
            <b>{h.hand}</b>
            {mode === "pro"
              ? ` ${h.freqs.map((f) => `${(f * 100).toFixed(1)}%`).join(" / ")} · EV ${h.ev.toFixed(1)}`
              : ` ${freqShort(Math.max(...h.freqs), mode)} ${actionName(dominant(h.freqs, actions).kind)}`}
          </span>
        ))}
      </div>
    </div>
  );
}

function dominant(freqs: number[], actions: { kind: string }[]): { kind: "fold" | "check" | "call" | "bet" | "raise" | "allin" } {
  let best = 0;
  for (let i = 1; i < freqs.length; i++) if ((freqs[i] ?? 0) > (freqs[best] ?? 0)) best = i;
  const k = actions[best]?.kind ?? "fold";
  if (k === "fold" || k === "check" || k === "call" || k === "bet" || k === "raise" || k === "allin") return { kind: k };
  return { kind: "fold" };
}
