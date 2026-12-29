// 自由桌（PLAN 10.1 牌桌优先）：牌桌 + 动作按钮 + 教练。
// 局面全部画在牌桌上；GTO 频率长在按钮上；评级显示在 hero 牌旁边；教练只讲为什么。
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { GameController, GameView, Speed } from "../game/controller";
import { SPEED_LABELS } from "../game/controller";
import { useLayoutMode } from "./useLayoutMode";
import { PokerTable } from "../table/PokerTable";
import { ActionPad } from "../table/ActionPad";
import { betContextOfView as betContext, buildChoices, customChoice, placeholderChoices, type Choice } from "../table/choices";
import { frameFromGameView } from "../table/frame";
import { signedBb } from "../table/format";
import { Coach } from "../coach/Coach";
import { ProOverlay } from "../viz";
import { OPEN_REVIEW_EVENT } from "./ResultPanel";
import { loadCoachAssist, loadCoachMode, saveCoachAssist, saveCoachMode, type AssistLevel, type CoachMode, loadCoachAssistAuto, saveCoachAssistAuto } from "../settings";
import { tr } from "../i18n";
import { ThemeToggle } from "./ThemeToggle";
import { useLicense } from "../pro/license";
import { ProDialog } from "../pro/ProLock";

interface Props {
  controller: GameController;
  speed: Speed;
  onSpeedChange?: (speed: Speed) => void;
  onExit: () => void;
  onOpenSettings: () => void;
  /** 每日训练里嵌入时的标题和进度。 */
  title?: string;
  progress?: React.ReactNode;
}

interface Frozen {
  handId: number;
  /** 行动那一刻的事件数：同一个决策点的重复 emit 不算新决策。 */
  at: number;
  choices: Choice[];
  key: string;
  revealed: boolean;
}

export function TableScreen({ controller, speed, onSpeedChange, onExit, onOpenSettings, title = tr("Practice Table", "自由桌"), progress }: Props) {
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const mode = useLayoutMode();
  const { pro } = useLicense();
  const [savedCoachMode, setCoachMode] = useState<CoachMode>(() => loadCoachMode() ?? "simple");
  // The Pro coach depth (full EV / frequency breakdown) needs the Pro Study Pass.
  const coachMode: CoachMode = pro ? savedCoachMode : "simple";
  const [locked, setLocked] = useState<"range" | "coach" | null>(null);
  const [assist, setAssist] = useState<AssistLevel>(() => loadCoachAssist());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [proOpen, setProOpen] = useState(false);
  const [l2Revealed, setL2Revealed] = useState(false);
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  const [amount, setAmount] = useState(0);
  const [rejected, setRejected] = useState<string | null>(null);
  const lastBoard = useRef(0);
  // 本局决策质量（P1-3）：只看自己能控制的部分，减少运气带来的挫败感。
  const [quality, setQuality] = useState({ decisions: 0, evLostBb: 0 });
  const lastReview = useRef<unknown>(null);
  useEffect(() => {
    const r = view.decisionReview;
    if (!r || r === lastReview.current) return;
    lastReview.current = r;
    if (r.grade === "ungraded") return;
    const loss = !r.mixed && r.evLossBb100 ? r.evLossBb100.value / 100 : 0;
    setQuality((q) => ({ decisions: q.decisions + 1, evLostBb: q.evLostBb + loss }));
  }, [view.decisionReview]);

  useEffect(() => {
    controller.configureCoach({ mode: coachMode, assistLevel: assist, enabled: view.autoplayTarget === null });
  }, [assist, coachMode, controller, view.autoplayTarget]);

  // 上次手动选过档位（包括「全」）：开桌时恢复成手动，不再被当成自动。
  useEffect(() => {
    if (!loadCoachAssistAuto()) window.dispatchEvent(new Event("pixel-poker:coach-assist-manual"));
  }, []);

  const frame = useMemo(() => frameFromGameView(view), [view]);
  const dealt = Math.max(0, frame.board.length - lastBoard.current);
  useEffect(() => {
    lastBoard.current = frame.board.length;
  }, [frame.board.length]);

  const ctx = view.waitingForHero ? betContext(view) : null;
  const liveChoices = useMemo(() => {
    if (!ctx) return [];
    return buildChoices(ctx, view.street, view.advice && view.coachObservation ? view.advice : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.legal, view.events, view.advice, view.coachObservation, view.street, view.waitingForHero]);

  // 新的决策点（按 手号 + 事件数 区分）：清掉上一次的冻结按钮和 L2 揭晓状态
  const eventCount = view.events?.length ?? 0;
  const decisionKey = view.waitingForHero ? `${view.handId}:${eventCount}` : null;
  useEffect(() => {
    if (decisionKey === null) return;
    setFrozen((f) => (f && `${f.handId}:${f.at}` === decisionKey ? f : null));
    setL2Revealed(false);
    setRejected(null);
    if (view.legal?.betRange) setAmount(view.legal.betRange.min);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decisionKey]);
  useEffect(() => {
    if (frozen && frozen.handId !== view.handId) setFrozen(null);
  }, [frozen, view.handId]);

  const currentAssist = view.assistLevel ?? assist;
  // L3 下求解超过 500ms 才显示「求解中」骨架，快的时候不闪。
  const solvingNow = view.waitingForHero && view.coachPending === true && currentAssist === "L3";
  const [slowSolve, setSlowSolve] = useState(false);
  useEffect(() => {
    if (!solvingNow) {
      setSlowSolve(false);
      return;
    }
    const t = setTimeout(() => setSlowSolve(true), 500);
    return () => clearTimeout(t);
  }, [solvingNow, decisionKey]);
  const hasFreq = liveChoices.some((c) => c.freq !== null);
  const revealLive = view.waitingForHero && hasFreq && (currentAssist === "L3" || (currentAssist === "L2" && l2Revealed));

  const choose = (choice: Choice): void => {
    if (!view.waitingForHero) return;
    // 先交给引擎，接受了才冻结按钮；被拒绝时留一行提示，按钮保持可点，牌局不会卡住。
    const ok = controller.act(choice.action);
    if (!ok) {
      setRejected(tr(`"${choice.label}" isn't legal right now. Pick another action.`, `「${choice.label}」现在不合法，换一个动作`));
      return;
    }
    setRejected(null);
    setFrozen({ handId: view.handId, at: eventCount, choices: liveChoices, key: choice.key, revealed: liveChoices.some((c) => c.freq !== null) });
  };

  const result = view.phase === "hand-end" ? view.result : null;
  // 桌上的评级筹码只在行动后到下一个决策前显示；教练栏保留上一个点评，直到下一个出来。
  const review = view.decisionReview ?? null;
  const grade = review && !view.waitingForHero ? { grade: review.grade, ungradedReason: review.ungradedReason, lossBb: review.evLossBb100 ? review.evLossBb100.value / 100 : null, mixed: review.mixed } : null;
  const handLabels = useMemo(() => new Map((view.result?.showdowns ?? []).map((s) => [s.seat, s.label] as const)), [view.result]);

  const shape = mode === "mobile" ? "tall" : "wide";
  const side = mode === "pc";
  const coachHidden = view.waitingForHero && (currentAssist === "L1" || (currentAssist === "L2" && !l2Revealed));

  const coach = (
    <Coach
      explanation={view.explanation ?? null}
      review={review}
      pending={view.waitingForHero && view.coachPending === true}
      error={view.coachError ?? null}
      hidden={coachHidden}
      guess={view.waitingForHero && currentAssist === "L2" && !l2Revealed ? { onReveal: () => setL2Revealed(true) } : null}
      mode={coachMode}
      onMode={(m) => {
        if (m === "pro" && !pro) {
          setLocked("coach");
          return;
        }
        setCoachMode(m);
        saveCoachMode(m);
      }}
      onOpenRange={view.advice && view.coachObservation ? () => (pro ? setProOpen(true) : setLocked("range")) : null}
    />
  );

  let pad: React.ReactNode;
  if (result) {
    const profit = result.heroProfitBb ?? 0;
    pad = (
      <div className="result-strip" data-testid="result-panel" data-hand={result.handId} data-showdown={result.showdowns.length}>
        <span className={`bar-num ${profit > 0 ? "is-up" : profit < 0 ? "is-down" : ""}`} data-testid="result-profit">{signedBb(profit)}<small style={{ fontSize: 14 }}>bb</small></span>
        <span className="muted">{result.byFold ? tr("No showdown", "没到摊牌") : tr("Showdown", "摊牌")}</span>
        <span className="bar-sp" />
        <button type="button" className="ap-chip" data-testid="review-this-hand" onClick={() => globalThis.dispatchEvent(new CustomEvent(OPEN_REVIEW_EVENT))}>{tr("Review hand", "复盘这手")}</button>
        <button type="button" className="ap-chip is-on" data-testid="next-hand" onClick={() => controller.nextHand()}>{tr("Next hand →", "下一手 →")}</button>
      </div>
    );
  } else {
    const showFrozen = frozen !== null && (!view.waitingForHero || decisionKey === `${frozen.handId}:${frozen.at}`);
    const choices = showFrozen ? frozen.choices : liveChoices.length ? liveChoices : placeholderChoices();
    const streetBets = frame.seats.reduce((sum, s) => sum + s.bet, 0);
    const sizer = view.waitingForHero && ctx?.legal.betRange
      ? {
          min: ctx.legal.betRange.min,
          max: ctx.legal.betRange.max,
          value: Math.max(ctx.legal.betRange.min, Math.min(ctx.legal.betRange.max, amount)),
          step: 1,
          bigBlind: view.bigBlind,
          onChange: setAmount,
          pot: frame.pot + streetBets,
          facing: Math.max(0, ...frame.seats.map((s) => s.bet)),
          heroBet: frame.seats.find((s) => s.seat === frame.heroSeat)?.bet ?? 0,
        }
      : null;
    pad = (
      <ActionPad
        choices={choices}
        onChoose={choose}
        reveal={showFrozen ? frozen.revealed : revealLive}
        pickedKey={showFrozen ? frozen.key : null}
        disabled={!view.waitingForHero || showFrozen}
        confirmAllIn={mode === "mobile"}
        solving={slowSolve && !showFrozen}
        sizer={sizer}
        onCustom={(to) => {
          const c = ctx ? customChoice(ctx, to) : null;
          if (c) choose(c);
        }}
        footer={view.heroOut || !side ? (
          <>
            {view.heroOut ? (
              <button type="button" className="ap-chip ap-skip" data-testid="skip-hand" onClick={() => controller.skipHand()}>
                {tr("Skip to next hand", "跳到下一手")}
              </button>
            ) : null}
            {!side ? (
              <button type="button" className="ap-chip" data-testid="hud-grip" onClick={() => setSheetOpen(true)} style={{ marginLeft: "auto" }}>
                {review ? tr("Feedback ▴", "看点评 ▴") : tr("Coach ▴", "讲解 ▴")}
              </button>
            ) : null}
          </>
        ) : null}
      />
    );
  }

  const opponentNames = view.seats.filter((s) => !s.isHero).map((s) => s.name).join("|");
  const profit = view.sessionProfitBb ?? 0;
  return (
    <div className="scr" data-testid="game-screen" data-layout={mode} data-autoplay={view.autoplayTarget !== null ? "true" : undefined} data-opponents={opponentNames}>
      <header className="bar">
        <button type="button" className="bar-back" data-testid="back-menu" onClick={onExit}>← {tr("Home", "首页")}</button>
        <span className="bar-title">{title}</span>
        {progress}
        <span className="bar-chip bar-dim" data-testid="hand-count">{tr(`Hand ${view.handId}`, `第 ${view.handId} 手`)}</span>
        <span className="bar-sp" />
        {view.autoplayTarget !== null ? <AutoplayStatus view={view} /> : null}
        {quality.decisions > 0 ? (
          <span className="bar-chip bar-quality" data-testid="session-quality" title={tr("EV you gave up with your decisions this session (luck removed)", "本局你的决策一共少赚的 EV（去掉运气）")}>
            {tr(`${quality.decisions} ${quality.decisions === 1 ? "decision" : "decisions"} · EV −${quality.evLostBb.toFixed(1)}bb`, `${quality.decisions} 个决策 · 少赚 ${quality.evLostBb.toFixed(1)}bb`)}
          </span>
        ) : null}
        <span className={`bar-num ${profit > 0 ? "is-up" : profit < 0 ? "is-down" : ""}`} title={tr("Session result (includes luck)", "本局输赢（含运气）")} data-testid="session-profit">{signedBb(profit)}</span>
        <AssistSwitch assist={currentAssist} auto={view.assistAuto === true} onAssist={(level) => { window.dispatchEvent(new Event("pixel-poker:coach-assist-manual")); setAssist(level); saveCoachAssist(level); saveCoachAssistAuto(false); }} />
        {mode !== "mobile" ? (
          <button type="button" className="bar-chip" data-testid="speed-chip" data-speed={speed} aria-label={tr("Change animation speed", "切换动画速度")} onClick={() => onSpeedChange?.(speed === "slow" ? "normal" : speed === "normal" ? "fast" : speed === "fast" ? "max" : "slow")}>
            {SPEED_LABELS[speed]}
          </button>
        ) : null}
        <button type="button" className="bar-chip" onClick={onOpenSettings} aria-label={tr("Settings", "设置")}>⚙</button>
        <ThemeToggle />
      </header>

      <div className={`play${side ? " has-side" : ""}`}>
        <div className="play-main">
          <div className="pt-stage play-stage" data-testid="poker-table">
            <PokerTable frame={frame} shape={shape} grade={grade} dealt={dealt} handLabels={handLabels} testId="table" />
          </div>
          <div className="play-pad" data-testid="action-bar" data-waiting={view.waitingForHero}>{pad}</div>
        </div>
        {side ? <aside className="play-side" data-testid="coach-panel">{coach}</aside> : null}
      </div>

      {!side ? (
        <>
          <div className={`sheet${sheetOpen ? " is-open" : ""}`} data-testid="coach-drawer" data-expanded={sheetOpen}>
            <button type="button" className="sheet-grab" aria-label={tr("Close", "收起")} onClick={() => setSheetOpen(false)} />
            <div className="sheet-body">{coach}</div>
          </div>
        </>
      ) : null}

      {view.needsRebuy ? (
        <div className="overlay" role="dialog" aria-modal="true">
          <div className="dialog" data-testid="rebuy-dialog">
            <h3>{tr("Out of chips", "筹码输光了")}</h3>
            <p>{tr(`Reload to ${Math.round(controller.rebuyStack / Math.max(1, view.bigBlind))}bb and keep practicing, or head home.`, `补满 ${Math.round(controller.rebuyStack / Math.max(1, view.bigBlind))}bb 继续，或回首页。`)}</p>
            <div className="dialog-actions">
              <button type="button" className="btn" onClick={onExit}>{tr("Home", "回首页")}</button>
              <button type="button" className="btn btn-primary" data-testid="rebuy-button" onClick={() => controller.rebuy()}>{tr("Reload stack", "补码")}</button>
            </div>
          </div>
        </div>
      ) : null}

      {rejected ? <div className="error-banner" role="alert" data-testid="illegal-action">{rejected}</div> : null}
      {view.errors.length > 0 ? <div className="error-banner" data-testid="error-banner">{tr(`Error ${view.errors.length}: `, `错误 ${view.errors.length}：`)}{view.errors[view.errors.length - 1]}</div> : null}

      {view.done ? (
        <div className="overlay">
          <div className="dialog" data-testid="done-banner">
            <h3>{tr("Autoplay finished", "自动打完成")}</h3>
            <p>{tr(`${view.handsPlayed} hands · ${view.errors.length} errors`, `${view.handsPlayed} 手 · 错误 ${view.errors.length}`)}</p>
            <div className="dialog-actions"><button type="button" className="btn btn-primary" onClick={onExit}>{tr("Home", "回首页")}</button></div>
          </div>
        </div>
      ) : null}

      {locked ? (
        <ProDialog
          title={locked === "range" ? tr("Range & EV breakdown is a Pro feature", "范围与 EV 拆解是 Pro 功能") : tr("Pro coach depth is a Pro feature", "专业讲解是 Pro 功能")}
          detail={tr("See the full GTO frequency and EV breakdown behind every decision with the Pro Study Pass.", "Pro 通行证可查看每个决策背后完整的 GTO 频率与 EV 拆解。")}
          onClose={() => setLocked(null)}
        />
      ) : null}
      {proOpen && view.advice && view.coachObservation ? (
        <ProOverlay advice={view.advice} obs={view.coachObservation} mode={coachMode} layout={mode === "pc" ? "pc" : "mobile"} onClose={() => setProOpen(false)} />
      ) : null}
    </div>
  );
}

function AssistSwitch({ assist, auto, onAssist }: { assist: AssistLevel; auto: boolean; onAssist: (level: AssistLevel) => void }) {
  const items: { id: "auto" | AssistLevel; label: string }[] = [
    { id: "auto", label: tr("Auto", "自动") },
    { id: "L1", label: tr("Off", "无") },
    { id: "L2", label: tr("Guess", "半") },
    { id: "L3", label: tr("Full", "全") },
  ];
  return (
    <span className="seg2" role="group" aria-label={tr("Hints", "提示")} data-testid="assist-switch" data-assist={assist} data-assist-mode={auto ? "auto" : "manual"}>
      <span className="seg2-label" aria-hidden="true">{tr("Hints", "提示")}</span>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          data-testid={`assist-${item.id}`}
          aria-pressed={item.id === "auto" ? auto : !auto && assist === item.id}
          title={item.id === "auto" ? tr("Adjusts to your skill level", "按熟练度自动") : item.id === "L1" ? tr("No hints before you act", "行动前不提示") : item.id === "L2" ? tr("Guess first, then reveal", "先猜再看") : tr("Show GTO frequencies on the buttons", "按钮上直接显示 GTO 频率")}
          onClick={() => {
            if (item.id !== "auto") return onAssist(item.id);
            saveCoachAssistAuto(true);
            window.dispatchEvent(new Event("pixel-poker:coach-assist-auto"));
          }}
        >
          {item.label}
        </button>
      ))}
    </span>
  );
}

function AutoplayStatus({ view }: { view: GameView }) {
  const target = view.autoplayTarget ?? 0;
  return (
    <span className="bar-chip" data-testid="autoplay-status" data-hands={view.handsPlayed} data-errors={view.errors.length} data-done={view.done} data-target={target}>
      {tr("Auto", "自动")} {view.handsPlayed}/{target}
    </span>
  );
}
