// 复盘（PLAN 6.1C / 10.1）：整手牌放回牌桌上逐步重放。下面是时间轴——每个点是一个动作，
// 你的决策点按评级上色；停在你的决策点时，按钮上画出 GTO 频率并标出你当时点了哪个。
// 侧栏（手机是底部抽屉）三页：点评 / 范围 / 走势。
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Action } from "@pp/engine";
import type { Explanation, ExplainMode } from "@pp/explain";
import type { Grade } from "@pp/coach";
import { ProOverlay } from "../viz";
import { ensureExplainData } from "../viz/explainData";
import { explainForHud } from "../hud/explain";
import { ACT_TEXT, gradeLabel, PokerTable } from "../table/PokerTable";
import { tr } from "../i18n";
import { ThemeToggle } from "../ui/ThemeToggle";
import { ActionPad } from "../table/ActionPad";
import { betContextOf, buildChoices, type Choice } from "../table/choices";
import { fmtBb } from "../table/format";
import { Coach } from "../coach/Coach";
import { useLayoutMode } from "../ui/useLayoutMode";
import { STREET_LABEL, buildReplay, type ReplayDecision, type ReplayModel } from "./replay";
import { listHandRecords, type HandRecord } from "./record";
import { handSteps, heroNet, type ReplayStep } from "./steps";
import { Counterfactual, EquityCurveChart, RangeTools, useEquityCurve } from "./tools";
import "./review.css";

const GRADE_RANK: Record<Grade, number> = { ungraded: 0, best: 0, ok: 1, mistake: 2, blunder: 3 };

function gradeOf(d: ReplayDecision): Grade | null {
  if (!d.review) return null;
  return d.mixed ? "best" : d.review.grade;
}

function worstDecision(model: ReplayModel): ReplayDecision | null {
  let worst: ReplayDecision | null = null;
  for (const s of model.streets) {
    for (const d of s.decisions) {
      const g = gradeOf(d);
      if (g === null || g === "ungraded") continue;
      const w = worst ? gradeOf(worst) : null;
      if (!worst || w === null || GRADE_RANK[g] > GRADE_RANK[w] || (GRADE_RANK[g] === GRADE_RANK[w] && (d.evLossChips ?? 0) > (worst.evLossChips ?? 0))) worst = d;
    }
  }
  return worst;
}

function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function signed(chips: number, bb: number): string {
  if (chips === 0) return "±0";
  return `${chips > 0 ? "+" : "−"}${fmtBb(Math.abs(chips), bb)}`;
}

export function ReviewScreen({
  onExit,
  initialIndex = null,
}: {
  onExit: () => void;
  /** 从「复盘这手」进来时直接打开的那一手（listHandRecords 的下标，0 = 最新）。 */
  initialIndex?: number | null;
}): ReactNode {
  // 讲解是同步生成的，数据要先注册。
  useState(() => {
    ensureExplainData();
    return true;
  });
  const [records] = useState<HandRecord[]>(() => listHandRecords());
  const [selected, setSelected] = useState<number | null>(initialIndex);

  const record = selected !== null ? records[selected] : undefined;
  if (record) return <ReplayView key={selected} record={record} onBack={() => setSelected(null)} onExit={onExit} />;

  return (
    <div className="scr" data-testid="review-screen" data-view="list" data-empty={records.length === 0}>
      <header className="bar">
        <button type="button" className="bar-back" data-testid="review-back" onClick={onExit}>← {tr("Home", "首页")}</button>
        <span className="bar-title">{tr("Hand Review", "复盘")}</span>
        <span className="bar-sp" />
        {records.length > 0 ? <span className="bar-chip">{tr(`${records.length} hands`, `${records.length} 手`)}</span> : null}
        <ThemeToggle />
      </header>
      {records.length === 0 ? (
        <div className="rv-empty" data-testid="review-empty">
          <div className="pt-stage rv-empty-table" aria-hidden="true">
            <div className="rv-empty-felt" />
          </div>
          <p>{tr("Every hand you finish shows up here.", "打完的每一手都会出现在这里。")}</p>
          <button type="button" className="ap-chip is-on" onClick={onExit}>{tr("Play a hand", "去打一手")}</button>
        </div>
      ) : (
        <div className="rv-list">
          <div className="thumbs" data-testid="review-list">
            {records.map((r, i) => (
              <RecordThumb key={`${r.history.id}-${r.savedAt}`} record={r} index={i} onOpen={setSelected} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function RecordThumb({ record, index, onOpen }: { record: HandRecord; index: number; onOpen: (i: number) => void }): ReactNode {
  const { model, frame, handLabels } = useMemo(() => {
    const m = buildReplay(record);
    const hs = handSteps(record);
    const worst = worstDecision(m);
    const g = worst ? gradeOf(worst) : null;
    // 有失误就停在失误那一步，否则看最终结果。
    const step = worst && g && GRADE_RANK[g] >= 2 ? hs.steps.find((s) => s.decision === worst.index) : undefined;
    return { model: m, frame: (step ?? hs.steps[hs.steps.length - 1]!).frame, handLabels: step ? undefined : hs.handLabels };
  }, [record]);
  const worst = worstDecision(model);
  const g = worst ? gradeOf(worst) : null;
  const net = heroNet(record);
  const bb = record.history.config.bigBlind;
  return (
    <button type="button" className="thumb" data-testid={`review-row-${index}`} onClick={() => onOpen(index)}>
      <span className="pt-stage thumb-stage">
        <PokerTable frame={frame} shape="wide" mini handLabels={handLabels} collapseFolded />
      </span>
      <span className="thumb-meta">
        <span className={`bar-num${net > 0 ? " is-up" : net < 0 ? " is-down" : ""}`}>{signed(net, bb)}<small>bb</small></span>
        <span className="sp" />
        <span className={`badge ${g ? `g-${g}` : "g-none"}`} data-testid={`review-row-worst-${index}`}>{g ? gradeLabel(g, worst?.review?.ungradedReason) : tr("No advice", "无建议")}</span>
        <span className="thumb-dim">{stamp(record.savedAt)}</span>
      </span>
    </button>
  );
}

// ───────────────────────── 单手重放 ─────────────────────────

type Tab = "coach" | "range" | "trend";

function pickedKeyOf(choices: Choice[], action: Action): string | null {
  if (action.type === "fold" || action.type === "check" || action.type === "call") {
    return choices.find((c) => c.action.type === action.type)?.key ?? null;
  }
  const sized = choices.filter((c) => c.action.type === "bet" || c.action.type === "raise");
  let best: Choice | null = null;
  for (const c of sized) {
    const to = (c.action as { to: number }).to;
    if (!best || Math.abs(to - action.to) < Math.abs((best.action as { to: number }).to - action.to)) best = c;
  }
  return best?.key ?? null;
}

function choicesFor(d: ReplayDecision): { choices: Choice[]; reveal: boolean; picked: string | null } {
  const ctx = betContextOf(d.obs);
  if (!ctx) return { choices: [], reveal: false, picked: null };
  const choices = buildChoices(ctx, d.obs.street, d.advice);
  let picked = pickedKeyOf(choices, d.action);
  // 你下的尺度和建议里的都差得远：补一个按钮，频率 0。
  if (d.action.type === "bet" || d.action.type === "raise") {
    const near = choices.find((c) => c.key === picked);
    const to = d.action.to;
    if (!near || Math.abs((near.action as { to: number }).to - to) > Math.max(1, to * 0.12)) {
      const own: Choice = {
        key: `own:${to}`,
        kind: ctx.legal.betRange && to >= ctx.legal.betRange.max ? "allin" : d.action.type,
        label: d.action.type === "bet" ? ACT_TEXT.bet : ACT_TEXT.raise,
        detail: tr(`to ${fmtBb(to, ctx.bigBlind)}`, `到 ${fmtBb(to, ctx.bigBlind)}`),
        action: d.action,
        freq: d.advice ? 0 : null,
        lossBb: d.evLossChips !== null ? d.evLossChips / Math.max(1, ctx.bigBlind) : null,
        stat: null,
      };
      if (own.kind === "allin") own.label = ACT_TEXT.allin;
      choices.push(own);
      picked = own.key;
    }
  }
  return { choices, reveal: d.advice !== null, picked };
}

function ReplayView({ record, onBack, onExit }: { record: HandRecord; onBack: () => void; onExit: () => void }): ReactNode {
  const layout = useLayoutMode();
  const side = layout === "pc";
  const model = useMemo(() => buildReplay(record), [record]);
  const hs = useMemo(() => handSteps(record), [record]);
  const decisions = useMemo(() => model.streets.flatMap((s) => s.decisions), [model]);
  const bb = record.history.config.bigBlind;
  const net = heroNet(record);

  const [cursor, setCursor] = useState(() => {
    const worst = worstDecision(model);
    const at = worst ? hs.steps.findIndex((s) => s.decision === worst.index) : -1;
    if (at >= 0) return at;
    const first = hs.steps.findIndex((s) => s.decision !== null);
    return first >= 0 ? first : hs.steps.length - 1;
  });
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState<Tab>("coach");
  const [mode, setMode] = useState<ExplainMode>("simple");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const prevCursor = useRef(cursor);

  const step = hs.steps[cursor] ?? hs.steps[hs.steps.length - 1]!;
  const onDecision = step.decision !== null ? decisions.find((d) => d.index === step.decision) ?? null : null;
  // 不在决策点时，点评页显示离当前最近的上一个决策。
  const coachDecision = useMemo(() => {
    if (onDecision) return onDecision;
    for (let i = cursor; i >= 0; i--) {
      const s = hs.steps[i];
      if (s && s.decision !== null) return decisions.find((d) => d.index === s.decision) ?? null;
    }
    return decisions[0] ?? null;
  }, [onDecision, cursor, hs.steps, decisions]);

  const [explanation, setExplanation] = useState<Explanation | null>(null);
  useEffect(() => {
    setExplanation(null);
    const d = coachDecision;
    if (!d?.advice) return;
    let alive = true;
    void explainForHud(d.advice, d.obs, mode).then((e) => alive && setExplanation(e)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [coachDecision, mode]);

  const go = (i: number): void => {
    prevCursor.current = cursor;
    setCursor(Math.max(0, Math.min(hs.steps.length - 1, i)));
  };
  const nextDecision = (): void => {
    const i = hs.steps.findIndex((s, k) => k > cursor && s.decision !== null);
    go(i >= 0 ? i : hs.steps.length - 1);
  };

  // 自动播放
  useEffect(() => {
    if (!playing) return;
    if (cursor >= hs.steps.length - 1) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => go(cursor + 1), step.kind === "board" ? 1100 : step.decision !== null ? 1600 : 800);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, cursor]);

  // ← → 逐步；Shift+→ 下个决策；空格 播放/暂停
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setPlaying(false);
        if (e.shiftKey) nextDecision();
        else go(cursor + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPlaying(false);
        go(cursor - 1);
      } else if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  const prevFrame = hs.steps[prevCursor.current]?.frame;
  const dealt = cursor === prevCursor.current + 1 && prevFrame ? Math.max(0, step.frame.board.length - prevFrame.board.length) : 0;
  const tableGrade = onDecision && gradeOf(onDecision)
    ? { grade: gradeOf(onDecision)!, ungradedReason: onDecision.review?.ungradedReason, lossBb: onDecision.evLossChips !== null ? onDecision.evLossChips / bb : null, mixed: onDecision.mixed }
    : null;
  const pad = onDecision ? choicesFor(onDecision) : null;
  const isEnd = step.kind === "end";

  const streetIdx = Math.max(0, model.streets.findIndex((s) => s.street === step.street));
  const street = model.streets[streetIdx] ?? model.streets[0];
  const equity = useEquityCurve(model);

  const panel = (
    <div className="rv-panel">
      <div className="rv-tabs" role="tablist">
        {([["coach", tr("Feedback", "点评")], ["range", tr("Ranges", "范围")], ["trend", tr("Stack graph", "走势")]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} data-testid={`review-tab-${k}`} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      <div className="rv-tab-body">
        {tab === "coach" ? (
          <>
            {decisions.length > 0 ? (
              <div className="rv-decs" data-testid="review-decisions">
                {decisions.map((d) => {
                  const g = gradeOf(d);
                  const at = hs.steps.findIndex((s) => s.decision === d.index);
                  return (
                    <button
                      key={d.index}
                      type="button"
                      className={`rv-dec${coachDecision?.index === d.index ? " is-on" : ""}`}
                      data-testid={`review-decision-${d.index}`}
                      data-grade={d.grade ?? "none"}
                      onClick={() => at >= 0 && go(at)}
                    >
                      <i className={g ? `g-${g}` : "g-none"} />
                      <span>{STREET_LABEL[d.obs.street]}</span>
                      <b>{d.actionText}</b>
                      <em data-testid={`review-grade-${d.index}`}>{g ? gradeLabel(g, d.review?.ungradedReason) : d.noAdvice ? tr("No advice", "没有建议") : tr("Not graded", "无法评级")}</em>
                    </button>
                  );
                })}
              </div>
            ) : null}
            {coachDecision?.advice ? (
              <Coach
                explanation={explanation}
                review={coachDecision.review}
                pending={!explanation}
                mode={mode}
                onMode={setMode}
                onOpenRange={() => setRangeOpen(true)}
                testId="review-coach"
              />
            ) : coachDecision ? (
              <p className="rv-note" data-testid={`review-no-advice-${coachDecision.index}`}>{tr("No advice was computed for this decision.", "这一步当时没有算出建议。")}</p>
            ) : (
              <p className="rv-note">{tr("You made no decisions this hand.", "这手你没有做过决定。")}</p>
            )}
          </>
        ) : tab === "range" ? (
          street ? <RangeTools model={model} street={street} mode={mode} /> : null
        ) : (
          <>
            <EquityCurveChart
              points={equity}
              active={streetIdx}
              onPick={(i) => {
                const s = model.streets[i];
                const at = s ? hs.steps.findIndex((x) => x.street === s.street) : -1;
                if (at >= 0) go(at);
              }}
            />
            <Counterfactual model={model} mode={mode} />
          </>
        )}
      </div>
    </div>
  );

  return (
    <div className="scr" data-testid="review-screen" data-view="hand" data-step={cursor}>
      <header className="bar">
        <button type="button" className="bar-back" data-testid="review-back" onClick={onBack}>← {tr("Hand Review", "复盘")}</button>
        <span className="bar-title">{tr(`Hand ${record.history.id}`, `第 ${record.history.id} 手`)}</span>
        <span className={`bar-num${net > 0 ? " is-up" : net < 0 ? " is-down" : ""}`} data-testid="review-result">{signed(net, bb)}bb</span>
        <span className="bar-sp" />
        <ThemeToggle />
      </header>
      <div className={`play${side ? " has-side" : ""}`}>
        <div className="play-main rv-main">
          <div className="pt-stage play-stage">
            <PokerTable
              frame={step.frame}
              shape={layout === "mobile" ? "tall" : "wide"}
              grade={tableGrade}
              dealt={dealt}
              handLabels={isEnd ? hs.handLabels : undefined}
              testId="review-table"
              collapseFolded
            />
          </div>
          <div className="play-pad rv-pad">
            <div className="rv-padslot" data-testid="review-pad" data-decision={onDecision?.index ?? ""}>
              {pad && pad.choices.length > 0 ? (
                <ActionPad choices={pad.choices} onChoose={() => {}} reveal={pad.reveal} pickedKey={pad.picked} disabled keyboard={false} testId="review-actions" />
              ) : null}
            </div>
            <Timeline
              steps={hs.steps}
              cursor={cursor}
              decisions={decisions}
              heroSeat={record.heroSeat}
              playing={playing}
              onGo={(i) => {
                setPlaying(false);
                go(i);
              }}
              onPlay={() => {
                if (cursor >= hs.steps.length - 1) go(0);
                setPlaying((p) => !p);
              }}
              onNextDecision={() => {
                setPlaying(false);
                nextDecision();
              }}
              extra={!side ? <button type="button" className="ap-chip" data-testid="review-sheet-open" onClick={() => setSheetOpen(true)}>{tr("Feedback ▴", "点评 ▴")}</button> : null}
            />
          </div>
        </div>
        {side ? <aside className="play-side">{panel}</aside> : null}
      </div>
      {!side ? (
        <>
          {sheetOpen ? <div className="sheet-scrim" onClick={() => setSheetOpen(false)} /> : null}
          <div className={`sheet${sheetOpen ? " is-open" : ""}`} data-expanded={sheetOpen}>
            <button type="button" className="sheet-grab" aria-label={tr("Close", "收起")} onClick={() => setSheetOpen(false)} />
            <div className="sheet-body">{panel}</div>
          </div>
        </>
      ) : null}
      {rangeOpen && coachDecision?.advice ? (
        <ProOverlay advice={coachDecision.advice} obs={coachDecision.obs} mode={mode} layout={side ? "pc" : "mobile"} onClose={() => setRangeOpen(false)} />
      ) : null}
    </div>
  );
}

function Timeline({
  steps,
  cursor,
  decisions,
  heroSeat,
  playing,
  onGo,
  onPlay,
  onNextDecision,
  extra,
}: {
  steps: readonly ReplayStep[];
  cursor: number;
  decisions: readonly ReplayDecision[];
  heroSeat: number;
  playing: boolean;
  onGo: (i: number) => void;
  onPlay: () => void;
  onNextDecision: () => void;
  extra: ReactNode;
}): ReactNode {
  const track = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // 只滚时间轴自己，不能用 scrollIntoView（会把整页一起横向滚走）。
    const box = track.current;
    const el = box?.querySelector<HTMLElement>(".is-cur");
    if (!box || !el) return;
    const left = el.offsetLeft;
    if (left < box.scrollLeft + 24 || left > box.scrollLeft + box.clientWidth - 40) {
      box.scrollTo({ left: Math.max(0, left - box.clientWidth / 2), behavior: "smooth" });
    }
  }, [cursor]);
  const hasNextDecision = steps.some((s, k) => k > cursor && s.decision !== null);
  return (
    <div className="rv-tl" data-testid="review-timeline">
      <div className="rv-tl-ctl">
        <button type="button" className="rv-tl-btn" data-testid="review-step-prev" aria-label={tr("Previous step", "上一步")} disabled={cursor <= 0} onClick={() => onGo(cursor - 1)}>◀</button>
        <button type="button" className="rv-tl-btn is-main" data-testid="review-play" aria-label={playing ? tr("Pause", "暂停") : tr("Play", "播放")} onClick={onPlay}>{playing ? "❚❚" : "▶"}</button>
        <button type="button" className="rv-tl-btn" data-testid="review-step-next" aria-label={tr("Next step", "下一步")} disabled={cursor >= steps.length - 1} onClick={() => onGo(cursor + 1)}>▶︎</button>
        <button type="button" className="ap-chip" data-testid="review-next-decision" disabled={!hasNextDecision} onClick={onNextDecision}>{tr("Next decision ⏭", "下个决策 ⏭")}</button>
        <span className="bar-sp" />
        {extra}
      </div>
      <div className="rv-tl-track" ref={track}>
        <span className="rv-tl-street">{STREET_LABEL.preflop}</span>
        {steps.map((s, i) => {
          const cur = i === cursor ? " is-cur" : "";
          const past = i < cursor ? " is-past" : "";
          if (s.kind === "board") {
            return <button key={i} type="button" className={`rv-tl-street is-btn${cur}${past}`} data-testid={`review-street-${s.street}`} onClick={() => onGo(i)}>{STREET_LABEL[s.street]}</button>;
          }
          if (s.kind === "end") {
            return <button key={i} type="button" className={`rv-tl-end${cur}${past}`} data-testid="review-step-end" aria-label={tr("Result", "结果")} onClick={() => onGo(i)}>◆</button>;
          }
          const d = s.decision !== null ? decisions.find((x) => x.index === s.decision) : undefined;
          const g = d ? gradeOf(d) : null;
          const hero = s.seat === heroSeat;
          const actor = s.frame.seats.find((x) => x.seat === s.seat);
          const label = d ? tr(`Your decision · ${d.actionText}`, `你的决策 · ${d.actionText}`) : `${hero ? tr("You", "你") : actor?.name ?? tr("Opponent", "对手")} · ${actor?.lastAct ? ACT_TEXT[actor.lastAct] : tr("Action", "动作")}`;
          return (
            <button
              key={i}
              type="button"
              className={`rv-tl-dot${hero ? " is-hero" : ""}${d ? ` is-dec ${g ? `g-${g}` : "g-none"}` : ""}${cur}${past}`}
              data-testid={d ? `review-dot-${d.index}` : undefined}
              aria-label={label}
              title={label}
              onClick={() => onGo(i)}
            />
          );
        })}
      </div>
      <details className="rv-tl-help">
        <summary aria-label={tr("How to read the timeline", "时间轴怎么看")}>?</summary>
        <p className="rv-tl-legend">{tr(
          "Each dot is an action: large colored dots are your decisions (color = grade), small dots are other players. Tap one to jump there.",
          "每个点是一次动作：带颜色的大点是你的决策（颜色 = 评级），小点是其他人；点一下跳到那一步。",
        )}</p>
      </details>
    </div>
  );
}
