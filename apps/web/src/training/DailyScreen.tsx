import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { cryptoRng } from "@pp/evaluator";
import { GameController, type GameView } from "../game/controller";
import { rosterBots } from "../game/roster";
import { loadTableRoster } from "../settings";
import { TableScreen } from "../ui/TableScreen";

type DailyStep = "wrongbook" | "leaks" | "hands" | "summary";

interface DailyProgress {
  date: string;
  step: DailyStep;
  hands: number;
}

const STORAGE_KEY = "pixel-poker.daily-training";
const E2E = import.meta.env.VITE_E2E === "1";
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
        return { date: today, step: parsed.step, hands: clampHands(parsed.hands) };
      }
    }
  } catch {
    // 隐私模式或旧数据损坏时从今天的第一步开始。
  }
  return { date: today, step: "wrongbook", hands: 0 };
}

function isStep(value: unknown): value is DailyStep {
  return value === "wrongbook" || value === "leaks" || value === "hands" || value === "summary";
}

function clampHands(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(30, Math.floor(value))) : 0;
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
  const [progress, setProgress] = useState<DailyProgress>(readProgress);
  const [controller, setController] = useState<GameController | null>(null);
  const [sessionStartHands, setSessionStartHands] = useState(progress.hands);

  const updateProgress = (next: DailyProgress): void => {
    setProgress(next);
    saveProgress(next);
  };

  const leaveTable = (): void => {
    const view = controller?.getSnapshot();
    if (view) {
      updateProgress({ date: todayKey(), step: "hands", hands: Math.min(30, sessionStartHands + view.handsPlayed) });
    }
    controller?.stop();
    setController(null);
  };

  const startHands = (): void => {
    if (progress.step !== "hands" || controller) return;
    setSessionStartHands(progress.hands);
    const next = new GameController({
      rng: cryptoRng(),
      speed: E2E ? "max" : "normal",
      bots: rosterBots(loadTableRoster()),
      coachEnabled: !E2E,
    });
    setController(next);
    next.start();
  };

  const view = useSyncExternalStore(
    controller?.subscribe ?? (() => () => undefined),
    controller?.getSnapshot ?? (() => EMPTY_VIEW),
    controller?.getSnapshot ?? (() => EMPTY_VIEW),
  );
  const completedHands = Math.min(30, sessionStartHands + (controller ? view.handsPlayed : 0));

  useEffect(() => {
    if (progress.step !== "hands" || !controller) return;
    const hands = Math.min(30, sessionStartHands + view.handsPlayed);
    if (hands !== progress.hands) {
      saveProgress({ date: todayKey(), step: "hands", hands });
    }
    if (hands >= 30) {
      controller.stop();
      setController(null);
      updateProgress({ date: todayKey(), step: "summary", hands: 30 });
    }
  }, [controller, progress.hands, progress.step, sessionStartHands, view.handsPlayed]);

  useEffect(() => () => controller?.stop(), [controller]);

  if (controller) {
    return (
      <div className="daily-table-shell" data-testid="daily-table-shell">
        <div className="daily-table-progress">
          <button type="button" className="btn btn-ghost" data-testid="daily-table-exit" onClick={leaveTable}>
            ← 今日训练
          </button>
          <span>实战 {completedHands}/30 手</span>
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

        {progress.step === "wrongbook" ? (
          <DailyPlaceholder
            title="先把旧错题复习一遍"
            detail="最多 10 题，优先处理今天到期的题目。"
            marker="T-35 合并后接入错题本"
            onNext={() => updateProgress({ ...progress, step: "leaks" })}
            testId="daily-wrongbook"
          />
        ) : null}
        {progress.step === "leaks" ? (
          <DailyPlaceholder
            title="然后练最明显的漏洞"
            detail="20 题，题目会根据你的漏洞报告自动挑选。"
            marker="T-35/T-36 合并后接入"
            onBack={() => updateProgress({ ...progress, step: "wrongbook" })}
            onNext={() => updateProgress({ ...progress, step: "hands" })}
            testId="daily-leaks"
          />
        ) : null}
        {progress.step === "hands" ? (
          <section className="daily-card daily-hands-card" data-testid="daily-hands">
            <span className="daily-kicker">第 3 步 · 实战</span>
            <h1>打 30 手，把刚练的概念用出来</h1>
            <p>每个决策都会继续走现有的自由桌教练流程。中途退出后，今天的手数会保存在本机。</p>
            <div className="daily-hands-count"><b>{progress.hands}</b><span>/ 30 手已完成</span></div>
            <button type="button" className="btn btn-primary" data-testid="daily-start-hands" onClick={startHands}>
              继续实战
            </button>
            <small className="daily-placeholder">GameController 已接入；点评与损失统计将在 T-35 合并后接入。</small>
          </section>
        ) : null}
        {progress.step === "summary" ? <DailySummary onExit={onExit} /> : null}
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
      <span className="daily-kicker">占位步骤</span>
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

function DailySummary({ onExit }: { onExit: () => void }): ReactNode {
  return (
    <section className="daily-card daily-summary" data-testid="daily-summary">
      <span className="daily-kicker">今天完成</span>
      <h1>训练小结</h1>
      <p>这一轮的统计会从决策日志中自动汇总。</p>
      <dl className="daily-summary-grid">
        <div><dt>决策数</dt><dd data-testid="daily-decisions">待 T-35 接入</dd></div>
        <div><dt>总亏损</dt><dd data-testid="daily-loss">待 T-35 接入</dd></div>
        <div><dt>每决策平均亏损</dt><dd data-testid="daily-loss-per-decision">待 T-35 接入</dd></div>
        <div><dt>近 7 天对比</dt><dd data-testid="daily-seven-day">待 T-35 接入</dd></div>
        <div className="daily-summary-wide"><dt>最大的一个漏洞</dt><dd data-testid="daily-biggest-leak">待 T-35/T-36 接入</dd></div>
      </dl>
      <button type="button" className="btn btn-primary" data-testid="daily-finish" onClick={onExit}>回到首页</button>
    </section>
  );
}

function stepIndex(step: DailyStep): number {
  return STEPS.findIndex((item) => item.id === step);
}

const EMPTY_VIEW = {} as GameView;
