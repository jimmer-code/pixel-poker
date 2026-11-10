import { useEffect, useState, useSyncExternalStore } from "react";
import type { GameController, GameView, Speed } from "../game/controller";
import { SPEED_LABELS } from "../game/controller";
import { layoutFor, type LayoutMode } from "../game/layout";
import { ActionBar } from "./ActionBar";
import { PokerCanvas } from "./PokerCanvas";
import { ResultPanel } from "./ResultPanel";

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
  onExit: () => void;
  onOpenSettings: () => void;
}

export function TableScreen({ controller, speed, onExit, onOpenSettings }: Props) {
  const view = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const mode = useLayoutMode();
  const result = view.done ? null : view.result;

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
          <span className="speed-chip" data-testid="speed-chip">
            {SPEED_LABELS[speed]}
          </span>
          <button type="button" className="btn btn-ghost" onClick={onOpenSettings}>
            设置
          </button>
        </div>
      </header>

      <main className="game-main">
        <div className="table-stage">
          <PokerCanvas view={view} mode={mode} speed={speed} />
        </div>

        {mode === "pc" && (
          <aside className="coach-panel" data-testid="coach-panel">
            <div className="coach-head">
              <span>教练面板</span>
              <span className="tag">{result ? "本手结果" : "即将推出"}</span>
            </div>
            {result ? (
              <ResultPanel
                variant="sidebar"
                result={result}
                seats={view.seats}
                heroSeat={view.heroSeat}
              />
            ) : (
              <CoachPlaceholder />
            )}
          </aside>
        )}
      </main>

      {mode !== "pc" && (
        <div
          className={mode === "tablet" ? "tablet-drawer" : "mobile-drawer"}
          data-testid="coach-drawer"
        >
          {!result && <div className="drawer-bar" aria-hidden="true" />}
          {result ? (
            <ResultPanel
              variant="drawer"
              result={result}
              seats={view.seats}
              heroSeat={view.heroSeat}
            />
          ) : (
            <div className="drawer-content">
              <span>教练信息</span>
              <span className="tag">即将推出</span>
              {mode === "tablet" && (
                <span className="drawer-note">HUD 教学面板和手牌记录以后放这里</span>
              )}
            </div>
          )}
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
