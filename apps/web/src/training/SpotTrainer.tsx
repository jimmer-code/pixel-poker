// 局面快练（PLAN 6.7 + 10.1）：每道题都是一张真实的牌桌。
// 进题先快放这一手的行动，停在轮到你；选完以后 GTO 频率直接画在按钮上，评级显示在牌桌上，
// 教练只讲为什么。进度是一排筹码，答完一题染成评级颜色。
import { shortcutKey } from "../table/shortcuts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { compareProfile, isProfile, profiles } from "./exploit";
import { ExploitCoach, ProfileHud } from "./ExploitCoach";
import { LATE_BET_SIZES } from "./spots";
import { RunoutMatrix } from "./RunoutMatrix";
import { drillRunout } from "./runout";
import { recordProfileDecision } from "./store";
import { PROFILE_TOLERANCE_BB } from "./mistakes";
import { lateExplanation } from "./lateCoach";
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
  filters?: ReactNode;
  replayQueue?: boolean;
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

export function SpotTrainer({ spots, advisor: suppliedAdvisor, onDecision, onFinish, title = tr("Spot Trainer", "快练"), onExit, barExtra, filters, replayQueue }: SpotTrainerProps): ReactNode {
  const advisor = useMemo(() => suppliedAdvisor ?? browserGtoAdvisor(), [suppliedAdvisor]);
  const mode = useLayoutMode();
  const [index, setIndex] = useState(0);
  const [solved, setSolved] = useState<{ spot: TrainingSpot; advice: Advice } | null>(null);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Choice | null>(null);
  const [review, setReview] = useState<DecisionReview | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rangeOpen, setRangeOpen] = useState(false);
  const { pro } = useLicense();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [results, setResults] = useState<{ spot: TrainingSpot; review: DecisionReview }[]>([]);
  const [modelResults, setModelResults] = useState<boolean[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [finished, setFinished] = useState(false);
  const cache = useRef(new Map<number, Advice>());
  const replayId = useRef<string | null>(null);

  const spot = spots[index] ?? null;
  const advice = solved?.spot === spot ? solved.advice : null;
  const profile = isProfile(spot?.topic) ? spot.topic : null;
  const frames = useMemo(() => {
    if (!spot) return [];
    const frames = framesFromObservation(spot.obs);
    if (profile) {
      const villain = spot.obs.seats.find((s) => s.inHand && !s.folded && s.seat !== spot.heroSeat);
      for (const frame of frames) {
        const seat = frame.seats.find((s) => s.seat === villain?.seat);
        if (seat) seat.style = profiles[profile].style;
      }
    }
    return frames;
  }, [spot, profile]);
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
    if (!spot || finished) {
      setLoading(false);
      return;
    }
    const previous = results.find((item) => item.spot.id === spot.id);
    const replaying = replayId.current === spot.id && previous !== undefined;
    const settle = (next: Advice): void => {
      setSolved({ spot, advice: next });
      setLoading(false);
      if (replaying) {
        setReview(previous.review);
        play.skip();
      }
    };
    const cached = cache.current.get(index);
    if (cached) {
      settle(cached);
      return;
    }
    setSolved(null);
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
  }, [advisor, index, spot, finished]);

  useEffect(() => {
    if (!spot || !advice || !review || profile) return;
    let active = true;
    void explainForHud(advice, spot.obs, "simple").then((value) => {
      if (active) setExplanation(lateExplanation(spot, value));
    }).catch(() => {});
    return () => { active = false; };
  }, [spot, advice, review, profile]);

  // 预取下一题
  useEffect(() => {
    if (finished || !advice || index + 1 >= spots.length || cache.current.has(index + 1)) return;
    const next = spots[index + 1]!;
    void advisor.advise(next.obs, next.heroSeat).then((a) => cache.current.set(index + 1, a)).catch(() => {});
  }, [advisor, advice, index, spots, finished]);

  const choices = useMemo(() => {
    const ctx = spot && betContextOf(spot.obs);
    if (!ctx || !spot) return [];
    const options = buildChoices(ctx, spot.obs.street, advice?.layer === "L4" ? null : advice,
      spot.topic ? LATE_BET_SIZES : undefined);
    // 画像题的 EV 在对比表中按同一模型结算，按钮只展示基准频率。
    return profile ? options.map((c) => ({ ...c, lossBb: null })) : options;
  }, [advice, spot, profile]);

  const comparison = useMemo(() => profile && spot && advice
    ? compareProfile(profile, spot.obs, advice, choices) : null, [profile, spot, advice, choices]);
  const revealed = review !== null || picked !== null;
  const runout = useMemo(() => review && spot && advice && (advice.layer === "L2" || advice.layer === "L3") &&
    (spot.obs.street === "flop" || spot.obs.street === "turn") ? drillRunout(spot.obs, advice) : null,
    [spot, advice, review]);
  const dealing = !!spot?.topic && play.playing;

  function choose(choice: Choice): void {
    if (!spot || !advice || revealed || dealing) return;
    replayId.current = null;
    play.skip();
    setPicked(choice);
    if (comparison) {
      const lossBb = comparison.bestEv - comparison.evs.get(choice.key)!;
      setModelResults((prev) => [...prev, lossBb < PROFILE_TOLERANCE_BB]);
      void recordProfileDecision(spot, lossBb);
    } else {
      const next = reviewForHud(advice, spot.obs, choice.action, "simple");
      setReview(next);
      setResults((prev) => [...prev, { spot, review: next }]);
    }
    if (spot.topic && mode !== "pc") setSheetOpen(true);
    void onDecision?.(spot, advice, choice.action);
  }

  function next(): void {
    if (!revealed) return;
    if (replayId.current) {
      setFinished(true);
      return;
    }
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
  useLayoutEffect(() => {
    if (!revealed || finished || rangeOpen) return;
    const handler = (e: KeyboardEvent): void => {
      const key = shortcutKey(e);
      if (e.target instanceof HTMLElement && e.target.closest('button:enabled, a, summary, dialog, [aria-modal="true"]')) return;
      if (key === "enter" || key === " ") {
        e.preventDefault();
        next();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  const grades: Grade[] = profile ? modelResults.map((hit) => hit ? "best" : "mistake") : results.map((r) => r.review.grade);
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
    if (replayQueue) return <div className="scr">{bar}</div>;
    const summary = summaryFrom(spots, results, skipped);
    return (
      <div className="scr" data-testid="spot-summary">
        {bar}
        {filters}
        {profile ? (
          <div className="st-sum">
            <div className="st-sum-head">
              <h2>{tr("Best exploit chosen", "命中模型最优动作")}</h2>
              <div className="st-sum-big"><b>{modelResults.filter(Boolean).length}</b><span>/ {modelResults.length}</span></div>
              <ChipProgress total={spots.length} results={grades} current={-1} />
              {skipped > 0 ? <p>{tr(`${skipped} skipped`, `跳过 ${skipped} 题`)}</p> : null}
            </div>
          </div>
        ) : <SummaryView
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
        />}
      </div>
    );
  }

  if (!spot) return <div className="scr">{bar}<div className="center-note">{tr("No spots to drill.", "暂无训练题。")}</div></div>;

  const side = mode === "pc";
  const frame = play.frame ?? frameFromObservation(spot.obs);
  const grade = review ? { grade: review.grade, ungradedReason: review.ungradedReason, lossBb: evLossBbOf(review), mixed: review.mixed } : null;
  const coach = profile ? (
    <ExploitCoach profile={profile} comparison={comparison} picked={picked} advice={advice} choices={choices} />
  ) : (
    <Coach
      explanation={review ? explanation : null}
      review={review}
      pending={false}
      hidden={!review}
      mode="simple"
      onOpenRange={review && advice ? () => setRangeOpen(true) : null}
      runout={runout && !rangeOpen ? <RunoutMatrix input={runout} /> : null}
      testId="spot-coach"
    />
  );

  let pad: ReactNode;
  if (loadError || (profile && advice && !loading && !comparison) || (replayQueue && advice?.layer === "L4")) {
    pad = (
      <div className="result-strip" data-testid="spot-skip">
        <span className="muted">{loadError ?? tr("Heuristic only. Skip this spot without scoring.", "仅有启发式参考，请跳过，不计分。")}</span>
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
        reveal={revealed}
        pickedKey={picked?.key ?? null}
        disabled={revealed || dealing}
        keyboard="drill"
        testId="spot-actions"
        footer={revealed ? (
          <>
            <button type="button" className="ap-chip is-on" data-testid="spot-next" onClick={next} aria-keyshortcuts="Enter Space">
              {!replayQueue && (replayId.current || index + 1 >= spots.length) ? tr("See results", "看这组结果") : tr("Next spot →", "下一题 →")}
              <kbd className="drill-key" aria-hidden="true">Enter / Space</kbd>
            </button>
            {!side ? <button type="button" className="ap-chip" data-testid="spot-why" aria-expanded={sheetOpen} onClick={() => setSheetOpen(!sheetOpen)}>{sheetOpen ? tr("Close", "收起") : tr("Why ▴", "为什么 ▴")}</button> : null}
          </>
        ) : null}
      />
    );
  }

  return (
    <div className="scr" data-testid="spot-trainer" data-origin={spot.origin} data-topic={spot.topic} data-index={index} data-concepts={spot.conceptIds.join(",")} data-layer={advice?.layer ?? ""}>
      {bar}
      {filters}
      <div className={`play${side ? " has-side" : ""}`}>
        <div className="play-main has-top">
          <div className="play-top">
            {!replayQueue && <ChipProgress total={spots.length} results={grades} current={index} />}
            {profile ? <ProfileHud profile={profile} /> : null}
          </div>
          <div className="pt-stage play-stage">
            <PokerTable frame={frame} shape={mode === "mobile" ? "tall" : "wide"} grade={grade} dealt={play.dealt} testId="spot-table" collapseFolded />
            <button type="button" className={spot.topic && spot.obs.street === "river" ? "stage-btn right" : "stage-btn"}
              data-testid="replay" onClick={dealing ? play.skip : play.replay} disabled={play.playing && !dealing}>
              {dealing ? tr("Skip replay", "跳过回放") : tr("↺ Replay", "↺ 重看")}
            </button>
          </div>
          <div className="play-pad" data-testid="spot-reveal-pad" data-revealed={revealed}>
            {review ? <span hidden data-testid="spot-reveal" data-grade={review.grade} /> : null}
            {pad}
          </div>
        </div>
        {side ? <aside className="play-side" key={index}>{coach}</aside> : null}
      </div>
      {!side ? (
        <>
          <div className={`sheet${sheetOpen ? " is-open" : ""}`} data-expanded={sheetOpen}>
            <button type="button" className="sheet-grab" aria-label={tr("Close", "收起")} onClick={() => setSheetOpen(false)} />
            <div className="sheet-body" key={index}>{coach}</div>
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
  const graded = right + mistakeCount;
  const mistakeLabel = tr(
    `${mistakeCount} ${mistakeCount === 1 ? "mistake" : "mistakes"}`,
    `${mistakeCount} 次失误`,
  );
  return (
    <div className="st-sum">
      <div className="st-sum-head">
        <div className="st-sum-big">
          <b>{right}</b>
          <span>/ {graded}</span>
        </div>
        {summary.answered > graded ? <span>{tr(`${summary.answered - graded} ungraded`, `${summary.answered - graded} 题未评分`)}</span> : null}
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
        graded > 0 ? <p className="center-note">{tr("No mistakes in this set.", "这组没有失误。")}</p> : null
      )}
    </div>
  );
}

export type { PlayerAction };
