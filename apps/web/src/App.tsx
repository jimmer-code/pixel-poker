import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cryptoRng, seededRng } from "@pp/evaluator";
import { createGtoBot } from "@pp/bots";
import { readDebugOptions } from "./debug";
import { GameController, type Speed } from "./game/controller";
import { rosterBots, type TableRoster } from "./game/roster";
import { browserGtoAdvisor } from "./game/gto";
import { loadResetStacksEachHand, loadSpeed, loadTableRoster, saveSpeed } from "./settings";
import { MenuScreen } from "./ui/MenuScreen";
import { SettingsDialog } from "./ui/SettingsDialog";
import { TableScreen } from "./ui/TableScreen";
import { LearnScreen } from "./learn/LearnScreen";
import { OnlineScreen } from "./online/OnlineScreen";
import { AboutScreen } from "./about/AboutScreen";
import { ReviewScreen } from "./review/ReviewScreen";
import { DailyScreen } from "./training/DailyScreen";
import { MistakeReplay } from "./training/MistakeReplay";
import { PracticeScreen } from "./training/PracticeScreen";
import { OPEN_REVIEW_EVENT } from "./ui/ResultPanel";
import { UpgradeScreen } from "./pro/UpgradeScreen";
import { OPEN_UPGRADE_EVENT } from "./pro/ProLock";
import { revalidateLicense } from "./pro/license";
import { tr } from "./i18n";

/** Creem sends buyers back to /?checkout=success; read it once and tidy the URL. */
function takeCheckoutReturn(): boolean {
  const url = new URL(window.location.href);
  if (url.searchParams.get("checkout") !== "success") return false;
  url.searchParams.delete("checkout");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}

export function App() {
  const debugEnabled = import.meta.env.DEV || import.meta.env.VITE_E2E === "1";
  const debug = useMemo(
    () => readDebugOptions(window.location.search, debugEnabled),
    [debugEnabled],
  );
  const [speed, setSpeed] = useState<Speed>(() => debug.speed ?? loadSpeed());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [controller, setController] = useState<GameController | null>(null);
  const [checkoutSuccess] = useState(takeCheckoutReturn);
  const [screen, setScreen] = useState<"menu" | "daily" | "mistakes" | "practice" | "learn" | "online" | "about" | "review" | "upgrade">(() =>
    // 邀请链接 /?room=<id> 直接进联机流程（T-15）；支付回跳进 Pro 页；其余仍是主菜单。
    checkoutSuccess ? "upgrade" : new URLSearchParams(window.location.search).has("room") ? "online" : "menu",
  );
  /** 复盘屏要直接打开的那一手（"复盘这手" 用）；null = 显示列表。 */
  const [reviewIndex, setReviewIndex] = useState<number | null>(null);
  const [learnTab, setLearnTab] = useState<"arena" | "wrongbook" | "handbook" | "ability">("arena");
  const [onlineUnavailable, setOnlineUnavailable] = useState(false);
  const [practiceFocusIds, setPracticeFocusIds] = useState<string[]>([]);
  const [practiceSpotIds, setPracticeSpotIds] = useState<string[]>([]);
  const controllerRef = useRef<GameController | null>(null);

  const startGame = useCallback(
    (roster?: TableRoster, resetStacksEachHand = loadResetStacksEachHand()) => {
      controllerRef.current?.stop();
      const next = new GameController({
        rng: debug.seed !== null ? seededRng(debug.seed) : cryptoRng(),
        speed,
        // 选对手界面传进来的阵容；调试参数自动开局时用本地记住的那桌。
        bots: rosterBots(roster ?? loadTableRoster()),
        resetStacksEachHand,
        ...(debug.autoplay !== null
          ? {
              autoplay: {
                hands: debug.autoplay,
                ...(debug.heroBot === "gto" ? { bot: createGtoBot({ advisor: browserGtoAdvisor(), name: tr("Auto GTO", "自动 GTO") }) } : {}),
              },
            }
          : {}),
        holdShowdownMs: debug.holdShowdown ? 60_000 : null,
      });
      controllerRef.current = next;
      setController(next);
      next.start();
    },
    [debug, speed],
  );

  const exitToMenu = useCallback(() => {
    controllerRef.current?.stop();
    controllerRef.current = null;
    setController(null);
  }, []);

  const changeSpeed = useCallback((next: Speed) => {
    setSpeed(next);
    saveSpeed(next);
    controllerRef.current?.setSpeed(next);
  }, []);

  useEffect(() => {
    if (debug.autoplay !== null && controllerRef.current === null) startGame();
    return () => {
      controllerRef.current?.stop();
      controllerRef.current = null;
    };
    // 只用于调试参数自动开局，之后由用户操作控制。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void revalidateLicense();
    const openUpgrade = (): void => {
      controllerRef.current?.stop();
      controllerRef.current = null;
      setController(null);
      setScreen("upgrade");
    };
    globalThis.addEventListener(OPEN_UPGRADE_EVENT, openUpgrade);
    return () => globalThis.removeEventListener(OPEN_UPGRADE_EVENT, openUpgrade);
  }, []);

  // 「复盘这手」：ResultPanel 在自己的白名单内派发事件，App 负责切屏（T-30）。
  useEffect(() => {
    const openReview = (): void => {
      controllerRef.current?.stop();
      controllerRef.current = null;
      setController(null);
      setReviewIndex(0);
      setScreen("review");
    };
    globalThis.addEventListener(OPEN_REVIEW_EVENT, openReview);
    return () => globalThis.removeEventListener(OPEN_REVIEW_EVENT, openReview);
  }, []);

  return (
    <div className="app" data-debug-autoplay={debug.autoplay ?? undefined}>
      {controller ? (
        <TableScreen
          key={controller.startingStack}
          controller={controller}
          speed={speed}
          onSpeedChange={changeSpeed}
          onExit={exitToMenu}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      ) : screen === "learn" ? (
        <LearnScreen
          initialTab={learnTab}
          onReplayMistakes={() => setScreen("mistakes")}
          onExit={() => setScreen("menu")}
          onPracticeSpots={(spotIds) => {
            setPracticeSpotIds(spotIds);
            setPracticeFocusIds([]);
            setScreen("practice");
          }}
        />
      ) : screen === "daily" ? (
        <DailyScreen onExit={() => setScreen("menu")} onOpenSettings={() => setSettingsOpen(true)} />
      ) : screen === "mistakes" ? (
        <MistakeReplay onExit={() => setScreen("menu")} />
      ) : screen === "practice" ? (
        <PracticeScreen focusConceptIds={practiceFocusIds} spotIds={practiceSpotIds} onExit={() => setScreen("menu")} onDaily={() => setScreen("daily")} />
      ) : screen === "online" ? (
        <OnlineScreen onExit={() => setScreen("menu")} />
      ) : screen === "upgrade" ? (
        <UpgradeScreen checkoutSuccess={checkoutSuccess} onExit={() => setScreen("menu")} />
      ) : screen === "about" ? (
        <AboutScreen onExit={() => setScreen("menu")} />
      ) : screen === "review" ? (
        <ReviewScreen
          onExit={() => {
            setReviewIndex(null);
            setScreen("menu");
          }}
          initialIndex={reviewIndex}
        />
      ) : (
        <MenuScreen
          onStart={startGame}
          onDaily={() => setScreen("daily")}
          onSettings={() => setSettingsOpen(true)}
          onLearn={() => {
            setLearnTab("arena");
            setScreen("learn");
          }}
          onPractice={(focusConceptIds = []) => {
            setPracticeFocusIds(focusConceptIds);
            setPracticeSpotIds([]);
            setScreen("practice");
          }}
          onReplayMistakes={() => setScreen("mistakes")}
          onWrongbook={() => {
            setLearnTab("wrongbook");
            setScreen("learn");
          }}
          onReviewHand={(index) => {
            setReviewIndex(index);
            setScreen("review");
          }}
          onHandbook={() => {
            setLearnTab("handbook");
            setScreen("learn");
          }}
          onOnline={() => {
            if (import.meta.env.PROD) {
              setOnlineUnavailable(true);
              return;
            }
            setScreen("online");
          }}
          onAbout={() => setScreen("about")}
          onUpgrade={() => setScreen("upgrade")}
          onReview={() => {
            setReviewIndex(null);
            setScreen("review");
          }}
          onlineUnavailable={onlineUnavailable}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          speed={speed}
          onChange={changeSpeed}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
