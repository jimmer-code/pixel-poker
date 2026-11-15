// 复盘页（PLAN 6.1C / 6.5.4 / 6.5.7）：
// 逐街回放 + hero 每个决策点的 GTO 频率/EV/评级/每 100 手多输 + 每街可切换 hero/对手范围
// （复用专业视图的热力图和档位条）+ 权益曲线 + 反事实滑条（拖动对手下注额看结论翻转）。
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  equityVsRanges,
  handClassOf,
  seededRng,
  type Card,
  type WeightedCombo,
} from "@pp/evaluator";
import { evCall, potOdds } from "@pp/strategy";
import type { Observation, Street } from "@pp/engine";
import type { StrategyActionView } from "@pp/coach";
import { MiniCard } from "../ui/MiniCard";
import { InlayBar } from "../ui/InlayBar";
import { ProOverlay } from "../viz";
import { RangeHeatmap } from "../viz/RangeHeatmap";
import { RangeCompare, type RangeCompareSide } from "../viz/RangeCompare";
import { classCellsFromRange, classMapOf, type ClassMap } from "../viz/ranges";
import { tierBuckets, type TierBucket } from "../viz/tiers";
import { ensurePreflopEquityTable, preflopEquityTable } from "../viz/preflopEquity";
import {
  actionClass,
  actionName,
  cardText,
  chipsText,
  combosText,
  freqText,
  pct,
  signedChips,
} from "../viz/format";
import type { ExplainMode, NumberRef, TextSeg } from "@pp/explain";
import { ensureExplainData } from "../viz/explainData";
import {
  STREET_LABEL,
  buildReplay,
  villainRangeOf,
  type GradeZh,
  type ReplayDecision,
  type ReplayModel,
  type ReplayStreet,
} from "./replay";
import { listHandRecords, type HandRecord } from "./record";
import "./review.css";

export function ReviewScreen({
  onExit,
  initialIndex = null,
}: {
  onExit: () => void;
  /** 从「复盘这手」进来时直接打开的那一手（listHandRecords 的下标，0 = 最新）。 */
  initialIndex?: number | null;
}): ReactNode {
  // explainDecision() 是同步函数，讲解数据必须先注册好（T-30 返工 1）。
  const [ready] = useState(() => {
    ensureExplainData();
    return true;
  });
  void ready;
  const [records] = useState<HandRecord[]>(() => listHandRecords());
  const [selected, setSelected] = useState<number | null>(initialIndex);

  if (records.length === 0) {
    return (
      <div className="rv-screen" data-testid="review-screen" data-empty="true">
        <header className="rv-top">
          <button type="button" className="btn btn-ghost" data-testid="review-back" onClick={onExit}>
            ← 菜单
          </button>
          <div className="rv-title">复盘</div>
          <span />
        </header>
        <div className="rv-empty" data-testid="review-empty">
          <b>还没有可复盘的手牌</b>
          <p>打完一手自由桌后，这一手的每个决策点会自动记录进这里。</p>
          <ol className="rv-empty-trail" aria-label="复盘流程">
            <li><b>01</b><span>在牌桌完成一手</span></li>
            <li><b>02</b><span>行动后看教练点评</span></li>
            <li><b>03</b><span>回到这里逐街复盘</span></li>
          </ol>
          <button type="button" className="btn" onClick={onExit}>
            去牌桌
          </button>
        </div>
      </div>
    );
  }

  if (selected === null) {
    return (
      <div className="rv-screen" data-testid="review-screen" data-view="list">
        <header className="rv-top">
          <button type="button" className="btn btn-ghost" data-testid="review-back" onClick={onExit}>
            ← 菜单
          </button>
          <div className="rv-title">复盘</div>
          <span className="rv-count">{records.length} 手</span>
        </header>
        <div className="rv-list" data-testid="review-list">
          {records.map((r, i) => (
            <RecordRow key={`${r.history.id}-${r.savedAt}`} record={r} index={i} onOpen={setSelected} />
          ))}
        </div>
      </div>
    );
  }

  const record = records[selected];
  if (!record) {
    return null;
  }
  return <ReplayView record={record} onBack={() => setSelected(null)} onExit={onExit} />;
}

function RecordRow({
  record,
  index,
  onOpen,
}: {
  record: HandRecord;
  index: number;
  onOpen: (i: number) => void;
}): ReactNode {
  const model = useMemo(() => buildReplay(record), [record]);
  const when = new Date(record.savedAt);
  const stamp = `${when.getMonth() + 1}/${when.getDate()} ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
  return (
    <button
      type="button"
      className="rv-row"
      data-testid={`review-row-${index}`}
      onClick={() => onOpen(index)}
    >
      <span className="rv-row-when">{stamp}</span>
      <span className="rv-row-cards">
        {(model.heroCards ?? []).map((c) => (
          <MiniCard key={c} card={c} />
        ))}
      </span>
      <span className="rv-row-result">{model.resultText}</span>
      <span className={`rv-badge ${gradeClass(model.worstGrade)}`} data-testid={`review-row-worst-${index}`}>
        {model.worstGrade ?? "无建议"}
      </span>
      <span className="rv-row-go">查看 →</span>
    </button>
  );
}

function gradeClass(g: GradeZh): string {
  if (g === "最佳") return "g-best";
  if (g === "可接受") return "g-ok";
  if (g === "失误") return "g-warn";
  if (g === "大错") return "g-bad";
  return "g-none";
}

/** 混合策略里的动作一律按「最佳 + 混合，正常」显示（PLAN 6.5.7）。 */
function effectiveGrade(d: { grade: GradeZh; mixed: boolean; evLossChips: number | null }): GradeZh {
  if (d.grade === null) return null;
  if (d.mixed) return "最佳";
  return d.grade;
}

function cardsText(cards: readonly Card[]): string {
  return cards.map(cardText).join(" ");
}

function ReplayView({
  record,
  onBack,
  onExit,
}: {
  record: HandRecord;
  onBack: () => void;
  onExit: () => void;
}): ReactNode {
  const [mode, setMode] = useState<ExplainMode>("simple");
  const model = useMemo(() => buildReplay(record), [record]);
  // 默认打开翻牌（PLAN 6.1C：逐街回放的主角是翻后）；没有翻牌就回退到第一街。
  const flopIdx = model.streets.findIndex((s) => s.street === "flop");
  const defaultStreet = flopIdx >= 0 ? flopIdx : 0;
  const [streetIdx, setStreetIdx] = useState(defaultStreet);
  const street = model.streets[streetIdx] ?? model.streets[0]!;
  const [rangeSide, setRangeSide] = useState<"hero" | "villain">("hero");
  /** 点「专业视图」的决策点（打开 ProOverlay）。 */
  const [proDecision, setProDecision] = useState<ReplayDecision | null>(null);

  // 首次进入后台算翻前权益表（档位划分用），算好后再重渲染（约 65ms，不阻塞首屏）。
  const [equityReady, setEquityReady] = useState(() => preflopEquityTable() !== null);
  useEffect(() => {
    if (equityReady) return;
    void ensurePreflopEquityTable(seededRng(20261114)).then(() => setEquityReady(true));
  }, [equityReady]);

  const actions: StrategyActionView[] =
    street.decisions.find((d) => d.advice?.rangeStrategy)?.advice?.rangeStrategy?.actions ??
    street.decisions.find((d) => d.advice)?.advice?.spot.actions.map((a) => a.action) ??
    [];

  const heroRange = street.decisions.find((d) => d.advice)?.advice?.ranges[model.heroSeat] ?? [];
  const villainSeat = villainSeatOf(street);
  const villainRange =
    (villainSeat !== null
      ? street.decisions.find((d) => d.advice)?.advice?.ranges[villainSeat]
      : undefined) ?? [];

  const activeRange = rangeSide === "hero" ? heroRange : villainRange;
  const preflop = street.board.length < 3 ? preflopEquityTable() : null;
  const preflopOpt = preflop
    ? { preflopEquity: (hc: string) => preflop.get(hc) ?? 0 }
    : {};
  // hero 有逐组合策略时，档位条显示真实动作配比；对手只有范围，就显示权重占比。
  const strategyHands = street.decisions.find((d) => d.advice?.rangeStrategy)?.advice
    ?.rangeStrategy;
  const buckets = useMemo(() => {
    if (rangeSide === "hero" && strategyHands) {
      return tierBuckets(
        strategyHands.hands
          .filter((h) => h.combo.length === 4 && h.weight > 0)
          .map((h) => ({
            cards: [h.combo.slice(0, 2) as Card, h.combo.slice(2, 4) as Card] as const,
            weight: h.weight,
            freqs: h.freqs,
          })),
        { board: street.board, actionCount: strategyHands.actions.length, ...preflopOpt },
      );
    }
    // 只有组合权重、没有逐组合策略：freqs 传 null，界面上不显示假的动作配比。
    return tierBuckets(
      activeRange
        .filter((wc) => wc.weight > 0)
        .map((wc) => ({ cards: wc.cards, weight: wc.weight, freqs: null })),
      { board: street.board, actionCount: 0, ...preflopOpt },
    );
  }, [activeRange, street.board, rangeSide, strategyHands, preflopOpt]);

  // 范围对比固定用 hero 自己的档位（不受「你/对手」切换影响）。
  const heroBuckets = useMemo(() => {
    if (strategyHands) {
      return tierBuckets(
        strategyHands.hands
          .filter((h) => h.combo.length === 4 && h.weight > 0)
          .map((h) => ({
            cards: [h.combo.slice(0, 2) as Card, h.combo.slice(2, 4) as Card] as const,
            weight: h.weight,
            freqs: h.freqs,
          })),
        { board: street.board, actionCount: strategyHands.actions.length, ...preflopOpt },
      );
    }
    return tierBuckets(
      heroRange
        .filter((wc) => wc.weight > 0)
        .map((wc) => ({ cards: wc.cards, weight: wc.weight, freqs: null })),
      { board: street.board, actionCount: 0, ...preflopOpt },
    );
  }, [heroRange, street.board, strategyHands, preflopOpt]);
  const villainBuckets = useMemo(
    () =>
      tierBuckets(
        villainRange
          .filter((wc) => wc.weight > 0)
          .map((wc) => ({ cards: wc.cards, weight: wc.weight, freqs: null })),
        { board: street.board, actionCount: 0, ...preflopOpt },
      ),
    [villainRange, street.board, preflopOpt],
  );

  // 当前街的 rangeStrategy（有的话）用来给热力图上色。
  const classMap: ClassMap | null = useMemo(() => {
    const withStrategy = street.decisions.find((d) => d.advice?.rangeStrategy);
    if (withStrategy?.advice?.rangeStrategy) {
      return classMapOf(withStrategy.advice.rangeStrategy, street.board);
    }
    if (activeRange.length === 0) return null;
    return classCellsFromRange(activeRange, street.board);
  }, [street.decisions, street.board, activeRange]);

  const decisionForStrategy = street.decisions.find(
    (d) => d.advice?.rangeStrategy || d.advice,
  );
  const strategyActions = decisionForStrategy?.advice?.rangeStrategy?.actions ?? actions;

  const equityPoints = useEquityCurve(model);
  const [picked, setPicked] = useState<number | null>(
    street.decisions[0]?.index ?? null,
  );

  return (
    <div className={`rv-screen rv-layout-${mode}`} data-testid="review-screen" data-view="hand">
      <header className="rv-top">
        <button type="button" className="btn btn-ghost" data-testid="review-back" onClick={onBack}>
          ← 复盘列表
        </button>
        <div className="rv-title">
          复盘 · 第 {record.history.id} 手
          <span className="rv-sub" data-testid="review-result">
            {model.resultText}
          </span>
        </div>
        <div className="rv-top-right">
          <div className="vz-seg" role="group" aria-label="简明或专业">
            <button
              type="button"
              className={mode === "simple" ? "on" : ""}
              data-testid="review-mode-simple"
              aria-pressed={mode === "simple"}
              onClick={() => setMode("simple")}
            >
              简明
            </button>
            <button
              type="button"
              className={mode === "pro" ? "on" : ""}
              data-testid="review-mode-pro"
              aria-pressed={mode === "pro"}
              onClick={() => setMode("pro")}
            >
              专业
            </button>
          </div>
          <button type="button" className="btn btn-ghost" data-testid="review-exit" onClick={onExit}>
            ← 菜单
          </button>
        </div>
      </header>

      <div className="rv-body">
        <div className="rv-col rv-left">
          <div className="vz-seg rv-mobile-mode" role="group" aria-label="简明或专业">
            <button
              type="button"
              className={mode === "simple" ? "on" : ""}
              data-testid="review-mode-simple-mobile"
              aria-pressed={mode === "simple"}
              onClick={() => setMode("simple")}
            >
              简明
            </button>
            <button
              type="button"
              className={mode === "pro" ? "on" : ""}
              data-testid="review-mode-pro-mobile"
              aria-pressed={mode === "pro"}
              onClick={() => setMode("pro")}
            >
              专业
            </button>
          </div>
          <div className="rv-hero-cards" data-testid="review-hero-cards">
            <span className="rv-muted">你的手牌</span>
            {(model.heroCards ?? []).map((c) => (
              <MiniCard key={c} card={c} />
            ))}
            <span className="rv-pot" data-testid="review-pot">
              底池 {chipsText(street.potAfter)}
            </span>
          </div>

          <div className="rv-streets" data-testid="review-streets" role="tablist">
            {model.streets.map((s, i) => (
              <button
                type="button"
                key={s.street}
                role="tab"
                className={`rv-street${i === streetIdx ? " on" : ""}`}
                data-testid={`review-street-${s.street}`}
                aria-selected={i === streetIdx}
                onClick={() => {
                  setStreetIdx(i);
                  setPicked(s.decisions[0]?.index ?? null);
                  setRangeSide("hero");
                }}
              >
                <b>{s.label}</b>
                <small>{s.board.length > 0 ? cardsText(s.board) : "—"}</small>
              </button>
            ))}
          </div>

          <div className="rv-board" data-testid="review-board">
            {street.board.length > 0 ? (
              street.board.map((c) => <MiniCard key={c} card={c} />)
            ) : (
              <span className="rv-muted">翻前（无公共牌）</span>
            )}
          </div>

          <div className="rv-events" data-testid="review-events">
            {street.events.length === 0 ? (
              <span className="rv-muted">这一街没有动作</span>
            ) : (
              street.events.map((e, i) => (
                <div className={`rv-event ${e.actor}`} key={i}>
                  <span className="rv-who">{e.actor === "hero" ? "你" : "对手"}</span>
                  <span>{e.text}</span>
                  {e.decisionIndex !== null ? (
                    <button
                      type="button"
                      className="rv-event-jump"
                      onClick={() => setPicked(e.decisionIndex)}
                    >
                      看评级
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </div>

          <div className="rv-decisions" data-testid="review-decisions">
            {street.decisions.length === 0 ? (
              <p className="rv-muted">这一街你没有决策点。</p>
            ) : (
              street.decisions.map((d) => (
                <DecisionCard
                  key={d.index}
                  decision={d}
                  mode={mode}
                  expanded={picked === d.index}
                  onPick={() => setPicked(d.index)}
                  onPro={d.advice ? () => setProDecision(d) : undefined}
                />
              ))
            )}
          </div>
        </div>

        <div className="rv-col rv-mid">
          <div className="vz-seg rv-range-toggle" role="group" aria-label="切换范围">
            <button
              type="button"
              className={rangeSide === "hero" ? "on" : ""}
              data-testid="review-range-hero"
              aria-pressed={rangeSide === "hero"}
              onClick={() => setRangeSide("hero")}
            >
              你的范围
            </button>
            <button
              type="button"
              className={rangeSide === "villain" ? "on" : ""}
              data-testid="review-range-villain"
              aria-pressed={rangeSide === "villain"}
              disabled={villainRange.length === 0}
              onClick={() => setRangeSide("villain")}
            >
              对手范围
            </button>
          </div>
          <RangeHeatmap
            classes={classMap}
            {...(strategyHands
              ? {}
              : {
                  missingNote: decisionForStrategy?.advice
                    ? `${decisionForStrategy.advice.layer} 没有逐组合策略；这里按${rangeSide === "hero" ? "你的" : "对手的"}范围显示权重。`
                    : "这一步没有建议，也没有范围数据。",
                })}
            mode={mode === "pro" ? "pro" : "simple"}
            actions={strategyHands?.actions ?? actions}
            heroClass={model.heroCards ? handClassOf(model.heroCards[0], model.heroCards[1]) : null}
            guide={false}
            title={`${street.label} · ${rangeSide === "hero" ? "你的范围" : "对手范围"}`}
            simpleBuckets={buckets}
            testid="review-heatmap"
          />
        </div>

        <div className="rv-col rv-right">
          <EquityCurveChart points={equityPoints} active={streetIdx} onPick={setStreetIdx} />
          <Counterfactual model={model} mode={mode} />
          <ComparePanel
            street={street}
            mode={mode}
            heroBuckets={heroBuckets}
            villainBuckets={villainBuckets}
            heroRange={heroRange}
            villainRange={villainRange}
            actions={strategyActions}
            // 对手只有范围、没有逐组合策略：不能拿 hero 的动作配比去算「范围优势」。
            hasStrategy={false}
          />
        </div>
      </div>

      {proDecision?.advice ? (
        <ProOverlay
          advice={proDecision.advice}
          obs={proDecision.obs}
          mode={mode}
          layout={globalThis.innerWidth <= 760 ? "mobile" : "pc"}
          onClose={() => setProDecision(null)}
        />
      ) : null}
    </div>
  );
}

function villainSeatOf(street: ReplayStreet): number | null {
  for (const d of street.decisions) {
    if (!d.advice) continue;
    const heroSeat = d.obs.seat;
    for (const s of d.obs.seats) {
      if (s.seat === heroSeat || s.folded || !s.inHand) continue;
      if ((d.advice.ranges[s.seat] ?? []).length > 0) return s.seat;
    }
  }
  return null;
}

/** 决策卡里要显示成可点数字的 key（顺序即展示顺序）。 */
const KEY_NUMBERS = ["freqHero", "evLossPotPct", "evLossBb100"] as const;

function ReasonSegs({
  segs,
  numbers,
}: {
  segs: readonly TextSeg[];
  numbers: Record<string, NumberRef>;
}): ReactNode {
  const [open, setOpen] = useState<string | null>(null);
  const ref = open ? numbers[open] : null;
  const chips: { id: string; n: NumberRef }[] = [];
  for (const id of KEY_NUMBERS) {
    const n = numbers[id];
    if (n) chips.push({ id, n });
  }
  return (
    <>
      {segs.map((seg, i) => {
        if (seg.t === "text") return <span key={i}>{seg.text}</span>;
        if (seg.t === "term") {
          // 术语段：先显示白话（text 本身就是白话解释），点开留 TODO（手册跳转）。
          return (
            <span className="rv-term" key={i} title={seg.conceptId}>
              {seg.text}
            </span>
          );
        }
        const n = numbers[seg.id];
        if (!n) return null;
        return (
          <button
            type="button"
            className="rv-num"
            key={i}
            data-testid={`review-num-${seg.id}`}
            onClick={() => setOpen(open === seg.id ? null : seg.id)}
          >
            {n.display.pro}
          </button>
        );
      })}
      {chips.length > 0 ? (
        <span className="rv-num-row">
          <span className="rv-muted">点开看数字：</span>
          {chips.map(({ id, n }) => (
            <button
              type="button"
              className="rv-num"
              key={`chip-${id}`}
              data-testid={`review-num-${id}`}
              onClick={() => setOpen(open === id ? null : id)}
            >
              {n.display.pro}
            </button>
          ))}
        </span>
      ) : null}
      {ref ? (
        <span className="rv-num-pop" data-testid="review-num-pop" role="note">
          <b>{ref.display.pro}</b>
          {ref.formula ? <span>公式：{ref.formula}</span> : null}
          {ref.substituted ? <span>代入：{ref.substituted}</span> : null}
          <span className="rv-muted">来源：{ref.source}</span>
          <button type="button" className="rv-num-close" onClick={() => setOpen(null)}>
            关闭
          </button>
        </span>
      ) : null}
    </>
  );
}

function DecisionCard({
  decision,
  mode,
  expanded,
  onPick,
  onPro,
}: {
  decision: ReplayDecision;
  mode: ExplainMode;
  expanded: boolean;
  onPick: () => void;
  onPro?: (() => void) | undefined;
}): ReactNode {
  const advice = decision.advice;
  return (
    <div
      className={`rv-decision${expanded ? " on" : ""}`}
      data-testid={`review-decision-${decision.index}`}
      data-grade={decision.grade ?? "none"}
    >
      <button type="button" className="rv-dec-head" onClick={onPick}>
        <b>{STREET_LABEL[decision.obs.street]}</b>
        <span>你的动作：{decision.actionText}</span>
        {effectiveGrade(decision) ? (
          <span
            className={`rv-badge ${gradeClass(effectiveGrade(decision))}`}
            data-testid={`review-grade-${decision.index}`}
          >
            {effectiveGrade(decision)}
          </span>
        ) : (
          <span className="rv-badge g-none" data-testid={`review-grade-${decision.index}`}>
            {decision.noAdvice ? "没有建议" : "无法评级"}
          </span>
        )}
      </button>

      {!advice ? (
        <p className="rv-dec-note" data-testid={`review-no-advice-${decision.index}`}>
          这一步没有建议（advisor 当时不可用）。
        </p>
      ) : (
        <>
          <div className="rv-gto" data-testid={`review-gto-${decision.index}`}>
            {advice.spot.actions.map((a, i) => (
              <div className="rv-gto-row" key={i}>
                <span className="rv-gto-name">{actionName(a.action)}</span>
                <span className="rv-gto-bar">
                  <i className={actionClass(a.action)} style={{ width: `${a.freq * 100}%` }} />
                </span>
                <span className="rv-gto-freq">{freqText(a.freq, mode)}</span>
                <span className="rv-gto-ev">{a.ev === null ? "—" : signedChips(a.ev)}</span>
              </div>
            ))}
          </div>
          <InlayBar
            className="rv-decision-inlay"
            segments={advice.spot.actions.map((a) => ({
              label: actionName(a.action),
              value: a.freq,
              color: actionClass(a.action).includes("raise") || actionClass(a.action).includes("bet") ? "var(--a-raise)" : actionClass(a.action).includes("fold") ? "var(--a-fold)" : "var(--a-call)",
            }))}
            selectedIndex={advice.spot.actions.findIndex((a) => a.action.kind === decision.action.type || (decision.action.type === "check" && a.action.kind === "call"))}
            trusted={!advice.approx}
            ariaLabel={`第 ${decision.index + 1} 个决策点 GTO 动作频率`}
          />
          {decision.reasonSegs.length > 0 ? (
            <p className="rv-dec-reason" data-testid={`review-reason-${decision.index}`}>
              <ReasonSegs segs={decision.reasonSegs} numbers={decision.numbers} />
            </p>
          ) : null}
          <div className="rv-dec-extra">
            {decision.mixed ? (
              <span className="rv-mixed" data-testid={`review-mixed-${decision.index}`}>
                混合，正常
              </span>
            ) : null}
            {decision.evLossChips === null ? (
              <span className="rv-muted">
                {advice.layer === "L1"
                  ? "翻前表没有 EV，只按频率评级"
                  : "这个局面没有 EV 数据（启发式/求解未完成），只按频率评级"}
              </span>
            ) : decision.evLossChips <= 0.01 ? (
              <span className="rv-muted">EV 损失 ≈ 0</span>
            ) : (
              <span>
                EV 损失 <b>{signedChips(-decision.evLossChips)}</b>
                {decision.evLossBb100 !== null ? (
                  <span data-testid={`review-loss-${decision.index}`}>
                    {" "}
                    · 每 100 手 {mode === "pro" ? decision.evLossBb100.toFixed(0) : Math.round(decision.evLossBb100)} bb
                  </span>
                ) : null}
              </span>
            )}
          </div>
          <div className="rv-layer">
            {onPro ? (
              <button
                type="button"
                className="vz-btn rv-pro-btn"
                data-testid={`review-pro-${decision.index}`}
                onClick={onPro}
              >
                专业视图 →
              </button>
            ) : null}
            <span className="vz-tag">{advice.layer}</span>
            {advice.approx ? <span className="vz-tag">近似</span> : null}
            {advice.approximations.slice(0, 2).map((a) => (
              <span className="rv-muted rv-small" key={a}>
                {a}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ───────────────────────── 权益曲线 ─────────────────────────

/** hero 手牌对对手范围逐街胜率（只算有范围数据的街；翻前用翻前权益表）。 */
function useEquityCurve(model: ReplayModel): { street: Street; equity: number; exact: boolean }[] {
  const [points, setPoints] = useState<{ street: Street; equity: number; exact: boolean }[]>(() =>
    model.streets.map((s) => ({ street: s.street, equity: NaN, exact: false })),
  );
  const cancelled = useRef(false);
  useEffect(() => {
    cancelled.current = false;
    const rng = seededRng(0x5eed);
    const run = async (): Promise<void> => {
      const next: { street: Street; equity: number; exact: boolean }[] = [];
      for (const s of model.streets) {
        const d = s.decisions.find((x) => x.advice);
        const range = d ? villainRangeOf(d) : [];
        if (!model.heroCards || range.length === 0) {
          next.push({ street: s.street, equity: NaN, exact: false });
          continue;
        }
        if (cancelled.current) return;
        const res = equityVsRanges(model.heroCards, [range], s.board, {
          rng,
          iterations: 600,
          exactWhenUnder: 0,
        });
        next.push({ street: s.street, equity: res.equity[0] ?? 0, exact: res.exact });
      }
      if (!cancelled.current) setPoints(next);
    };
    void run();
    return () => {
      cancelled.current = true;
    };
  }, [model]);
  return points;
}

function EquityCurveChart({
  points,
  active,
  onPick,
}: {
  points: readonly { street: Street; equity: number; exact: boolean }[];
  active: number;
  onPick: (i: number) => void;
}): ReactNode {
  const n = points.length;
  return (
    <div className="rv-card" data-testid="review-equity">
      <div className="rv-card-head">
        <b>权益曲线</b>
        <span className="rv-muted rv-small">你的手牌对对手范围</span>
      </div>
      <svg viewBox="0 0 260 112" role="img" aria-label="权益曲线">
        {[0, 0.5, 1].map((g) => (
          <line key={g} x1="14" x2="246" y1={88 - g * 74} y2={88 - g * 74} className="rv-chart-grid" />
        ))}
        <polyline
          points={points
            .map((p, i) => {
              const x = 14 + (i * 232) / Math.max(1, n - 1);
              const y = 88 - (Number.isFinite(p.equity) ? p.equity : 0) * 74;
              return `${x},${y}`;
            })
            .join(" ")}
          className="rv-eq-line"
        />
        {points.map((p, i) => {
          const x = 14 + (i * 232) / Math.max(1, n - 1);
          const y = 88 - (Number.isFinite(p.equity) ? p.equity : 0) * 74;
          return (
            <g key={p.street} onClick={() => onPick(i)} className="rv-eq-pt">
              <circle cx={x} cy={y} r={i === active ? 4 : 2.6} className={i === active ? "rv-eq-dot on" : "rv-eq-dot"} />
              <text x={x} y={y - 7} textAnchor="middle" className="rv-chart-label">
                {Number.isFinite(p.equity) ? `${(p.equity * 100).toFixed(0)}%` : "—"}
              </text>
              <text x={x} y="103" textAnchor="middle" className="rv-chart-label">
                {STREET_LABEL[p.street]}
              </text>
            </g>
          );
        })}
        <text x="14" y="12" className="rv-chart-label rv-muted">100%</text>
        <text x="14" y="86" className="rv-chart-label rv-muted">0%</text>
      </svg>
      <p className="rv-note">权益 = 摊牌时赢的概率（含平分），由 @pp/evaluator 对对手范围抽样。</p>
    </div>
  );
}

// ───────────────────────── 反事实滑条 ─────────────────────────

function Counterfactual({ model, mode }: { model: ReplayModel; mode: ExplainMode }): ReactNode {
  const cf = model.counterfactual;
  const equity = useCounterfactualEquity(model);
  if (!cf) {
    return (
      <div className="rv-card" data-testid="review-counterfactual-empty">
        <div className="rv-card-head">
          <b>反事实滑条</b>
        </div>
        <p className="rv-note">这手牌没有「面对下注」的翻后决策点，没有可拖动的反事实。</p>
      </div>
    );
  }
  const minBet = Math.max(1, Math.round(cf.pot * 0.02));
  const maxBet = Math.max(minBet + 1, Math.round(cf.pot * 2));
  return (
    <CounterfactualSlider
      pot={cf.pot}
      bet={cf.bet}
      equity={equity.equity}
      equityKnown={equity.known}
      minBet={minBet}
      maxBet={maxBet}
      mode={mode}
      street={cf.street}
    />
  );
}

function useCounterfactualEquity(model: ReplayModel): { equity: number; known: boolean } {
  const [state, setState] = useState({ equity: 0, known: false });
  useEffect(() => {
    const cf = model.counterfactual;
    if (!cf || !model.heroCards) return;
    const d = model.record.decisions[cf.decisionIndex];
    if (!d) return;
    const res = equityVsRanges(model.heroCards, [cf.villainRange], d.obs.board, {
      rng: seededRng(0xc0ffee),
      iterations: 4000,
      exactWhenUnder: 0,
    });
    setState({ equity: res.equity[0] ?? 0, known: true });
  }, [model]);
  return state;
}

/**
 * 结论翻转的临界下注额：potOdds(pot, b) 随 b 单调递增，二分找到
 * potOdds(pot, b) ≈ equity 的 b（下注小于它就值得跟，大于它就弃）。
 * 始终用 @pp/strategy 的 potOdds，不另写公式；无解时返回 Infinity。
 */
function criticalBetOf(pot: number, equity: number, maxBet: number): number {
  if (!(equity > 0) || equity >= 0.5) return Number.POSITIVE_INFINITY;
  let lo = 0;
  let hi = maxBet;
  // 上界都不翻：说明这个胜率下注多大都跟。
  if (potOdds(pot, hi) <= equity) return Number.POSITIVE_INFINITY;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (potOdds(pot, mid) < equity) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function CounterfactualSlider({
  pot,
  bet,
  equity,
  equityKnown,
  minBet,
  maxBet,
  mode,
  street,
}: {
  pot: number;
  bet: number;
  equity: number;
  equityKnown: boolean;
  minBet: number;
  maxBet: number;
  mode: ExplainMode;
  street: Street;
}): ReactNode {
  const [current, setCurrent] = useState(bet);
  const needed = potOdds(pot, current);
  const ev = evCall(equity, pot + current, current);
  const call = equity > needed;
  // 结论翻转的临界下注额：对 potOdds(p, b) 做二分（不自己写公式，直接用 @pp/strategy）。
  const critical = criticalBetOf(pot, equity, maxBet);
  const showCrit = Number.isFinite(critical) && critical > 0;
  const pctPos = (v: number): number =>
    Math.max(0, Math.min(1, (v - minBet) / (maxBet - minBet)));

  return (
    <div className="rv-card" data-testid="review-counterfactual">
      <div className="rv-card-head">
        <b>反事实滑条</b>
        <span className="rv-muted rv-small">{STREET_LABEL[street]}面对下注</span>
      </div>
      <div className="rv-slider">
        <input
          type="range"
          data-testid="review-bet-slider"
          min={minBet}
          max={maxBet}
          step={Math.max(1, Math.round(pot / 100))}
          value={current}
          aria-label="对手下注额"
          onChange={(e) => setCurrent(Number(e.target.value))}
        />
        <div className="rv-slider-labels">
          <span>{minBet}</span>
          <b data-testid="review-slider-bet">{current}</b>
          <span>{maxBet}</span>
        </div>
      </div>
      <div className="rv-cf-grid">
        <div>
          <span className="rv-muted rv-small">需要的胜率</span>
          <b data-testid="review-cf-needed">{equityKnown ? freqText(needed, mode) : "—"}</b>
        </div>
        <div>
          <span className="rv-muted rv-small">你的胜率</span>
          <b data-testid="review-cf-equity">{equityKnown ? freqText(equity, mode) : "计算中…"}</b>
        </div>
        <div>
          <span className="rv-muted rv-small">跟注 EV（单街）</span>
          <b data-testid="review-cf-ev">{equityKnown ? signedChips(ev) : "—"}</b>
        </div>
      </div>
      <div
        className={`rv-verdict ${call ? "call" : "fold"}`}
        data-testid="review-cf-verdict"
      >
        {call ? "跟注" : "弃牌"}{" "}
        <small>{call ? "胜算 ≥ 需要的胜率" : "胜算 < 需要的胜率"}</small>
      </div>
      <div className="rv-cf-scale" aria-hidden="true">
        <span className="rv-cf-line" />
        {showCrit ? (
          <span className="rv-cf-crit" style={{ left: `${pctPos(critical) * 100}%` }}>
            <i />
          </span>
        ) : null}
        <span className="rv-cf-now" style={{ left: `${pctPos(current) * 100}%` }} />
      </div>
      <p className="rv-note" data-testid="review-cf-note">
        临界点{" "}
        <b data-testid="review-cf-critical">
          {showCrit ? critical.toFixed(0) : equity >= 0.5 ? "无论多大都跟" : "永远不够"}
        </b>
        ：{showCrit ? "下注小于它就跟，大于它就弃" : "按当前胜率没有翻转点"}（底池赔率 b/(p+2b)，单街口径）。
      </p>
    </div>
  );
}

// ───────────────────────── 范围对比（复用专业视图） ─────────────────────────

function ComparePanel({
  street,
  mode,
  heroBuckets,
  villainBuckets,
  heroRange,
  villainRange,
  actions,
  hasStrategy,
}: {
  street: ReplayStreet;
  mode: ExplainMode;
  heroBuckets: TierBucket[];
  villainBuckets: TierBucket[];
  heroRange: readonly WeightedCombo[];
  villainRange: readonly WeightedCombo[];
  actions: StrategyActionView[];
  /** hero 是否有逐组合策略（没有时「范围优势」这一行不显示）。 */
  hasStrategy: boolean;
}): ReactNode {
  if (heroRange.length === 0) return null;
  const left: RangeCompareSide = { label: "你的范围", range: heroRange, buckets: heroBuckets };
  const right: RangeCompareSide = { label: "对手范围", range: villainRange, buckets: villainBuckets };
  return (
    <div data-testid="review-compare">
      <RangeCompare
        mode={mode === "pro" ? "pro" : "simple"}
        left={left}
        right={right}
        board={street.board}
        actions={actions}
        {...(hasStrategy ? {} : { hideAggression: true })}
        testid="review-compare-inner"
      />
    </div>
  );
}
