import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cryptoRng } from "@pp/evaluator";
import { createGtoBot } from "@pp/bots";
import { GameController, type GameView } from "../game/controller";
import { rosterBots, type TableRoster } from "../game/roster";
import { browserGtoAdvisor } from "../game/gto";
import { TableScreen } from "../ui/TableScreen";
import { dueSpots, listDecisionLogs, recordDecision, upcomingSpots } from "./store";
import { leakReport } from "./leaks";
import { generateSpots } from "./spots";
import { SpotTrainer } from "./SpotTrainer";
import type { DecisionLog, TrainingSpot } from "./types";
import { tr } from "../i18n";
import { ThemeToggle } from "../ui/ThemeToggle";
import "./daily.css";

export type DailyStep = "wrongbook" | "leaks" | "hands" | "summary";

export interface DailyProgress {
  date: string;
  step: DailyStep;
  hands: number;
  profitBb: number;
}

const STORAGE_KEY = "pixel-poker.daily-training";
const E2E = import.meta.env.VITE_E2E === "1";
function dailyTargetHands(): number {
  if (!E2E) return 30;
  const value = Number(new URLSearchParams(window.location.search).get("dailyHands") ?? "30");
  return Number.isInteger(value) && value > 0 && value <= 500 ? value : 30;
}
function dailyAutoplayEnabled(): boolean {
  return E2E && new URLSearchParams(window.location.search).has("dailyHands");
}
function dailyHeroBot() {
  return E2E && new URLSearchParams(window.location.search).get("heroBot") === "gto"
    ? createGtoBot({ advisor: browserGtoAdvisor(), name: tr("Auto GTO", "自动 GTO") })
    : undefined;
}
const TRAINING_ROSTER: TableRoster = {
  mode: "custom",
  seats: ["gto", "gto", "gto", "gto", "gto"],
  difficulty: "normal",
};
const STEPS: readonly { id: DailyStep; label: string; detail: string }[] = [
  { id: "wrongbook", label: tr("Review", "错题复习"), detail: tr("up to 10 spots", "最多 10 题") },
  { id: "leaks", label: tr("Leak drills", "漏洞快练"), detail: tr("20 spots", "20 题") },
  { id: "hands", label: tr("Table", "实战"), detail: tr("30 hands", "30 手") },
  { id: "summary", label: tr("Recap", "小结"), detail: tr("today's results", "今天的结果") },
];

function todayKey(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function readDailyProgress(): DailyProgress {
  const today = todayKey();
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailyProgress>;
      if (parsed.date === today && isStep(parsed.step)) {
        return { date: today, step: parsed.step, hands: clampHands(parsed.hands), profitBb: clampProfit(parsed.profitBb) };
      }
    }
  } catch {
    // 隐私模式或旧数据损坏时从今天的第一步开始。
  }
  return { date: today, step: "wrongbook", hands: 0, profitBb: 0 };
}

function isStep(value: unknown): value is DailyStep {
  return value === "wrongbook" || value === "leaks" || value === "hands" || value === "summary";
}

function clampHands(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(500, Math.floor(value))) : 0;
}

function clampProfit(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function saveProgress(progress: DailyProgress): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // 无法持久化时仍保留当前会话进度。
  }
}

interface DailyScreenProps {
  onExit: () => void;
  onOpenSettings: () => void;
}

export function DailyScreen({ onExit, onOpenSettings }: DailyScreenProps): ReactNode {
  const targetHands = dailyTargetHands();
  const [progress, setProgress] = useState<DailyProgress>(readDailyProgress);
  const [controller, setController] = useState<GameController | null>(null);
  const [sessionStartHands, setSessionStartHands] = useState(progress.hands);
  const [stepSpots, setStepSpots] = useState<TrainingSpot[] | null>(null);
  const [stepMessage, setStepMessage] = useState<string | null>(null);
  const finishingHands = useRef(false);

  useEffect(() => {
    let alive = true;
    setStepSpots(null);
    setStepMessage(null);
    if (progress.step === "wrongbook") {
      void dueSpots(Date.now(), 10).then((spots) => {
        if (!alive) return;
        setStepSpots(spots);
        if (spots.length === 0) setStepMessage(tr("No mistakes due for review today. This step will be skipped.", "今天没有到期错题，这一步会跳过。"));
      }).catch(() => alive && setStepMessage(tr("Mistake Notebook is unavailable right now. This step will be skipped.", "错题本暂时不可用，这一步会跳过。")));
    } else if (progress.step === "leaks") {
      void listDecisionLogs().then(async (logs) => {
        if (!alive) return;
        const leaks = leakReport(logs, { top: 3 });
        const focusConceptIds = [...new Set(leaks.flatMap((row) => row.conceptIds ?? [row.conceptId]))];
        const origins = leaks.map(({ conceptId }) => {
          if (conceptId.startsWith("river")) return "river";
          if (conceptId === "turn") return "turn";
          return conceptId.startsWith("flop") ? "flop" : "preflop";
        });
        const spots = await generateSpots({ count: 20, rng: cryptoRng(), focusConceptIds, origins });
        if (!alive) return;
        setStepSpots(spots);
        if (leaks.length === 0) setStepMessage(tr("No leak data yet, so this is a baseline set.", "还没有漏洞数据，先做一组摸底题。"));
      }).catch(() => alive && setStepMessage(tr("Leak data is unavailable right now. This step will be skipped.", "漏洞数据暂时不可用，这一步会跳过。")));
    }
    return () => { alive = false; };
  }, [progress.step]);

  const updateProgress = (next: DailyProgress): void => {
    setProgress(next);
    saveProgress(next);
  };

  const leaveTable = (): void => {
    const view = controller?.getSnapshot();
    if (view) {
      updateProgress({
        date: todayKey(),
        step: "hands",
        hands: Math.min(targetHands, sessionStartHands + view.handsPlayed),
        profitBb: progress.profitBb + (view.sessionProfitBb ?? 0),
      });
    }
    controller?.stop();
    setController(null);
  };

  const startHands = (): void => {
    if (progress.step !== "hands" || controller) return;
    setSessionStartHands(progress.hands);
    const heroBot = dailyHeroBot();
    const next = new GameController({
      rng: cryptoRng(),
      speed: E2E ? "max" : "normal",
      bots: rosterBots(TRAINING_ROSTER),
      resetStacksEachHand: true,
      coachEnabled: !E2E,
      ...(dailyAutoplayEnabled()
        ? { autoplay: { hands: targetHands, ...(heroBot ? { bot: heroBot } : {}) } }
        : {}),
    });
    setController(next);
    next.start();
  };

  const view = useSyncExternalStore(
    controller?.subscribe ?? (() => () => undefined),
    controller?.getSnapshot ?? (() => EMPTY_VIEW),
    controller?.getSnapshot ?? (() => EMPTY_VIEW),
  );
  const completedHands = Math.min(targetHands, sessionStartHands + (controller ? view.handsPlayed : 0));

  useEffect(() => {
    if (progress.step !== "hands" || !controller) return;
    const hands = Math.min(targetHands, sessionStartHands + view.handsPlayed);
    if (hands !== progress.hands) {
      saveProgress({ date: todayKey(), step: "hands", hands, profitBb: progress.profitBb });
    }
    if (hands >= targetHands && !finishingHands.current) {
      finishingHands.current = true;
      void controller.waitForTrainingRecords().finally(() => {
        controller.stop();
        setController(null);
        updateProgress({ date: todayKey(), step: "summary", hands: targetHands, profitBb: progress.profitBb + (view.sessionProfitBb ?? 0) });
        finishingHands.current = false;
      });
    }
  }, [controller, progress.hands, progress.step, sessionStartHands, targetHands, view.handsPlayed]);

  useEffect(() => () => controller?.stop(), [controller]);

  const steps = <DailySteps step={progress.step} />;
  const spotStep = (progress.step === "wrongbook" || progress.step === "leaks") && stepSpots && stepSpots.length > 0;

  if (controller) {
    return (
      <div className="contents" data-testid="daily-table-shell">
        <TableScreen
          controller={controller}
          speed="normal"
          onExit={leaveTable}
          onOpenSettings={onOpenSettings}
          title={tr("Daily Challenge · Table", "今日实战")}
          progress={<span className="bar-chip" data-testid="daily-hands-progress">{tr(`${completedHands}/${targetHands} hands`, `${completedHands}/${targetHands} 手`)}</span>}
        />
      </div>
    );
  }

  if (spotStep) {
    const isWrongbook = progress.step === "wrongbook";
    return (
      <div className="contents" data-testid="daily-screen" data-step={progress.step}>
        <div className="contents" data-testid={isWrongbook ? "daily-wrongbook" : "daily-leaks"}>
          <SpotTrainer
            key={progress.step}
            spots={stepSpots}
            title={tr("Daily GTO Challenge", "今日训练")}
            onExit={onExit}
            barExtra={
              <>
                {steps}
                {!isWrongbook && stepMessage ? <span className="bar-chip" data-testid="daily-leaks-note" title={stepMessage}>{tr("Baseline", "摸底题")}</span> : null}
                <button type="button" className="bar-chip" data-testid="daily-skip" onClick={() => updateProgress({ ...progress, step: isWrongbook ? "leaks" : "hands" })}>{tr("Skip", "跳过")}</button>
              </>
            }
            onDecision={(spot, advice, action) => { void recordDecision({ kind: "drill", spot, advice, action }); }}
            onFinish={() => updateProgress({ ...progress, step: isWrongbook ? "leaks" : "hands" })}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="scr" data-testid="daily-screen" data-step={progress.step}>
      <header className="bar">
        <button type="button" className="bar-back" data-testid="daily-exit" onClick={onExit}>← {tr("Home", "首页")}</button>
        <span className="bar-title">{tr("Daily GTO Challenge", "今日训练")}</span>
        {steps}
        <span className="bar-sp" />
        <ThemeToggle />
      </header>
      <main className="dl-main">
        {progress.step === "wrongbook" ? (
          <DailyPlaceholder
            title={tr("Review", "错题复习")}
            detail={stepMessage ?? tr("Loading today's due spots…", "正在取今天到期的错题…")}
            onNext={() => updateProgress({ ...progress, step: "leaks" })}
            testId="daily-wrongbook"
          />
        ) : null}
        {progress.step === "leaks" ? (
          <DailyPlaceholder
            title={tr("Leak drills", "漏洞快练")}
            detail={stepMessage ?? tr("Building 20 spots from your leaks…", "正在按你的漏洞出 20 题…")}
            onBack={() => updateProgress({ ...progress, step: "wrongbook" })}
            onNext={() => updateProgress({ ...progress, step: "hands" })}
            testId="daily-leaks"
          />
        ) : null}
        {progress.step === "hands" ? (
          <section className="dl-card" data-testid="daily-hands">
            <div className="dl-ring" style={{ ["--p" as string]: String(progress.hands / targetHands) }}>
              <b>{progress.hands}</b>
              <span>/ {targetHands} {tr("hands", "手")}</span>
            </div>
            <p className="dl-sub">{tr("Five GTO opponents; postflop is mostly heads-up.", "5 个 GTO 对手，翻后尽量单挑。")}</p>
            <button type="button" className="dl-go" data-testid="daily-start-hands" onClick={startHands}>
              {progress.hands > 0 ? tr("Continue hands", "继续实战") : tr("Start hands", "开始实战")}
            </button>
          </section>
        ) : null}
        {progress.step === "summary" ? <DailySummary onExit={onExit} profitBb={progress.profitBb} /> : null}
      </main>
    </div>
  );
}

function DailySteps({ step }: { step: DailyStep }): ReactNode {
  const at = stepIndex(step);
  return (
    <ol className="dl-steps" aria-label={tr("Daily challenge progress", "今日训练进度")}>
      {STEPS.map((item, index) => (
        <li key={item.id} className={index === at ? "is-on" : index < at ? "is-done" : ""} title={`${item.label} · ${item.detail}`}>
          <i>{index < at ? "✓" : index + 1}</i>
          <span>{item.label}</span>
        </li>
      ))}
    </ol>
  );
}

function DailyPlaceholder({
  title,
  detail,
  onBack,
  onNext,
  testId,
}: {
  title: string;
  detail: string;
  onBack?: () => void;
  onNext: () => void;
  testId: string;
}): ReactNode {
  return (
    <section className="dl-card" data-testid={testId}>
      <h2>{title}</h2>
      <p className="dl-sub">{detail}</p>
      <div className="dl-actions">
        {onBack ? <button type="button" className="ap-chip" data-testid="daily-back" onClick={onBack}>{tr("Back", "上一步")}</button> : null}
        <button type="button" className="ap-chip is-on" data-testid="daily-skip" onClick={onNext}>{tr("Skip →", "跳过 →")}</button>
      </div>
    </section>
  );
}

export interface DailyLogSummary {
  decisions: number;
  mistakes: number;
  evKnown: boolean;
  loss: number;
  avg: number | null;
  comparison: string;
}

export function summarizeDailyLogs(
  logs: readonly DecisionLog[],
  dayStartMs: number,
  weekStartMs: number,
): DailyLogSummary {
  const isTrustedGraded = (log: DecisionLog): boolean =>
    log.grade !== "ungraded" && (log.source === "L1" || log.source === "L2" || log.source === "L3");
  const trusted = logs.filter((log) => log.at >= dayStartMs && isTrustedGraded(log));
  const previous = logs.filter((log) => log.at >= weekStartMs && log.at < dayStartMs && isTrustedGraded(log));
  const hasEv = (log: DecisionLog): log is DecisionLog & { evLossBb: number } =>
    log.evLossBb !== null && Number.isFinite(log.evLossBb);
  const evKnown = trusted.length > 0 && trusted.every(hasEv);
  const prevEvKnown = previous.length > 0 && previous.every(hasEv);
  const loss = evKnown ? trusted.reduce((sum, log) => sum + Math.max(0, log.evLossBb!), 0) : 0;
  const previousLoss = prevEvKnown ? previous.reduce((sum, log) => sum + Math.max(0, log.evLossBb!), 0) : 0;
  const avg = evKnown ? loss / trusted.length : null;
  const previousAvg = prevEvKnown ? previousLoss / previous.length : null;
  const mistakes = trusted.filter((log) => log.grade === "mistake" || log.grade === "blunder").length;
  const comparison =
    avg === null || previousAvg === null
      ? "—"
      : `${avg <= previousAvg ? "↓" : "↑"} ${Math.abs(avg - previousAvg).toFixed(2)}bb`;
  return { decisions: trusted.length, mistakes, evKnown, loss, avg, comparison };
}

function DailySummary({ onExit, profitBb }: { onExit: () => void; profitBb: number }): ReactNode {
  const [metrics, setMetrics] = useState<(DailyLogSummary & { leak: string; due: number }) | null>(null);

  useEffect(() => {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const weekStart = start.getTime() - 7 * 86_400_000;
    const tomorrowStart = start.getTime() + 86_400_000;
    const tomorrowEnd = tomorrowStart + 86_400_000;
    void Promise.all([listDecisionLogs(), upcomingSpots(tomorrowStart, tomorrowEnd, 10)]).then(([logs, tomorrow]) => {
      const trusted = logs.filter(
        (log) =>
          log.at >= start.getTime() &&
          log.grade !== "ungraded" &&
          (log.source === "L1" || log.source === "L2" || log.source === "L3"),
      );
      const summary = summarizeDailyLogs(logs, start.getTime(), weekStart);
      const leaks = leakReport(trusted, { now: Date.now(), top: 1 });
      setMetrics({ ...summary, leak: leaks[0]?.name ?? "—", due: tomorrow.length });
    }).catch(() => setMetrics({ decisions: 0, mistakes: 0, evKnown: false, loss: 0, avg: null, comparison: "—", leak: "—", due: 0 }));
  }, []);
  const value = metrics ?? { decisions: 0, mistakes: 0, evKnown: false, loss: 0, avg: null, comparison: "…", leak: "…", due: 0 };
  const mistakeLabel = tr(
    `${value.mistakes} ${value.mistakes === 1 ? "mistake" : "mistakes"}`,
    `${value.mistakes} 次失误`,
  );
  return (
    <section className="dl-card dl-summary" data-testid="daily-summary">
      <h2>{tr("Today's challenge is done", "今天练完了")}</h2>
      <dl className="dl-grid">
        <div><dt>{tr("Decisions", "决策")}</dt><dd data-testid="daily-decisions">{value.decisions}</dd></div>
        <div>
          <dt>{tr("EV lost", "共少赚")}</dt>
          <dd data-testid="daily-loss">
            {value.evKnown ? (
              <>{value.loss.toFixed(2)}<small>bb</small></>
            ) : value.decisions > 0 ? (
              <>{tr("EV n/a", "EV 未知")} · {mistakeLabel}</>
            ) : "—"}
          </dd>
        </div>
        <div><dt>{tr("Per decision", "每个决策")}</dt><dd data-testid="daily-loss-per-decision">{value.avg !== null ? <>{value.avg.toFixed(2)}<small>bb</small></> : "—"}</dd></div>
        <div><dt>{tr("vs prior 7 days", "比前 7 天")}</dt><dd data-testid="daily-seven-day">{value.comparison}</dd></div>
        <div><dt>{tr("Table result", "实战输赢")}</dt><dd data-testid="daily-session-profit" className={profitBb > 0 ? "is-up" : profitBb < 0 ? "is-down" : ""}>{profitBb >= 0 ? "+" : "−"}{Math.abs(profitBb).toFixed(2)}<small>bb</small></dd></div>
        <div><dt>{tr("Due tomorrow", "明天到期")}</dt><dd data-testid="daily-due">{value.due}<small>{tr(" spots", "题")}</small></dd></div>
        <div className="dl-wide"><dt>{tr("Biggest leak", "最该补的")}</dt><dd data-testid="daily-biggest-leak">{value.leak}</dd></div>
      </dl>
      <button type="button" className="dl-go" data-testid="daily-finish" onClick={onExit}>{tr("Back home", "回首页")}</button>
    </section>
  );
}

function stepIndex(step: DailyStep): number {
  return STEPS.findIndex((item) => item.id === step);
}

const EMPTY_VIEW = {} as GameView;
