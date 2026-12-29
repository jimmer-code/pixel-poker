// 学习模式入口：训练场 / 错题本 / 扑克手册 / 我的能力。
// App 只渲染 <LearnScreen onExit />，这一层负责加载进度、分发事件、切页和布局。
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cryptoRng, seededRng, type Rng } from "@pp/evaluator";
import type { GradeResult } from "@pp/drills";
import {
  dueItems,
  qualityOfDrill,
  recordDrillResult,
  review,
  setAssistOverride,
  type AssistTier,
  type ProgressState,
  type WrongItem,
} from "@pp/progress";
import { makeContext } from "./curriculum";
import { loadLearnMeta, loadProgressState, saveLearnMeta, saveProgressState } from "./storage";
import { Arena } from "./drills/Arena";
import { conceptsOfDrill } from "./drills/session";
import type { LiveDrill, LearnMeta, LearnTab, Mode } from "./types";
import { LeakRadar } from "../training/LeakRadar";
import { Wrongbook, type ReviewOutcome } from "./Wrongbook";
import { Handbook } from "./handbook/Handbook";
import { openHandbook, type HandbookLocation } from "./handbook/data";
import { Ability } from "./Ability";
import { HowProvider } from "./components/How";
import { useLayout } from "./useLayout";
import { tr } from "../i18n";
import { ThemeToggle } from "../ui/ThemeToggle";
import { useLicense } from "../pro/license";
import { ProLock } from "../pro/ProLock";
import "./learn.css";

export interface LearnScreenProps {
  onExit: () => void;
  initialTab?: LearnTab;
  onReplayMistakes: () => void;
  onPracticeSpots?: (spotIds: string[]) => void;
}

const E2E = import.meta.env.VITE_E2E === "1";

/** 只在 VITE_E2E=1 时认 ?seed=；生产构建里 import.meta.env.VITE_E2E 为空，固定种子无效。 */
function readSeed(): number | null {
  if (!E2E) return null;
  try {
    const raw = new URLSearchParams(window.location.search).get("seed");
    if (raw === null || raw.trim() === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.floor(n) : null;
  } catch {
    return null;
  }
}

const TABS: { id: LearnTab; label: string; icon: string }[] = [
  { id: "arena", label: tr("Drill Arena", "训练场"), icon: "◆" },
  { id: "wrongbook", label: tr("Mistake Notebook", "错题本"), icon: "✎" },
  { id: "handbook", label: tr("Handbook", "扑克手册"), icon: "▤" },
  { id: "ability", label: tr("My Skills", "我的能力"), icon: "◉" },
];

export function LearnScreen({ onExit, initialTab = "arena", onReplayMistakes, onPracticeSpots }: LearnScreenProps): ReactNode {
  const layout = useLayout();
  const { pro } = useLicense();
  const [state, setState] = useState<ProgressState | null>(null);
  const [meta, setMeta] = useState<LearnMeta | null>(null);
  const [tab, setTab] = useState<LearnTab>(initialTab);
  const [volume, setVolume] = useState<number | null>(null);
  const [initialSection, setInitialSection] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const stateRef = useRef<ProgressState | null>(null);
  const metaRef = useRef<LearnMeta | null>(null);
  const seed = useMemo(readSeed, []);
  const rngRef = useRef<Rng>(seed !== null ? seededRng(seed) : cryptoRng());
  const hbTimer = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    void Promise.all([loadProgressState(), loadLearnMeta()])
      .then(([s, m]) => {
        if (!alive) return;
        stateRef.current = s;
        metaRef.current = m;
        setState(s);
        setMeta(m);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLoadError((err as Error).message);
        setState(null);
      });
    return () => {
      alive = false;
      if (hbTimer.current !== null) window.clearTimeout(hbTimer.current);
    };
  }, []);

  const ctx = useMemo(() => (state ? makeContext() : null), [state]);

  const commit = useCallback((next: ProgressState) => {
    stateRef.current = next;
    setState(next);
    void saveProgressState(next);
  }, []);

  const changeMode = useCallback((mode: Mode) => {
    setMeta((prev) => {
      const next: LearnMeta = { ...(prev ?? { mode, handbook: {} }), mode };
      metaRef.current = next;
      void saveLearnMeta(next);
      return next;
    });
  }, []);

  const handleResult = useCallback(
    (live: LiveDrill, result: GradeResult) => {
      const cur = stateRef.current;
      if (!cur) return;
      const now = Date.now();
      const next = recordDrillResult(
        cur,
        {
          at: now,
          correct: result.correct,
          score: result.score / 100,
          conceptIds: conceptsOfDrill(live.drill),
          drillId: live.id,
        },
        makeContext(now),
      );
      commit(next);
    },
    [commit],
  );

  const handleReview = useCallback(
    (item: WrongItem, live: LiveDrill, result: GradeResult): ReviewOutcome | null => {
      const cur = stateRef.current;
      if (!cur) return null;
      const now = Date.now();
      let next = recordDrillResult(
        cur,
        {
          at: now,
          correct: result.correct,
          score: result.score / 100,
          conceptIds: conceptsOfDrill(live.drill),
          drillId: live.id,
        },
        makeContext(now),
      );
      next = review(next, item.id, qualityOfDrill(result.correct, result.score / 100), now);
      commit(next);
      const updated = next.wrongbook.items.find((i) => i.id === item.id);
      return updated
        ? { dueAt: updated.dueAt, intervalDays: updated.intervalDays, ef: updated.ef, reps: updated.reps }
        : null;
    },
    [commit],
  );

  const handleSetAssist = useCallback(
    (conceptId: string, tier: AssistTier | null) => {
      const cur = stateRef.current;
      if (!cur) return;
      commit(setAssistOverride(cur, conceptId, tier));
    },
    [commit],
  );

  const flushMeta = useCallback(() => {
    if (metaRef.current) void saveLearnMeta(metaRef.current);
  }, []);

  const handleHandbookProgress = useCallback((no: number, sectionId: string, scrollTop: number) => {
    setMeta((prev) => {
      const base = prev ?? { mode: "simple" as Mode, handbook: {} };
      const next: LearnMeta = {
        ...base,
        handbook: {
          ...base.handbook,
          [String(no)]: { sectionId, scrollTop, at: Date.now() },
        },
      };
      metaRef.current = next;
      if (hbTimer.current !== null) window.clearTimeout(hbTimer.current);
      hbTimer.current = window.setTimeout(() => {
        void saveLearnMeta(next);
      }, 180);
      return next;
    });
  }, []);

  // 切页 / 关页时把防抖中的阅读位置立即落库，避免刷新丢最后一段。
  useEffect(() => {
    window.addEventListener("pagehide", flushMeta);
    return () => {
      window.removeEventListener("pagehide", flushMeta);
      flushMeta();
    };
  }, [flushMeta]);

  // openHandbook(term) 的挂载点：HUD / 点评卡以后直接调用，学习页切过去并滚到目标节。
  useEffect(() => {
    const onOpen = (event: Event): void => {
      const loc = (event as CustomEvent<HandbookLocation>).detail;
      if (!loc || typeof loc.volume !== "number") return;
      setTab("handbook");
      setVolume(loc.volume);
      setInitialSection(loc.sectionId);
    };
    window.addEventListener("pp:open-handbook", onOpen);
    // Playwright 专用：生产构建里 E2E=false，不挂这个钩子。
    const w = window as Window & { __ppOpenHandbook?: typeof openHandbook };
    if (E2E) w.__ppOpenHandbook = openHandbook;
    return () => {
      window.removeEventListener("pp:open-handbook", onOpen);
      if (E2E) delete w.__ppOpenHandbook;
    };
  }, []);

  const due = state ? dueItems(state, Date.now()).length : 0;

  const exit = (): void => {
    if (metaRef.current) void saveLearnMeta(metaRef.current);
    if (stateRef.current) void saveProgressState(stateRef.current);
    onExit();
  };

  if (loadError) {
    return (
      <div className="learn-screen" data-testid="learn-screen" data-layout={layout}>
        <div className="learn-card">
          <h2 className="learn-h2">{tr("Couldn't load your study progress", "学习模式加载失败")}</h2>
          <p className="learn-error">{loadError}</p>
          <button type="button" className="learn-btn" onClick={exit}>
            {tr("Back to home", "返回主菜单")}
          </button>
        </div>
      </div>
    );
  }

  if (!state || !meta || !ctx) {
    return (
      <div className="learn-screen" data-testid="learn-screen" data-layout={layout} data-loading="true">
        <div className="learn-loading" data-testid="learn-loading">
          {tr("Loading progress…", "正在读取进度…")}
        </div>
      </div>
    );
  }

  return (
    <HowProvider>
      <div
        className="learn-screen"
        data-testid="learn-screen"
        data-layout={layout}
        data-mode={meta.mode}
        data-tab={tab}
        data-e2e={E2E ? "1" : "0"}
        data-seed-applied={E2E && seed !== null ? "true" : "false"}
      >
        <header className="learn-top">
          <div className="learn-brand">
            <span className="learn-brand-mark" aria-hidden="true">
              ♠
            </span>
            <div>
              <b>{tr("Study Camp", "扑克训练营")}</b>
              <small>{tr("Drills · Mistakes · Handbook · Skills", "训练场 · 错题本 · 手册 · 我的能力")}</small>
            </div>
          </div>
          <div className="learn-top-right">
            <div className="learn-mode" role="group" aria-label={tr("Explanation style", "表达模式")}>
              <button
                type="button"
                data-testid="mode-simple"
                className={`learn-mode-btn${meta.mode === "simple" ? " on" : ""}`}
                onClick={() => changeMode("simple")}
              >
                {tr("Simple", "简明")}
              </button>
              <button
                type="button"
                data-testid="mode-pro"
                className={`learn-mode-btn${meta.mode === "pro" ? " on" : ""}`}
                onClick={() => changeMode("pro")}
              >
                {tr("Pro", "专业")}
              </button>
            </div>
            <button type="button" className="learn-btn learn-btn-sm" data-testid="learn-exit" onClick={exit}>
              {tr("Back", "返回")}
            </button>
            <ThemeToggle />
          </div>
        </header>

        <div className="learn-shell">
          <nav className="learn-rail" aria-label={tr("Study Camp sections", "学习模式导航")}>
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`learn-tab${tab === t.id ? " on" : ""}`}
                data-testid={`tab-${t.id}`}
                onClick={() => {
                  flushMeta();
                  setTab(t.id);
                  if (t.id === "handbook") {
                    setVolume(null);
                    setInitialSection(null);
                  }
                }}
              >
                <span className="learn-tab-icon" aria-hidden="true">
                  {t.icon}
                </span>
                <span>{t.label}</span>
                {t.id === "wrongbook" && due > 0 ? (
                  <span className="learn-badge-count" data-testid="wrong-badge">
                    {due}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>

          <main className="learn-main">
            {tab === "wrongbook" || tab === "ability" ? <LeakRadar onReplay={onReplayMistakes} /> : null}
            {tab === "arena" ? (
              <Arena state={state} ctx={ctx} mode={meta.mode} rng={rngRef.current} e2e={E2E && seed !== null} onResult={handleResult} />
            ) : null}
            {tab === "wrongbook" && !pro ? (
              <Wrongbook state={state} mode={meta.mode} e2e={E2E && seed !== null} onReview={handleReview} preview={3} />
            ) : null}
            {tab === "wrongbook" && !pro ? (
              <ProLock
                testId="wrongbook-lock"
                title={tr("Spaced review is part of Pro", "Pro 支持间隔复习")}
                detail={tr(
                  `Every spot you miss is saved here${due > 0 ? ` (${due} due now)` : ""}. Pro schedules spaced reviews so each mistake comes back until you get it right.`,
                  `你做错的局面都保存在这里${due > 0 ? `（现在有 ${due} 题到期）` : ""}。Pro 按间隔复习安排重练，直到你做对为止。`,
                )}
              />
            ) : null}
            {tab === "wrongbook" && pro ? (
              <Wrongbook state={state} mode={meta.mode} e2e={E2E && seed !== null} onReview={handleReview} onPracticeSpots={onPracticeSpots} />
            ) : null}
            {tab === "handbook" ? (
              <Handbook
                meta={meta}
                volume={volume}
                initialSection={initialSection}
                onOpenVolume={(no) => {
                  setVolume(no);
                  setInitialSection(null);
                }}
                onProgress={handleHandbookProgress}
              />
            ) : null}
            {tab === "ability" ? <Ability state={state} ctx={ctx} onSetAssist={handleSetAssist} /> : null}
          </main>
        </div>
      </div>
    </HowProvider>
  );
}

export { openHandbook };
export type { HandbookLocation };
