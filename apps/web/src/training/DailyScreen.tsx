import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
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

type DailyStep = "wrongbook" | "leaks" | "hands" | "summary";

interface DailyProgress {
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
    ? createGtoBot({ advisor: browserGtoAdvisor(), name: "自动 GTO" })
    : undefined;
}
const TRAINING_ROSTER: TableRoster = {
  mode: "custom",
  seats: ["gto", "gto", "gto", "gto", "gto"],
  difficulty: "normal",
};
const STEPS: readonly { id: DailyStep; label: string; detail: string }[] = [
  { id: "wrongbook", label: "错题复习", detail: "最多 10 题" },
  { id: "leaks", label: "漏洞快练", detail: "20 题" },
  { id: "hands", label: "实战", detail: "30 手" },
  { id: "summary", label: "小结", detail: "今天的结果" },
];

function todayKey(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function readProgress(): DailyProgress {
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
  const [progress, setProgress] = useState<DailyProgress>(readProgress);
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
        if (spots.length === 0) setStepMessage("今天没有到期错题，这一步会跳过。");
      }).catch(() => alive && setStepMessage("错题本暂时不可用，这一步会跳过。"));
    } else if (progress.step === "leaks") {
      void listDecisionLogs().then(async (logs) => {
        if (!alive) return;
        const leaks = leakReport(logs, { top: 3 });
        const focusConceptIds = [...new Set(leaks.flatMap((row) => row.conceptIds ?? [row.conceptId]))];
        const spots = await generateSpots({ count: 20, rng: cryptoRng(), focusConceptIds, origins: ["preflop", "flop"] });
        if (!alive) return;
        setStepSpots(spots);
        if (leaks.length === 0) setStepMessage("还没有漏洞数据，先做一组摸底题。");
      }).catch(() => alive && setStepMessage("漏洞数据暂时不可用，这一步会跳过。"));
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

  if (controller) {
    return (
      <div className="daily-table-shell" data-testid="daily-table-shell">
        <div className="daily-table-progress">
          <button type="button" className="btn btn-ghost" data-testid="daily-table-exit" onClick={leaveTable}>
            ← 今日训练
          </button>
          <span>实战 {completedHands}/{targetHands} 手</span>
        </div>
        <TableScreen controller={controller} speed="normal" onExit={leaveTable} onOpenSettings={onOpenSettings} />
      </div>
    );
  }

  return (
    <div className="daily-screen" data-testid="daily-screen" data-step={progress.step}>
      <header className="daily-top">
        <button type="button" className="btn btn-ghost" data-testid="daily-exit" onClick={onExit}>
          ← 菜单
        </button>
        <div>
          <b>今天练 15 分钟</b>
          <small>完成一轮，下一轮继续从最该练的地方开始</small>
        </div>
        <span className="daily-date">{progress.date}</span>
      </header>

      <main className="daily-main">
        <ol className="daily-steps" aria-label="今日训练进度">
          {STEPS.map((step, index) => {
            const active = step.id === progress.step;
            const done = stepIndex(progress.step) > index;
            return (
              <li key={step.id} className={active ? "active" : done ? "done" : ""}>
                <span className="daily-step-number">{done ? "✓" : index + 1}</span>
                <span><b>{step.label}</b><small>{step.detail}</small></span>
              </li>
            );
          })}
        </ol>

        <div className="daily-progress-track" aria-label="今日训练进度条">
          <i style={{ width: `${(stepIndex(progress.step) / (STEPS.length - 1)) * 100}%` }} />
        </div>

        {progress.step === "wrongbook" && stepSpots && stepSpots.length > 0 ? (
          <section className="daily-card daily-training-step" data-testid="daily-wrongbook">
            <SpotTrainer
              spots={stepSpots}
              title="错题复习"
              onDecision={(spot, advice, action) => { void recordDecision({ kind: "drill", spot, advice, action }); }}
              onFinish={() => updateProgress({ ...progress, step: "leaks" })}
            />
          </section>
        ) : null}
        {progress.step === "wrongbook" && (!stepSpots || stepSpots.length === 0) ? (
          <DailyPlaceholder
            title="先把旧错题复习一遍"
            detail={stepMessage ?? "正在读取今天到期的错题…"}
            marker="今天没有到期错题，可以继续下一步。"
            onNext={() => updateProgress({ ...progress, step: "leaks" })}
            testId="daily-wrongbook"
          />
        ) : null}
        {progress.step === "leaks" && stepSpots && stepSpots.length > 0 ? (
          <section className="daily-card daily-training-step" data-testid="daily-leaks">
            <p className="daily-step-note">漏洞快练 · 20 题</p>
            {stepMessage ? <p className="daily-step-note" data-testid="daily-leaks-note">{stepMessage}</p> : null}
            <SpotTrainer
              spots={stepSpots}
              title="漏洞快练"
              onDecision={(spot, advice, action) => { void recordDecision({ kind: "drill", spot, advice, action }); }}
              onFinish={() => updateProgress({ ...progress, step: "hands" })}
            />
            {stepMessage ? <button type="button" className="btn daily-skip-step" data-testid="daily-skip" onClick={() => updateProgress({ ...progress, step: "hands" })}>跳过并继续</button> : null}
          </section>
        ) : null}
        {progress.step === "leaks" && (!stepSpots || stepSpots.length === 0) ? (
          <DailyPlaceholder
            title="然后练最明显的漏洞"
            detail={stepMessage ?? "正在整理漏洞并生成 20 题…"}
            marker="没有数据时会先做一组摸底题。"
            onBack={() => updateProgress({ ...progress, step: "wrongbook" })}
            onNext={() => updateProgress({ ...progress, step: "hands" })}
            testId="daily-leaks"
          />
        ) : null}
        {progress.step === "hands" ? (
          <section className="daily-card daily-hands-card" data-testid="daily-hands">
            <span className="daily-kicker">第 3 步 · 实战</span>
            <h1>打 {targetHands} 手，把刚练的概念用出来</h1>
            <p>每个决策都会写入训练日志；中途退出后，今天的手数会保存在本机。</p>
            <div className="daily-hands-count"><b>{progress.hands}</b><span>/ {targetHands} 手已完成</span></div>
            <button type="button" className="btn btn-primary" data-testid="daily-start-hands" onClick={startHands}>
              继续实战
            </button>
            <small className="daily-placeholder">训练桌：5 个 GTO 玩家，尽量把单挑翻后决策留给你。</small>
          </section>
        ) : null}
        {progress.step === "summary" ? <DailySummary onExit={onExit} profitBb={progress.profitBb} /> : null}
      </main>
    </div>
  );
}

function DailyPlaceholder({
  title,
  detail,
  marker,
  onBack,
  onNext,
  testId,
}: {
  title: string;
  detail: string;
  marker: string;
  onBack?: () => void;
  onNext: () => void;
  testId: string;
}): ReactNode {
  return (
    <section className="daily-card daily-placeholder-card" data-testid={testId}>
      <span className="daily-kicker">可以跳过</span>
      <h1>{title}</h1>
      <p>{detail}</p>
      <div className="daily-integration-note">{marker}</div>
      <div className="daily-card-actions">
        {onBack ? <button type="button" className="btn" data-testid="daily-back" onClick={onBack}>上一步</button> : null}
        <button type="button" className="btn btn-primary" data-testid="daily-skip" onClick={onNext}>跳过并继续</button>
      </div>
    </section>
  );
}

function DailySummary({ onExit, profitBb }: { onExit: () => void; profitBb: number }): ReactNode {
  const [metrics, setMetrics] = useState<{
    decisions: number;
    loss: number;
    avg: number;
    comparison: string;
    leak: string;
    due: number;
  } | null>(null);

  useEffect(() => {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const weekStart = start.getTime() - 7 * 86_400_000;
    const tomorrowStart = start.getTime() + 86_400_000;
    const tomorrowEnd = tomorrowStart + 86_400_000;
    void Promise.all([listDecisionLogs(), upcomingSpots(tomorrowStart, tomorrowEnd, 10)]).then(([logs, tomorrow]) => {
      const trusted = logs.filter((log) => log.at >= start.getTime() && log.source !== "L4" && (log.source === "L1" || log.source === "L2" || log.source === "L3"));
      const previous = logs.filter((log) => log.at >= weekStart && log.at < start.getTime() && log.source !== "L4" && (log.source === "L1" || log.source === "L2" || log.source === "L3"));
      const lossOf = (log: DecisionLog): number => log.evLossBb ?? (log.grade === "blunder" ? 1.5 : log.grade === "mistake" ? 0.5 : 0);
      const loss = trusted.reduce((sum, log) => sum + lossOf(log), 0);
      const previousLoss = previous.reduce((sum, log) => sum + lossOf(log), 0);
      const avg = trusted.length > 0 ? loss / trusted.length : 0;
      const previousAvg = previous.length > 0 ? previousLoss / previous.length : 0;
      const leaks = leakReport(trusted, { now: Date.now(), top: 1 });
      setMetrics({
        decisions: trusted.length,
        loss,
        avg,
        comparison: trusted.length === 0 || previous.length === 0 ? "数据积累后显示对比" : `${avg <= previousAvg ? "低于" : "高于"}上个 7 天窗口 ${Math.abs(avg - previousAvg).toFixed(2)}bb/决策`,
        leak: leaks[0]?.name ?? "暂无",
        due: tomorrow.length,
      });
    }).catch(() => setMetrics({ decisions: 0, loss: 0, avg: 0, comparison: "数据暂不可用", leak: "暂无漏洞数据", due: 0 }));
  }, []);
  const value = metrics ?? { decisions: 0, loss: 0, avg: 0, comparison: "正在汇总…", leak: "正在汇总…", due: 0 };
  return (
    <section className="daily-card daily-summary" data-testid="daily-summary">
      <span className="daily-kicker">今天完成</span>
      <h1>训练小结</h1>
      <p>这一轮的统计会从决策日志中自动汇总。</p>
      <dl className="daily-summary-grid">
        <div><dt>决策数</dt><dd data-testid="daily-decisions">{value.decisions}</dd></div>
        <div><dt>总亏损</dt><dd data-testid="daily-loss">{value.loss.toFixed(2)}bb</dd></div>
        <div><dt>实战盈亏</dt><dd data-testid="daily-session-profit">{profitBb >= 0 ? "+" : ""}{profitBb.toFixed(2)}bb</dd></div>
        <div><dt>每决策平均亏损</dt><dd data-testid="daily-loss-per-decision">{value.avg.toFixed(2)}bb</dd></div>
        <div><dt>近 7 天对比</dt><dd data-testid="daily-seven-day">{value.comparison}</dd></div>
        <div className="daily-summary-wide"><dt>最大的一个漏洞</dt><dd data-testid="daily-biggest-leak">{value.leak}</dd></div>
        <div className="daily-summary-wide"><dt>明天到期错题</dt><dd data-testid="daily-due">{value.due} 题</dd></div>
      </dl>
      <button type="button" className="btn btn-primary" data-testid="daily-finish" onClick={onExit}>回到首页</button>
    </section>
  );
}

function stepIndex(step: DailyStep): number {
  return STEPS.findIndex((item) => item.id === step);
}

const EMPTY_VIEW = {} as GameView;
