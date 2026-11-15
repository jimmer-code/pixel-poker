import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Advice, Advisor } from "@pp/advisor";
import type { Action, Observation } from "@pp/engine";
import { actionLabel, type ActionStat, type Grade, type PlayerAction } from "@pp/coach";
import type { DecisionReview, Explanation, TextSeg } from "@pp/explain";
import { ProOverlay } from "../viz";
import { ensureExplainData } from "../viz/explainData";
import { explainForHud, reviewForHud } from "../hud/explain";
import { browserGtoAdvisor } from "../game/gto";
import { MiniCard } from "../ui/MiniCard";
import { InlayBar } from "../ui/InlayBar";
import type { TrainingSpot } from "./types";
import "./spot-trainer.css";

export interface SpotSummary {
  answered: number;
  total: number;
  skipped: number;
  best: number;
  acceptable: number;
  mistakes: number;
  blunders: number;
  totalEvLossBb: number;
  totalEvLossPotPct: number;
  worst: {
    spot: TrainingSpot;
    grade: Grade;
    evLossBb: number | null;
    evLossPotPct: number | null;
  }[];
}

export interface SpotTrainerProps {
  spots: TrainingSpot[];
  advisor?: Advisor;
  onDecision?: (spot: TrainingSpot, advice: Advice, action: Action) => void | Promise<void>;
  onFinish: (summary: SpotSummary) => void;
  title?: string;
}

interface Choice {
  stat: ActionStat;
  action: Action;
  key: string;
}

const GRADE_TEXT: Record<Grade, string> = {
  best: "最佳",
  ok: "可接受",
  mistake: "失误",
  blunder: "大错",
};

const GRADE_CLASS: Record<Grade, string> = {
  best: "is-best",
  ok: "is-ok",
  mistake: "is-mistake",
  blunder: "is-blunder",
};

function actionKey(kind: string, to?: number): string {
  return `${kind}:${to ?? ""}`;
}

function actionText(stat: ActionStat, obs: Observation): string {
  const a = stat.action;
  if ((a.kind === "bet" || a.kind === "raise" || a.kind === "allin") && a.to !== undefined) {
    const base = a.potPct !== undefined ? actionLabel(a) : a.kind === "allin" ? "全下" : a.kind === "raise" ? "加注" : "下注";
    return `${base} · ${formatBb(a.to, obs.bigBlind)}`;
  }
  return actionLabel(a);
}

function engineAction(stat: ActionStat, obs: Observation): Action {
  const legal = obs.legal;
  if (!legal) throw new Error("训练题当前没有合法动作");
  if (stat.action.kind === "fold") return { type: "fold" };
  if (stat.action.kind === "check") return { type: "check" };
  if (stat.action.kind === "call") return { type: "call" };
  const range = legal.betRange;
  const kind = stat.action.kind === "bet" ? "bet" : stat.action.kind === "raise" ? "raise" : range?.kind ?? "raise";
  const max = range?.max ?? stat.action.to ?? 0;
  const min = range?.min ?? stat.action.to ?? max;
  const requested = stat.action.kind === "allin"
    ? max
    : stat.action.to ?? Math.round((stat.action.potPct ?? 0.5) * Math.max(legal.callAmount, obs.pot));
  return { type: kind, to: Math.max(min, Math.min(max, requested)) };
}

function normalizedAdvice(advice: Advice, obs: Observation): Advice {
  const max = obs.legal?.betRange?.max;
  if (max === undefined) return advice;
  return {
    ...advice,
    spot: {
      ...advice.spot,
      actions: advice.spot.actions.map((item) => item.action.kind === "allin" && item.action.to === undefined
        ? { ...item, action: { ...item.action, to: max, potPct: obs.pot > 0 ? max / obs.pot : undefined } }
        : item),
    },
  };
}

function choiceList(advice: Advice, obs: Observation): Choice[] {
  const out: Choice[] = [];
  const seen = new Set<string>();
  const add = (stat: ActionStat): void => {
    const action = engineAction(stat, obs);
    const key = actionKey(stat.action.kind, stat.action.to);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ stat, action, key });
  };
  const legal = obs.legal;
  if (!legal) return out;
  advice.spot.actions.filter((item) => !(legal.canCheck && item.action.kind === "fold")).forEach(add);
  if (legal.canFold && !legal.canCheck) add({ action: { kind: "fold" }, freq: 0, ev: null });
  if (legal.canCheck) add({ action: { kind: "check" }, freq: 0, ev: null });
  else if (legal.callAmount > 0) add({ action: { kind: "call" }, freq: 0, ev: null });
  if (legal.betRange) {
    const { kind, min, max } = legal.betRange;
    const known = advice.spot.actions.some((item) => item.action.kind === kind || item.action.kind === "allin");
    if (!known) add({ action: { kind, to: min }, freq: 0, ev: null });
    if (max > min && !advice.spot.actions.some((item) => item.action.to === max)) add({ action: { kind: "allin", to: max }, freq: 0, ev: null });
  }
  const rank = (choice: Choice): number => {
    if (choice.stat.action.kind === "fold") return 0;
    if (choice.stat.action.kind === "check" || choice.stat.action.kind === "call") return 1;
    if (choice.stat.action.kind === "allin") return 3;
    return 2;
  };
  return out.sort((a, b) => rank(a) - rank(b) || (a.stat.action.to ?? 0) - (b.stat.action.to ?? 0));
}

function textOf(segments: readonly TextSeg[] | undefined, explanation?: Explanation, reviewNumbers?: Record<string, { display: { simple: string } }>): string {
  if (!segments) return "";
  return segments.map((segment) => {
    if (segment.t === "text" || segment.t === "term") return segment.text;
    return reviewNumbers?.[segment.id]?.display.simple ?? explanation?.numbers[segment.id]?.display.simple ?? segment.id;
  }).join("");
}

function boardCards(obs: Observation): ReactNode {
  return obs.board.length > 0
    ? <div className="st-board" aria-label="公共牌">{obs.board.map((card) => <MiniCard key={card} card={card} />)}</div>
    : <div className="st-board st-board-empty">翻前 · 尚无公共牌</div>;
}

function handCards(obs: Observation): ReactNode {
  return <div className="st-hand" aria-label="你的手牌">{obs.holeCards?.map((card) => <MiniCard key={card} card={card} />)}</div>;
}

function seatLabel(obs: Observation, seat: number): string {
  const name = obs.seats.find((item) => item.seat === seat)?.name;
  return name && !name.startsWith("p") ? name : ["BTN", "SB", "BB", "UTG", "HJ", "CO"][seat] ?? `玩家${seat + 1}`;
}

function formatBb(chips: number, bigBlind: number): string {
  const bb = chips / Math.max(1, bigBlind);
  return `${Math.abs(bb - Math.round(bb)) < 0.005 ? Math.round(bb) : bb.toFixed(1)}bb`;
}

function actionLine(obs: Observation): string {
  const events = obs.events.filter((event): event is Extract<typeof event, { type: "action" }> => event.type === "action").slice(-7);
  if (events.length === 0) return "还没有行动";
  const chunks: string[] = [];
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!;
    if (event.action.type === "fold") {
      const folded = [seatLabel(obs, event.seat)];
      while (events[i + 1]?.action.type === "fold") folded.push(seatLabel(obs, events[++i]!.seat));
      chunks.push(`${folded.join("、")}弃牌`);
      continue;
    }
    const actor = event.seat === obs.seat ? "你" : seatLabel(obs, event.seat);
    const a = event.action.type === "call"
      ? "跟注"
      : event.action.type === "check"
        ? "过牌"
        : `${event.action.type === "raise" ? "加注到" : "下注到"} ${formatBb(event.action.to, obs.bigBlind)}`;
    chunks.push(`${actor}${a}`);
  }
  return chunks.join(" · ");
}

function effectiveStackText(obs: Observation): string {
  const allInEvent = [...obs.events].reverse().find((event) => event.type === "action" && event.allIn && event.seat !== obs.seat);
  if (allInEvent && allInEvent.type === "action") return `对手全下 ${formatBb(allInEvent.committed, obs.bigBlind)}`;
  const live = obs.seats.filter((seat) => seat.inHand && !seat.allIn);
  const chips = live.length > 0
    ? Math.min(...live.map((seat) => seat.stack))
    : obs.seats.find((seat) => seat.seat === obs.seat)?.stack ?? 0;
  return formatBb(chips, obs.bigBlind);
}

function summaryFrom(
  spots: readonly TrainingSpot[],
  results: readonly { spot: TrainingSpot; review: DecisionReview }[],
  skipped = 0,
): SpotSummary {
  const count = (grade: Grade) => results.filter((item) => item.review.grade === grade).length;
  const totalEvLossBb = results.reduce((sum, item) => sum + (item.review.evLossBb100?.value ?? 0) / 100, 0);
  const totalEvLossPotPct = results.reduce((sum, item) => sum + (item.review.evLossPotPct?.value ?? 0), 0);
  const worst = [...results]
    .sort((a, b) => (b.review.evLossPotPct?.value ?? gradeRank(b.review.grade)) - (a.review.evLossPotPct?.value ?? gradeRank(a.review.grade)))
    .slice(0, 3)
    .map((item) => ({
      spot: item.spot,
      grade: item.review.grade,
      evLossBb: item.review.evLossBb100 ? item.review.evLossBb100.value / 100 : null,
      evLossPotPct: item.review.evLossPotPct?.value ?? null,
    }));
  return {
    answered: results.length,
    total: spots.length,
    skipped,
    best: count("best"),
    acceptable: count("ok"),
    mistakes: count("mistake"),
    blunders: count("blunder"),
    totalEvLossBb,
    totalEvLossPotPct,
    worst,
  };
}

function gradeRank(grade: Grade): number {
  return grade === "blunder" ? 100 : grade === "mistake" ? 40 : grade === "ok" ? 10 : 0;
}

export function SpotTrainer({ spots, advisor: suppliedAdvisor, onDecision, onFinish, title = "局面快练" }: SpotTrainerProps): ReactNode {
  const advisor = suppliedAdvisor ?? browserGtoAdvisor();
  const [index, setIndex] = useState(0);
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Choice | null>(null);
  const [review, setReview] = useState<DecisionReview | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [heatmapOpen, setHeatmapOpen] = useState(false);
  const [results, setResults] = useState<{ spot: TrainingSpot; review: DecisionReview }[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [finished, setFinished] = useState(false);
  const cache = useRef(new Map<number, Advice>());
  const replayId = useRef<string | null>(null);

  const spot = spots[index] ?? null;

  useEffect(() => {
    ensureExplainData();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setSelected(null);
    setReview(null);
    setExplanation(null);
    setLoadError(null);
    setHeatmapOpen(false);
    if (!spot) {
      setLoading(false);
      return;
    }
    const cached = cache.current.get(index);
    const previous = results.find((item) => item.spot.id === spot.id);
    const replaying = replayId.current === spot.id && previous !== undefined;
    if (cached) {
      setAdvice(cached);
      setLoading(false);
      if (replaying) {
        setReview(previous.review);
        void explainForHud(cached, spot.obs, "simple").then(setExplanation).catch(() => {});
      }
      return;
    }
    setLoading(true);
    const task = advisor.advise(spot.obs, spot.heroSeat);
    const timeout = spot.origin === "hand" ? window.setTimeout(() => {
      setLoadError("这道实战题计算超时，已跳过，不计入本组成绩。");
      setLoading(false);
    }, 3000) : null;
    void task.then((next) => {
      if (cancelled) return;
      if (timeout !== null) window.clearTimeout(timeout);
      cache.current.set(index, next);
      setAdvice(next);
      setLoading(false);
      if (replaying) {
        setReview(previous.review);
        void explainForHud(next, spot.obs, "simple").then(setExplanation).catch(() => {});
      }
    }).catch(() => {
      if (!cancelled) {
        if (timeout !== null) window.clearTimeout(timeout);
        setLoadError(spot.origin === "hand" ? "这道实战题暂时无法计算，已跳过，不计入本组成绩。" : "这道题暂时无法取得建议，请重试。");
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      if (timeout !== null) window.clearTimeout(timeout);
    };
  }, [advisor, index, spot]);

  useEffect(() => {
    if (!spot || !advice || index + 1 >= spots.length || cache.current.has(index + 1)) return;
    void advisor.advise(spots[index + 1]!.obs, spots[index + 1]!.heroSeat).then((next) => cache.current.set(index + 1, next)).catch(() => {});
  }, [advisor, advice, index, spot, spots]);

  const uiAdvice = useMemo(() => advice && spot ? normalizedAdvice(advice, spot.obs) : null, [advice, spot]);
  const choices = useMemo(() => uiAdvice && spot ? choiceList(uiAdvice, spot.obs) : [], [uiAdvice, spot]);

  function choose(choice: Choice): void {
    if (!spot || !uiAdvice || review) return;
    replayId.current = null;
    setSelected(choice);
    const nextReview = reviewForHud(uiAdvice, spot.obs, choice.action, "simple");
    setReview(nextReview);
    void explainForHud(uiAdvice, spot.obs, "simple").then(setExplanation).catch(() => {});
    setResults((previous) => [...previous, { spot, review: nextReview }]);
    void onDecision?.(spot, advice!, choice.action);
  }

  function next(): void {
    if (!review) return;
    if (index + 1 >= spots.length) {
      setFinished(true);
      onFinish(summaryFrom(spots, [...results], skipped));
      return;
    }
    setIndex((value) => value + 1);
  }

  function skipCurrent(): void {
    setSkipped((value) => value + 1);
    if (index + 1 >= spots.length) {
      setFinished(true);
      onFinish(summaryFrom(spots, results, skipped + 1));
    } else {
      setIndex((value) => value + 1);
    }
  }

  if (finished) {
    const summary = summaryFrom(spots, results, skipped);
    return (
      <main className="st-shell" data-testid="spot-summary">
        <section className="st-summary">
          <p className="st-eyebrow">本组完成</p>
          <h1>{title}</h1>
          <p className="st-summary-lead">答了 {summary.answered}/{summary.total} 题{summary.skipped > 0 ? ` · 跳过 ${summary.skipped} 题` : ""} · 总 EV 损失 {summary.totalEvLossBb.toFixed(2)}bb</p>
          <div className="st-score-grid">
            {(Object.entries(GRADE_TEXT) as [Grade, string][]).map(([grade, label]) => <div key={grade} className={`st-score ${GRADE_CLASS[grade]}`}><b>{summary[grade === "best" ? "best" : grade === "ok" ? "acceptable" : grade === "mistake" ? "mistakes" : "blunders"]}</b><span>{label}</span></div>)}
          </div>
          <div className="st-worst"><h2>最值得重看</h2>{summary.worst.length === 0 ? <p>还没有答题记录。</p> : summary.worst.map((item) => <button type="button" key={item.spot.id} onClick={() => { const i = spots.findIndex((candidate) => candidate.id === item.spot.id); if (i >= 0) { replayId.current = item.spot.id; setFinished(false); setIndex(i); } }}><span>{item.spot.label}</span><b className={GRADE_CLASS[item.grade]}>{GRADE_TEXT[item.grade]}</b></button>)}</div>
          <InlayBar
            className="st-summary-inlay"
            segments={[{ label: "正确", value: summary.best + summary.acceptable, color: "var(--a-call)" }, { label: "失误", value: summary.mistakes + summary.blunders, color: "var(--vermilion)" }]}
            ariaLabel={`本组正确 ${summary.best + summary.acceptable} 题，失误 ${summary.mistakes + summary.blunders} 题`}
          />
        </section>
      </main>
    );
  }

  if (!spot) return <main className="st-shell"><section className="st-summary"><h1>{title}</h1><p>暂无训练题。</p></section></main>;

  return (
    <main className="st-shell" data-testid="spot-trainer" data-origin={spot.origin} data-index={index} data-concepts={spot.conceptIds.join(",")}>
      <header className="st-header">
        <div><p className="st-eyebrow">{spot.origin === "preflop" ? "翻前范围" : "翻牌解库"} · 第 {index + 1}/{spots.length} 题</p><h1>{title}</h1></div>
        <span className={`st-layer ${uiAdvice?.layer ?? ""}`}>{uiAdvice?.layer ?? (loading ? "…" : "—")}</span>
      </header>
      <section className="st-table" aria-label="局面示意">
        <div className="st-table-top"><span className="st-pot">底池 {formatBb(spot.obs.pot, spot.obs.bigBlind)} · 有效筹码 {effectiveStackText(spot.obs)}</span><span className="st-position">你在 {seatLabel(spot.obs, spot.heroSeat)}</span></div>
        {boardCards(spot.obs)}
        <div className="st-hole-row"><span>你的手牌</span>{handCards(spot.obs)}</div>
        <p className="st-label">{spot.label}</p>
        <p className="st-action-line">{actionLine(spot.obs)}</p>
      </section>
      {loading ? <section className="st-loading" data-testid="spot-loading">正在计算建议…</section> : null}
      {!loading && loadError ? <section className="st-loading" data-testid="spot-skip"><span>{loadError}</span><button type="button" className="st-next" onClick={skipCurrent}>跳过本题 →</button></section> : null}
      {!loading && !loadError && uiAdvice ? (
        <section className="st-answer" aria-label="选择动作">
          <p className="st-question">这一刻你怎么打？</p>
          <div className="st-actions" role="group" aria-label="动作选项">
            {choices.map((choice) => <button key={choice.key} type="button" data-testid={`spot-action-${choice.stat.action.kind}`} className={`st-action st-action-${choice.stat.action.kind}${selected?.key === choice.key ? " is-selected" : ""}`} disabled={review !== null} onClick={() => choose(choice)}><b>{actionText(choice.stat, spot.obs)}</b></button>)}
          </div>
        </section>
      ) : null}
      {review && uiAdvice ? (
        <section className={`st-reveal ${GRADE_CLASS[review.grade]}`} data-testid="spot-reveal">
          <div className="st-reveal-head"><span className="st-grade">{GRADE_TEXT[review.grade]}</span>{review.mixed ? <span className="st-mixed">混合策略内，正常</span> : null}</div>
          <InlayBar
            className="st-frequency-inlay"
            segments={uiAdvice.spot.actions.map((item) => ({ label: actionText(item, spot.obs), value: item.freq, color: item.action.kind === "fold" ? "var(--a-fold)" : item.action.kind === "call" || item.action.kind === "check" ? "var(--a-call)" : item.action.kind === "allin" ? "var(--a-allin)" : "var(--a-raise)" }))}
            selectedIndex={selected ? uiAdvice.spot.actions.findIndex((item) => actionKey(item.action.kind, item.action.to) === actionKey(selected.stat.action.kind, selected.stat.action.to)) : undefined}
            ariaLabel="本题 GTO 动作频率"
          />
          {review.evLossPotPct ? <p className="st-loss">EV 损失 {review.evLossBb100?.value ? `${(review.evLossBb100.value / 100).toFixed(2)}bb · ` : ""}{review.evLossPotPct.display.simple}</p> : <p className="st-loss">翻前按频率评级，暂不计算 EV</p>}
          <p className="st-reason">{textOf(review.reason, explanation ?? undefined, review.numbers)}</p>
          {explanation?.chain?.length ? <details className="st-chain"><summary>展开推理链</summary>{explanation.chain.map((step) => <p key={step.id}>{textOf(step.text, explanation)}</p>)}</details> : null}
          <div className="st-reveal-actions"><button type="button" className="st-link" onClick={() => setHeatmapOpen(true)}>打开 13×13 范围策略</button><button type="button" className="st-next" data-testid="spot-next" onClick={next}>{index + 1 >= spots.length ? "看本组结果" : "下一题 →"}</button></div>
        </section>
      ) : null}
      {heatmapOpen && uiAdvice ? <ProOverlay advice={uiAdvice} obs={spot.obs} mode="simple" layout={window.innerWidth < 700 ? "mobile" : "pc"} onClose={() => setHeatmapOpen(false)} /> : null}
    </main>
  );
}

export type { PlayerAction };
