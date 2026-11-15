import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { GameController, GameView, Speed } from "../game/controller";
import { SPEED_LABELS } from "../game/controller";
import { layoutFor, type LayoutMode } from "../game/layout";
import { ActionBar } from "./ActionBar";
import { MiniCard } from "./MiniCard";
import { PokerCanvas } from "./PokerCanvas";
import { ResultPanel } from "./ResultPanel";
import { CoachPanel } from "../hud";
import { ProOverlay } from "../viz";
import {
  hasCoachFamiliarity,
  loadCoachAssist,
  loadCoachMode,
  saveCoachAssist,
  saveCoachFamiliarity,
  saveCoachMode,
  type AssistLevel,
  type CoachMode,
} from "../settings";

function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() =>
    layoutFor(window.innerWidth, window.innerHeight),
  );
  useEffect(() => {
    const update = (): void => setMode(layoutFor(window.innerWidth, window.innerHeight));
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, []);
  return mode;
}

interface Props {
  controller: GameController;
  speed: Speed;
  onSpeedChange?: (speed: Speed) => void;
  onExit: () => void;
  onOpenSettings: () => void;
}

export function TableScreen({ controller, speed, onSpeedChange, onExit, onOpenSettings }: Props) {
  const view = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const mode = useLayoutMode();
  const result = view.done ? null : view.result;
  const [coachMode, setCoachMode] = useState<CoachMode>(() => loadCoachMode() ?? "simple");
  const [assist, setAssist] = useState<AssistLevel>(() => loadCoachAssist());
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [proOpen, setProOpen] = useState(false);
  const [familiarityAsked, setFamiliarityAsked] = useState(() => hasCoachFamiliarity());
  const drawerPointerY = useRef<number | null>(null);

  useEffect(() => {
    controller.configureCoach({ mode: coachMode, assistLevel: assist, enabled: view.autoplayTarget === null });
  }, [assist, coachMode, controller, view.autoplayTarget]);

  useEffect(() => {
    const onAssistEvent = (event: Event): void => {
      const value = (event as CustomEvent<AssistLevel>).detail;
      if (value === "L1" || value === "L2" || value === "L3") setAssist(value);
    };
    const onModeEvent = (event: Event): void => {
      const value = (event as CustomEvent<CoachMode>).detail;
      if (value === "simple" || value === "pro") setCoachMode(value);
    };
    window.addEventListener("pixel-poker:coach-assist", onAssistEvent);
    window.addEventListener("pixel-poker:coach-mode", onModeEvent);
    return () => {
      window.removeEventListener("pixel-poker:coach-assist", onAssistEvent);
      window.removeEventListener("pixel-poker:coach-mode", onModeEvent);
    };
  }, []);

  const chooseCoachMode = (next: CoachMode): void => {
    setCoachMode(next);
    saveCoachMode(next);
    saveCoachFamiliarity();
    setFamiliarityAsked(true);
  };

  const chooseAssist = (next: AssistLevel): void => {
    setAssist(next);
    saveCoachAssist(next);
  };

  const onDrawerPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    drawerPointerY.current = event.clientY;
  };

  const onDrawerPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    const start = drawerPointerY.current;
    drawerPointerY.current = null;
    if (start === null) return;
    const delta = event.clientY - start;
    if (delta < -24) setDrawerExpanded(true);
    else if (delta > 24) setDrawerExpanded(false);
  };

  // 名字画在 Pixi 画布里，DOM 断言用 data-opponents 拿 5 个对手的座位名（T-21 e2e）。
  const opponentNames = view.seats
    .filter((seat) => !seat.isHero)
    .map((seat) => seat.name)
    .join("|");

  return (
    <div
      className="game-screen"
      data-layout={mode}
      data-autoplay={view.autoplayTarget !== null ? "true" : undefined}
      data-opponents={opponentNames}
    >
      <header className="topbar">
        <button type="button" className="btn btn-ghost" data-testid="back-menu" onClick={onExit}>
          ← 菜单
        </button>
        <div className="topbar-title">
          自由桌 <span className="blinds">盲注 {view.smallBlind}/{view.bigBlind}</span>
        </div>
        <div className="topbar-right">
          {view.autoplayTarget !== null && <AutoplayStatus view={view} />}
          <span className="hand-count" data-testid="hand-count">
            第 {view.handId} 手
          </span>
          <button
            type="button"
            className="speed-chip"
            data-testid="speed-chip"
            data-speed={speed}
            aria-label="切换动画速度"
            onClick={() => {
              const next: Speed = speed === "slow" ? "normal" : speed === "normal" ? "fast" : speed === "fast" ? "max" : "slow";
              onSpeedChange?.(next);
            }}
          >
            {SPEED_LABELS[speed]}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onOpenSettings}>
            设置
          </button>
        </div>
      </header>

      <main className="game-main" data-coach-expanded={drawerExpanded}>
        <div className="table-stage">
          <PokerCanvas view={view} mode={mode} speed={speed} />
        </div>

        {mode === "pc" && (
          <aside className={`coach-panel${result ? " has-result" : ""}`} data-testid="coach-panel">
            {!familiarityAsked ? <FamiliarityPrompt onChoose={chooseCoachMode} /> : null}
            {result ? <ResultPanel variant="sidebar" result={result} seats={view.seats} heroSeat={view.heroSeat} /> : null}
            {!result ? <CoachPanel view={view} mode={coachMode} assist={assist} onMode={chooseCoachMode} onAssist={chooseAssist} onOpenPro={() => setProOpen(true)} /> : null}
          </aside>
        )}
      </main>

      {mode !== "pc" && (
        <div
          className={mode === "tablet" ? "tablet-drawer" : "mobile-drawer"}
          data-testid="coach-drawer"
          data-expanded={drawerExpanded}
          onPointerDown={onDrawerPointerDown}
          onPointerUp={onDrawerPointerUp}
        >
          {mode === "mobile" && drawerExpanded ? <MobileHandSummary view={view} /> : null}
          <CoachPanel
            view={view}
            mode={coachMode}
            assist={assist}
            compact
            expanded={drawerExpanded}
            onExpand={() => setDrawerExpanded(true)}
            onCollapse={() => setDrawerExpanded(false)}
            onMode={chooseCoachMode}
            onAssist={chooseAssist}
            onOpenPro={() => setProOpen(true)}
          />
          {result && drawerExpanded ? <ResultPanel variant="drawer" result={result} seats={view.seats} heroSeat={view.heroSeat} /> : null}
        </div>
      )}

      <ActionBar view={view} mode={mode} onAction={(action) => controller.act(action)} />

      {view.needsRebuy && (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="dialog" data-testid="rebuy-dialog">
            <h3>筹码输光了</h3>
            <p>补码 {controller.rebuyStack} 继续自由桌，或回菜单重新开始。</p>
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={onExit}>
                返回菜单
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-testid="rebuy-button"
                onClick={() => controller.rebuy()}
              >
                补码 {controller.rebuyStack}
              </button>
            </div>
          </div>
        </div>
      )}

      {view.errors.length > 0 && (
        <div className="error-banner" data-testid="error-banner">
          错误 {view.errors.length}：{view.errors[view.errors.length - 1]}
        </div>
      )}

      {view.done && (
        <div className="done-banner" data-testid="done-banner">
          <div>
            <b>自动打完成</b>：{view.handsPlayed} 手 · 错误 {view.errors.length}
          </div>
          <button type="button" className="btn btn-primary" onClick={onExit}>
            返回菜单
          </button>
        </div>
      )}

      {proOpen && view.advice && view.coachObservation ? (
        <ProOverlay advice={view.advice} obs={view.coachObservation} mode={coachMode} layout={mode === "pc" ? "pc" : "mobile"} onClose={() => setProOpen(false)} />
      ) : null}
    </div>
  );
}

function MobileHandSummary({ view }: { view: GameView }) {
  const hero = view.seats.find((seat) => seat.isHero);
  const callAmount = view.legal?.callAmount ?? 0;
  return (
    <div className="hud-hand-summary" data-testid="hud-hand-summary">
      <div className="hud-hand-summary-cards">
        <div className="hud-hand-summary-group">
          <span className="hud-hand-summary-label">手牌</span>
          <span className="hud-hand-summary-card-row">
            {hero?.holeCards?.map((card) => <MiniCard key={card} card={card} />) ?? <span>—</span>}
          </span>
        </div>
        <div className="hud-hand-summary-group hud-hand-summary-group--board">
          <span className="hud-hand-summary-label">公共牌</span>
          <span className="hud-hand-summary-card-row">
            {view.board.length > 0 ? view.board.map((card) => <MiniCard key={card} card={card} />) : <span>—</span>}
          </span>
        </div>
      </div>
      <div className="hud-hand-summary-meta">
        <span>底池 <b>{view.pot}</b></span>
        <span>需跟注 <b>{callAmount}</b></span>
      </div>
    </div>
  );
}

function FamiliarityPrompt({ onChoose }: { onChoose: (mode: CoachMode) => void }) {
  return (
    <div className="coach-familiarity" data-testid="coach-familiarity">
      <b>你对 GTO 有多熟？</b>
      <span>用它来设置教练默认展开层级</span>
      <div>
        <button type="button" onClick={() => onChoose("simple")}>没听过</button>
        <button type="button" onClick={() => onChoose("simple")}>知道一些</button>
        <button type="button" onClick={() => onChoose("pro")}>用过求解器</button>
      </div>
    </div>
  );
}

function CoachPlaceholder() {
  return (
    <div className="coach-placeholder" data-testid="coach-placeholder">
      <div className="skeleton skeleton-line" />
      <div className="skeleton skeleton-line short" />
      <div className="skeleton skeleton-block" />
      <div className="skeleton skeleton-line short" />
      <div className="skeleton skeleton-block small" />
      <p>HUD 教学面板不在本任务范围内，右侧先留空位。</p>
    </div>
  );
}

function AutoplayStatus({ view }: { view: GameView }) {
  const target = view.autoplayTarget ?? 0;
  return (
    <div
      className={`autoplay-status${view.done ? " done" : ""}`}
      data-testid="autoplay-status"
      data-hands={view.handsPlayed}
      data-errors={view.errors.length}
      data-done={view.done}
      data-target={target}
    >
      <b>{view.done ? "自动打完成" : "自动打"}</b>
      <span>
        {view.handsPlayed}/{target} 手
      </span>
      <span>错误 {view.errors.length}</span>
    </div>
  );
}
