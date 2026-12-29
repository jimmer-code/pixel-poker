// 局面快练（PLAN 6.7 + 10.1）：每道题都是一张真实的牌桌。
// 进题先快放这一手的行动，停在轮到你；选完以后 GTO 频率直接画在按钮上，评级显示在牌桌上，
// 教练只讲为什么。进度是一排筹码，答完一题染成评级颜色。
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Advice, Advisor } from "@pp/advisor";
import type { Action } from "@pp/engine";
import type { Grade, PlayerAction } from "@pp/coach";
import type { DecisionReview, Explanation } from "@pp/explain";
import { ProOverlay } from "../viz";
import { ensureExplainData } from "../viz/explainData";
import { explainForHud, reviewForHud } from "../hud/explain";
import { browserGtoAdvisor } from "../game/gto";
import { GRADE_TEXT, PokerTable } from "../table/PokerTable";
import { ActionPad } from "../table/ActionPad";
import { betContextOf, buildChoices, type Choice } from "../table/choices";
import { framesFromObservation, frameFromObservation } from "../table/frame";
import { useReplay } from "../table/useReplay";
import { Coach } from "../coach/Coach";
import { useLayoutMode } from "../ui/useLayoutMode";
import type { TrainingSpot } from "./types";
import { tr } from "../i18n";
import { ThemeToggle } from "../ui/ThemeToggle";
import { useLicense } from "../pro/license";
import { ProDialog } from "../pro/ProLock";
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
  /** True only when at least one graded item exists and every graded item had EV data. */
  evKnown: boolean;
  worst: {
    spot: TrainingSpot;
    grade: Grade;
    evLossBb: number | null;
    evLossPotPct: number | null;
    /** 你点的动作和 GTO 最常选的动作（小结卡片上一行字说清错在哪，P1-9）。 */
    heroLabel: string;
    bestLabel: string;
  }[];
}

export interface SpotTrainerProps {
  spots: TrainingSpot[];
  advisor?: Advisor;
  onDecision?: (spot: TrainingSpot, advice: Advice, action: Action) => void | Promise<void>;
  onFinish: (summary: SpotSummary) => void;
  title?: string;
  /** 传了就自己画顶栏（返回 + 标题 + 进度筹码）。 */
  onExit?: () => void;
  /** 顶栏右侧附加内容（每日训练的步骤）。 */
  barExtra?: ReactNode;
}

export const GRADE_COLOR: Record<Grade, string> = {
  best: "var(--g-best)",
  ok: "var(--g-ok)",
  mistake: "var(--g-mistake)",
  blunder: "var(--g-blunder)",
  ungraded: "var(--ivory-3)",
};

function evLossBbOf(review: DecisionReview): number | null {
  if (review.evLossBb !== undefined) return review.evLossBb ? review.evLossBb.value : null;
  return review.evLossBb100 ? review.evLossBb100.value / 100 : null;
}

export function summaryFrom(spots: readonly TrainingSpot[], results: readonly { spot: TrainingSpot; review: DecisionReview }[], skipped = 0): SpotSummary {
  const count = (grade: Grade) => results.filter((item) => item.review.grade === grade).length;
  const graded = results.filter((item) => item.review.grade !== "ungraded");
  const evKnown = graded.length > 0 && graded.every((item) => evLossBbOf(item.review) !== null);
  const totalEvLossBb = graded.reduce((sum, item) => sum + (evLossBbOf(item.review) ?? 0), 0);
  const totalEvLossPotPct = graded.reduce((sum, item) => sum + (item.review.evLossPotPct?.value ?? 0), 0);
  const worst = [...results]
    .filter((item) => item.review.grade !== "best" && item.review.grade !== "ungraded")
    .sort((a, b) => (b.review.evLossPotPct?.value ?? gradeRank(b.review.grade)) - (a.review.evLossPotPct?.value ?? gradeRank(a.review.grade)))
    .slice(0, 3)
    .map((item) => ({
      spot: item.spot,
      grade: item.review.grade,
      evLossBb: evLossBbOf(item.review),
      evLossPotPct: item.review.evLossPotPct?.value ?? null,
      heroLabel: item.review.heroAction.label,
      bestLabel: item.review.bestLabel,
    }));
  return { answered: results.length, total: spots.length, skipped, best: count("best"), acceptable: count("ok"), mistakes: count("mistake"), blunders: count("blunder"), totalEvLossBb, totalEvLossPotPct, evKnown, worst };
}

/** "As","Kd" → "AKo"；对子 "QQ"；同花 "76s"。 */
function handName(cards: readonly string[]): string {
  const order = "23456789TJQKA";
  const [a, b] = [...cards].sort((x, y) => order.indexOf(y[0]!) - order.indexOf(x[0]!));
  if (!a || !b) return "";
  if (a[0] === b[0]) return `${a[0]}${b[0]}`;
  return `${a[0]}${b[0]}${a[1] === b[1] ? "s" : "o"}`;
}

function gradeRank(grade: Grade): number {
  return grade === "blunder" ? 100 : grade === "mistake" ? 40 : grade === "ok" ? 10 : 0;
}

/** 一排筹码：答过的按评级染色，当前题描金边。 */
export function ChipProgress({ total, results, current }: { total: number; results: readonly Grade[]; current: number }) {
  return (
    <span className="chips-progress" data-testid="chip-progress" aria-label={tr(`Spot ${Math.min(current + 1, total)} of ${total}`, `第 ${Math.min(current + 1, total)} 题，共 ${total} 题`)}>
      {Array.from({ length: total }, (_, i) => {
        const g = results[i];
        return <i key={i} className={g ? "is-done" : i === current ? "is-cur" : ""} style={g ? { background: GRADE_COLOR[g] } : undefined} />;
      })}
    </span>
  );
}

export function SpotTrainer({ spots, advisor: suppliedAdvisor, onDecision, onFinish, title = tr("Spot Trainer", "快练"), onExit, barExtra }: SpotTrainerProps): ReactNode {
  const advisor = useMemo(() => suppliedAdvisor ?? browserGtoAdvisor(), [suppliedAdvisor]);
  const mode = useLayoutMode();
  const [index, setIndex] = useState(0);
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Choice | null>(null);
  const [review, setReview] = useState<DecisionReview | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rangeOpen, setRangeOpen] = useState(false);
  const { pro } = useLicense();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [results, setResults] = useState<{ spot: TrainingSpot; review: DecisionReview }[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [finished, setFinished] = useState(false);
  const cache = useRef(new Map<number, Advice>());
  const replayId = useRef<string | null>(null);

  const spot = spots[index] ?? null;
  const frames = useMemo(() => (spot ? framesFromObservation(spot.obs) : []), [spot]);
  const play = useReplay(frames, spot?.obs.events ?? [], spot && !finished ? `${index}:${spot.id}` : null);

  useEffect(() => {
    ensureExplainData();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setPicked(null);
    setReview(null);
    setExplanation(null);
    setLoadError(null);
    setRangeOpen(false);
    setSheetOpen(false);
    if (!spot) {
      setLoading(false);
      return;
    }
    const previous = results.find((item) => item.spot.id === spot.id);
    const replaying = replayId.current === spot.id && previous !== undefined;
    const settle = (next: Advice): void => {
      setAdvice(next);
      setLoading(false);
      if (replaying) {
        setReview(previous.review);
        void explainForHud(next, spot.obs, "simple").then((e) => !cancelled && setExplanation(e)).catch(() => {});
      }
    };
    const cached = cache.current.get(index);
    if (cached) {
      settle(cached);
      return;
    }
    setAdvice(null);
    setLoading(true);
    const timeout = spot.origin === "hand" ? window.setTimeout(() => {
      setLoadError(tr("This spot timed out while solving. Skipped, not scored.", "这道实战题计算超时，已跳过，不计入成绩。"));
      setLoading(false);
    }, 3000) : null;
    void advisor.advise(spot.obs, spot.heroSeat).then((next) => {
      if (cancelled) return;
      if (timeout !== null) window.clearTimeout(timeout);
      cache.current.set(index, next);
      settle(next);
    }).catch(() => {
      if (cancelled) return;
      if (timeout !== null) window.clearTimeout(timeout);
      setLoadError(spot.origin === "hand" ? tr("This spot can't be solved right now. Skipped, not scored.", "这道实战题暂时算不出来，已跳过，不计入成绩。") : tr("No advice available for this spot right now.", "这道题暂时取不到建议。"));
      setLoading(false);
    });
    return () => {
      cancelled = true;
      if (timeout !== null) window.clearTimeout(timeout);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advisor, index, spot]);

  // 预取下一题
  useEffect(() => {
    if (!advice || index + 1 >= spots.length || cache.current.has(index + 1)) return;
    const next = spots[index + 1]!;
    void advisor.advise(next.obs, next.heroSeat).then((a) => cache.current.set(index + 1, a)).catch(() => {});
  }, [advisor, advice, index, spots]);

  const ctx = spot ? betContextOf(spot.obs) : null;
  const choices = useMemo(
    () => (ctx && spot ? buildChoices(ctx, spot.obs.street, advice) : []),
    [advice, ctx?.legal, spot?.obs.street, spot?.obs.events], // eslint-disable-line react-hooks/exhaustive-deps
  );

  function choose(choice: Choice): void {
    if (!spot || !advice || review) return;
    replayId.current = null;
    play.skip();
    setPicked(choice);
    const next = reviewForHud(advice, spot.obs, choice.action, "simple");
    setReview(next);
    void explainForHud(advice, spot.obs, "simple").then(setExplanation).catch(() => {});
    setResults((prev) => [...prev, { spot, review: next }]);
    void onDecision?.(spot, advice, choice.action);
  }

  function next(): void {
    if (!review) return;
    if (index + 1 >= spots.length) {
      setFinished(true);
      onFinish(summaryFrom(spots, [...results], skipped));
      return;
    }
    setIndex((v) => v + 1);
  }

  function skipCurrent(): void {
    setSkipped((v) => v + 1);
    if (index + 1 >= spots.length) {
      setFinished(true);
      onFinish(summaryFrom(spots, results, skipped + 1));
    } else setIndex((v) => v + 1);
  }

  // Enter / 空格 = 下一题
  useEffect(() => {
    if (!review) return;
    const handler = (e: KeyboardEvent): void => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  const grades = results.map((r) => r.review.grade);
  const bar = onExit ? (
    <header className="bar">
      <button type="button" className="bar-back" data-testid="practice-exit" onClick={onExit}>← {tr("Home", "首页")}</button>
      <span className="bar-title">{title}</span>
      {barExtra}
      <span className="bar-sp" />
      <ThemeToggle />
    </header>
  ) : null;

  if (finished) {
    const summary = summaryFrom(spots, results, skipped);
    return (
      <div className="scr" data-testid="spot-summary">
        {bar}
        <SummaryView
          summary={summary}
          grades={grades}
          onReplay={(id) => {
            const i = spots.findIndex((s) => s.id === id);
            if (i >= 0) {
              replayId.current = id;
              setFinished(false);
              setIndex(i);
            }
          }}
        />
      </div>
    );
  }

  if (!spot) return <div className="scr">{bar}<div className="center-note">{tr("No spots to drill.", "暂无训练题。")}</div></div>;

  const side = mode === "pc";
  const frame = play.frame ?? frameFromObservation(spot.obs);
  const grade = review ? { grade: review.grade, ungradedReason: review.ungradedReason, lossBb: evLossBbOf(review), mixed: review.mixed } : null;
  const coach = (
    <Coach
      explanation={review ? explanation : null}
      review={review}
      pending={false}
      hidden={!review}
      mode="simple"
      onOpenRange={review && advice ? () => setRangeOpen(true) : null}
      testId="spot-coach"
    />
  );

  let pad: ReactNode;
  if (loadError) {
    pad = (
      <div className="result-strip" data-testid="spot-skip">
        <span className="muted">{loadError}</span>
        <span className="bar-sp" />
        <button type="button" className="ap-chip is-on" onClick={skipCurrent}>{tr("Skip →", "跳过 →")}</button>
      </div>
    );
  } else if (loading || !advice) {
    pad = <div className="result-strip" data-testid="spot-loading"><span className="muted">{tr("Solving this spot…", "正在算这道题…")}</span></div>;
  } else {
    pad = (
      <ActionPad
        choices={choices}
        onChoose={choose}
        reveal={review !== null}
        pickedKey={picked?.key ?? null}
        disabled={review !== null}
        testId="spot-actions"
        footer={review ? (
          <>
            <button type="button" className="ap-chip is-on" data-testid="spot-next" onClick={next}>{index + 1 >= spots.length ? tr("See results", "看这组结果") : tr("Next spot →", "下一题 →")}</button>
            {!side ? <button type="button" className="ap-chip" data-testid="spot-why" onClick={() => setSheetOpen(true)}>{tr("Why ▴", "为什么 ▴")}</button> : null}
          </>
        ) : null}
      />
    );
  }

  return (
    <div className="scr" data-testid="spot-trainer" data-origin={spot.origin} data-index={index} data-concepts={spot.conceptIds.join(",")} data-layer={advice?.layer ?? ""}>
      {bar}
      <div className={`play${side ? " has-side" : ""}`}>
        <div className="play-main has-top">
          <div className="play-top"><ChipProgress total={spots.length} results={grades} current={index} /></div>
          <div className="pt-stage play-stage">
            <PokerTable frame={frame} shape={mode === "mobile" ? "tall" : "wide"} grade={grade} dealt={play.dealt} testId="spot-table" collapseFolded />
            <button type="button" className="stage-btn" data-testid="replay" onClick={play.replay} disabled={play.playing}>↺ {tr("Replay", "重看")}</button>
          </div>
          <div className="play-pad" data-testid="spot-reveal-pad" data-revealed={review !== null}>
            {review ? <span hidden data-testid="spot-reveal" data-grade={review.grade} /> : null}
            {pad}
          </div>
        </div>
        {side ? <aside className="play-side">{coach}</aside> : null}
      </div>
      {!side ? (
        <>
          <div className={`sheet${sheetOpen ? " is-open" : ""}`} data-expanded={sheetOpen}>
            <button type="button" className="sheet-grab" aria-label={tr("Close", "收起")} onClick={() => setSheetOpen(false)} />
            <div className="sheet-body">{coach}</div>
          </div>
        </>
      ) : null}
      {rangeOpen && advice && !pro ? (
        <ProDialog
          title={tr("Range & EV breakdown is a Pro feature", "范围与 EV 拆解是 Pro 功能")}
          detail={tr("See the full GTO frequency and EV breakdown behind every spot with the Pro Study Pass.", "Pro 通行证可查看每道题背后完整的 GTO 频率与 EV 拆解。")}
          onClose={() => setRangeOpen(false)}
        />
      ) : null}
      {rangeOpen && advice && pro ? <ProOverlay advice={advice} obs={spot.obs} mode="simple" layout={side ? "pc" : "mobile"} onClose={() => setRangeOpen(false)} /> : null}
    </div>
  );
}

function SummaryView({ summary, grades, onReplay }: { summary: SpotSummary; grades: Grade[]; onReplay: (spotId: string) => void }) {
  const right = summary.best + summary.acceptable;
  const mistakeCount = summary.mistakes + summary.blunders;
  const mistakeLabel = tr(
    `${mistakeCount} ${mistakeCount === 1 ? "mistake" : "mistakes"}`,
    `${mistakeCount} 次失误`,
  );
  return (
    <div className="st-sum">
      <div className="st-sum-head">
        <div className="st-sum-big">
          <b>{right}</b>
          <span>/ {summary.answered}</span>
        </div>
        <ChipProgress total={summary.total} results={grades} current={-1} />
        <p className="st-sum-loss" data-testid="spot-summary-loss">
          {summary.evKnown ? (
            <>{tr("EV lost this set: ", "这组一共少赚 ")}<b>{summary.totalEvLossBb.toFixed(2)}bb</b></>
          ) : (
            <><b>{tr("EV n/a", "EV 未知")}</b>{` · ${mistakeLabel}`}</>
          )}
          {summary.skipped ? tr(` · ${summary.skipped} skipped`, `　跳过 ${summary.skipped} 题`) : ""}
        </p>
      </div>
      {summary.worst.length > 0 ? (
        <div className="st-sum-worst">
          <h3>{tr("Take another look at these", "再看一遍这几题")}</h3>
          <div className="thumbs">
            {summary.worst.map((item) => {
              const frame = frameFromObservation(item.spot.obs);
              const cards = item.spot.obs.holeCards;
              return (
                <button type="button" key={item.spot.id} className="thumb st-worst" data-testid="summary-worst" onClick={() => onReplay(item.spot.id)}>
                  <span className="pt-stage thumb-stage"><PokerTable frame={frame} shape="wide" mini collapseFolded /></span>
                  <span className="thumb-meta">
                    <span className={`badge g-${item.grade}`}>{GRADE_TEXT[item.grade]}</span>
                    <span className="st-worst-spot">{[frame.positionBySeat[frame.heroSeat], cards ? handName(cards) : null].filter(Boolean).join(" · ")}</span>
                    <span className="sp" />
                    {item.evLossBb !== null && item.evLossBb > 0 ? <span className="thumb-loss">−{item.evLossBb.toFixed(2)}bb</span> : null}
                  </span>
                  <span className="st-worst-line">
                    <span>{tr("You", "你")}: <b>{item.heroLabel}</b></span>
                    <span>GTO: <b>{item.bestLabel}</b></span>
                    <span className="st-worst-go">{tr("Redo →", "重做 →")}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="center-note">{tr("No mistakes in this set.", "这组没有失误。")}</p>
      )}
    </div>
  );
}

export type { PlayerAction };
