import { useEffect, useState, type ReactNode } from "react";
import type { NumberRef, TextSeg } from "@pp/explain";
import type { ActionKind } from "@pp/coach";
import type { GameView } from "../game/controller";
import type { AssistLevel, CoachMode } from "../settings";
import { InlayBar } from "../ui/InlayBar";

const ACTION_CLASS: Record<ActionKind, string> = {
  fold: "hud-fold",
  check: "hud-check",
  call: "hud-call",
  bet: "hud-raise",
  raise: "hud-raise",
  allin: "hud-allin",
};

const ACTION_LABEL: Record<ActionKind, string> = {
  fold: "弃牌",
  check: "过牌",
  call: "跟注",
  bet: "下注",
  raise: "加注",
  allin: "全下",
};

const GRADE_LABEL = {
  best: "最佳",
  ok: "可接受",
  mistake: "失误",
  blunder: "大错",
} as const;

interface Props {
  view: GameView;
  mode: CoachMode;
  assist: AssistLevel;
  compact?: boolean;
  expanded?: boolean;
  onExpand?: () => void;
  onCollapse?: () => void;
  onMode: (mode: CoachMode) => void;
  onAssist: (level: AssistLevel) => void;
  onOpenPro: () => void;
}

export function CoachPanel({
  view,
  mode,
  assist,
  compact = false,
  expanded = true,
  onExpand,
  onCollapse,
  onMode,
  onAssist,
  onOpenPro,
}: Props) {
  const explanation = view.explanation;
  const review = view.decisionReview;
  const currentAssist = view.assistLevel ?? assist;
  const [whyOpen, setWhyOpen] = useState(mode === "pro");
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [number, setNumber] = useState<NumberRef | null>(null);
  const [term, setTerm] = useState<string | null>(null);
  const [guess, setGuess] = useState("");
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    setWhyOpen(mode === "pro");
    setLedgerOpen(false);
  }, [mode, view.handId, view.street]);

  useEffect(() => {
    setGuess("");
    setRevealed(false);
  }, [view.advice, view.handId, view.street]);

  const showDetails = mode === "pro" || whyOpen;
  const canReveal = currentAssist !== "L1" && view.explanation !== null;
  const masked = currentAssist === "L2" && view.waitingForHero && !revealed;

  if (compact && !expanded) {
    return (
      <section className="hud-panel hud-panel--compact" data-testid="hud" data-assist={currentAssist} data-assist-mode={view.assistAuto ? "auto" : "manual"}>
        <div className="hud-compact-head">
          <span className="hud-title">实时 HUD</span>
          <span className="hud-badges">
            <span className="hud-source" data-testid="hud-source">{explanation?.source ?? "—"}</span>
            <span className="hud-assist">{view.assistAuto ? "自动" : "手动"} · {currentAssist}</span>
          </span>
        </div>
        <div className="hud-compact-summary">
          <b>
            {view.result
              ? `本手 ${signedBb(view.result.heroProfitBb ?? 0)} · ${view.result.byFold ? "收下底池" : "摊牌"}`
              : view.coachPending
                ? "正在计算建议…"
                : masked
                  ? "先猜：你的胜率大约几成？"
                  : explanation?.headline ?? "等待下一次决策"}
          </b>
          {explanation && !masked && !view.result ? <FrequencyBar explanation={explanation} simple selectedAction={review?.heroAction.kind} /> : null}
        </div>
        <button type="button" className="hud-grip" data-testid="hud-grip" onClick={onExpand} aria-label="展开教练面板">
          <span />
        </button>
      </section>
    );
  }

  return (
    <section className="hud-panel" data-testid="hud" data-assist={currentAssist} data-assist-mode={view.assistAuto ? "auto" : "manual"} data-mode={mode}>
      <header className="hud-head">
        <div className="hud-head-title">
          <b>实时 HUD</b>
          <span className="hud-source" data-testid="hud-source">{explanation?.source ?? (view.coachPending ? "…" : "—")}</span>
          {explanation?.approx ? <span className="hud-approx">近似{explanation.approximations.length ? `：${explanation.approximations.join("；")}` : ""}</span> : null}
        </div>
        <div className="hud-mode-switch" role="group" aria-label="教练显示模式">
          <button type="button" className={mode === "simple" ? "on" : ""} data-testid="coach-mode-simple" aria-pressed={mode === "simple"} onClick={() => onMode("simple")}>简明</button>
          <button type="button" className={mode === "pro" ? "on" : ""} data-testid="coach-mode-pro" aria-pressed={mode === "pro"} onClick={() => onMode("pro")}>专业</button>
        </div>
      </header>

      <div className="hud-toolbar">
        <span>辅助档位 · {view.assistAuto ? "自动" : "手动"}</span>
        <div className="hud-assist-switch" role="group" aria-label="辅助档位">
          {(["L1", "L2", "L3"] as AssistLevel[]).map((level) => (
            <button type="button" key={level} className={!view.assistAuto && currentAssist === level ? "on" : ""} data-testid={`assist-${level}`} aria-pressed={!view.assistAuto && currentAssist === level} onClick={() => { window.dispatchEvent(new Event("pixel-poker:coach-assist-manual")); onAssist(level); }}>
              {level}
            </button>
          ))}
          <button
            type="button"
            className={view.assistAuto ? "on" : ""}
            data-testid="assist-auto"
            aria-pressed={view.assistAuto === true}
            onClick={() => window.dispatchEvent(new Event("pixel-poker:coach-assist-auto"))}
          >
            自动
          </button>
        </div>
        {onCollapse ? <button type="button" className="hud-collapse" data-testid="hud-collapse" onClick={onCollapse}>收起</button> : null}
      </div>

      {!view.explanation && !view.coachPending && view.coachError ? (
        <div className="hud-empty" data-testid="hud-no-advice">这一步暂无建议</div>
      ) : null}

      {currentAssist === "L1" && view.waitingForHero ? (
        <div className="hud-l1" data-testid="hud-hidden">
          <b>L1 无辅助</b>
          <p>先按自己的判断行动，行动后看点评卡。</p>
        </div>
      ) : view.coachPending ? (
        <div className="hud-pending" data-testid="hud-pending">正在计算建议…可以先行动。</div>
      ) : masked ? (
        <div className="hud-l2-guess" data-testid="l2-guess">
          <div className="hud-mask"><span>结论已遮住</span><i /></div>
          <label htmlFor="hud-equity-guess">先猜：你的胜率大约几成？</label>
          <div className="hud-guess-row">
            <input id="hud-equity-guess" data-testid="equity-guess" inputMode="decimal" value={guess} onChange={(event) => setGuess(event.target.value)} placeholder="例如 30" />
            <span>%</span>
            <button type="button" className="hud-action-button" data-testid="reveal-equity" onClick={() => setRevealed(true)}>揭晓</button>
          </div>
          <small>{guess.trim() ? "点击揭晓后显示完整建议。" : "可以直接行动，行动后也会自动揭晓。"}</small>
        </div>
      ) : explanation ? (
        <div className="hud-content">
          <div className="hud-verdict" data-testid="hud-verdict">
            <b data-testid="hud-headline">{explanation.headline}</b>
            <span data-testid="hud-reason">{explanation.reason}</span>
          </div>

          <FrequencyBar explanation={explanation} simple={mode === "simple"} onNumber={setNumber} selectedAction={review?.heroAction.kind} />

          {explanation.mantra ? (
            <div className="hud-mantra" data-testid="hud-mantra"><span>口诀</span><b>{explanation.mantra.text}</b></div>
          ) : null}

          <div className={`hud-why${showDetails ? " open" : ""}`}>
            <button type="button" className="hud-why-toggle" data-testid="why-toggle" aria-expanded={showDetails} onClick={() => setWhyOpen((value) => !value)}>
              为什么 {showDetails ? "▾" : "▸"}
            </button>
            {showDetails ? (
              <div className="hud-chain" data-testid="hud-chain">
                {explanation.chain.map((step, index) => (
                  <ChainStepView key={step.id} index={index} step={step} numbers={explanation.numbers} ledgerOpen={ledgerOpen} onLedger={() => setLedgerOpen((value) => !value)} onNumber={setNumber} onTerm={setTerm} />
                ))}
              </div>
            ) : null}
          </div>

          {explanation.counterfactual ? <div className="hud-counterfactual" data-testid="hud-counterfactual"><span>{renderSegments(explanation.counterfactual, explanation.numbers, setNumber, setTerm)}</span></div> : null}

          <div className="hud-actions-row">
            <button
              type="button"
              className="hud-pro-button"
              data-testid="pro-view-button"
              onClick={() => {
                if (mode === "simple") setWhyOpen(true);
                else onOpenPro();
              }}
              disabled={mode === "pro" && (!view.advice || !view.coachObservation)}
            >
              {mode === "simple" ? "展开讲解" : "专业视图"}
            </button>
          </div>
        </div>
      ) : null}

      {review ? <DecisionReviewCard review={review} numbers={review.numbers} onNumber={setNumber} onTerm={setTerm} /> : null}

      {!view.waitingForHero && !review && view.phase !== "hand-end" && !view.coachPending ? (
        <div className="hud-waiting">下一次轮到你时，建议会出现在这里。</div>
      ) : null}

      {number ? <NumberModal number={number} onClose={() => setNumber(null)} /> : null}
      {term ? <TermModal term={term} onClose={() => setTerm(null)} /> : null}
    </section>
  );
}

function FrequencyBar({ explanation, simple, onNumber, selectedAction }: { explanation: NonNullable<GameView["explanation"]>; simple: boolean; onNumber?: (number: NumberRef) => void; selectedAction?: ActionKind }) {
  const visible = explanation.freqBar.filter((segment) => segment.freq > 0.0005);
  return (
    <div className="hud-frequency" data-testid="hud-frequency">
      <div data-testid="freq-bar">
        <InlayBar
          segments={visible.map((segment) => ({ label: segment.label, value: segment.freq, color: `var(--${ACTION_CLASS[segment.kind]})` }))}
          trusted={!explanation.approx}
          selectedIndex={selectedAction ? visible.findIndex((segment) => segment.kind === selectedAction) : undefined}
          ariaLabel="GTO 行动混合频率"
        />
      </div>
      <div className="hud-frequency-legend">
        {visible.map((segment) => <span key={`${segment.kind}-${segment.action.to ?? ""}`} className="hud-frequency-item"><i className={ACTION_CLASS[segment.kind]} /><button type="button" className="hud-number" data-testid={`freq-num-${segment.kind}`} onClick={() => onNumber?.(makeFreqNumber(segment))}>{simple ? `100 次里约 ${Math.round(segment.freq * 100)} 次${ACTION_LABEL[segment.kind]}` : `${segment.label} ${formatPercent(segment.freq)}`}</button>{!simple && segment.ev !== null ? <button type="button" className="hud-number" onClick={() => onNumber?.(makeEvNumber(segment))}>{formatEv(segment.ev)}</button> : null}</span>)}
      </div>
      {explanation.mixed ? <span className="hud-mixed-note">混合，正常：按配比行动才能不让对手猜透。</span> : null}
    </div>
  );
}

function makeEvNumber(segment: { label: string; ev: number | null }): NumberRef {
  return {
    id: `ev-${segment.label}`,
    value: segment.ev ?? 0,
    unit: "chips",
    display: { simple: formatEv(segment.ev ?? 0), pro: formatEv(segment.ev ?? 0) },
    formula: "求解器节点 EV",
    substituted: `${segment.label} = ${formatEv(segment.ev ?? 0)} 筹码`,
    source: "@pp/advisor · 当前解库节点",
  };
}

function makeFreqNumber(segment: { kind: ActionKind; freq: number; label: string }): NumberRef {
  return {
    id: `freq-${segment.kind}`,
    value: segment.freq,
    unit: "prob",
    display: { simple: `100 次里约 ${Math.round(segment.freq * 100)} 次`, pro: formatPercent(segment.freq) },
    formula: "策略频率",
    substituted: `${segment.label} = ${formatPercent(segment.freq)}`,
    source: "@pp/advisor · 当前解库节点",
  };
}

function formatPercent(value: number): string { return `${(value * 100).toFixed(1)}%`; }
function formatEv(value: number): string { return `${value >= 0 ? "+" : ""}${value.toFixed(1)}`; }
function signedBb(value: number): string { return `${value >= 0 ? "+" : ""}${value.toFixed(2)}bb`; }

function ChainStepView({ step, index, numbers, ledgerOpen, onLedger, onNumber, onTerm }: { step: NonNullable<GameView["explanation"]>["chain"][number]; index: number; numbers: Record<string, NumberRef>; ledgerOpen: boolean; onLedger: () => void; onNumber: (number: NumberRef) => void; onTerm: (term: string) => void }) {
  return (
    <div className={`hud-chain-step${step.verdict ? " verdict" : ""}`} data-testid={`chain-step-${index}`}>
      <span className="hud-step-index">{index + 1}</span>
      <div className="hud-step-body">{renderSegments(step.text, numbers, onNumber, onTerm)}</div>
      {step.detail?.kind === "ledger" ? <button type="button" className="hud-detail-link" data-testid={`ledger-toggle-${step.id}`} onClick={onLedger}>{ledgerOpen ? "收起账本" : "展开账本"}</button> : null}
      {step.detail?.kind === "outs" ? <details className="hud-details"><summary>看具体 outs</summary><div>{step.detail.groups.map((group) => <span key={group.key} className="hud-outs-group"><b>{group.label}</b>{group.cards.join("、")}</span>)}</div></details> : null}
      {step.detail?.kind === "text" ? <details className="hud-details"><summary>看细节</summary><div>{renderSegments(step.detail.text, numbers, onNumber, onTerm)}</div></details> : null}
      {step.detail?.kind === "ledger" && ledgerOpen ? <LedgerView ledger={step.detail.ledger} /> : null}
    </div>
  );
}

function LedgerView({ ledger }: { ledger: NonNullable<GameView["explanation"]>["chain"][number]["detail"] & { kind: "ledger" } extends { ledger: infer L } ? L : never }) {
  return <div className="hud-ledger" data-testid="ledger"><span>{ledger.trials} 次：赢 {ledger.wins.toFixed(2)} 次 × {ledger.winAmount} = +{ledger.plus.toFixed(2)}</span><span>输 {ledger.losses.toFixed(2)} 次 × {ledger.loseAmount} = −{ledger.minus.toFixed(2)}</span><b>净赚约 +{ledger.net.toFixed(2)}，平均每次 +{ledger.perTrial.toFixed(2)}</b><small>{ledger.scope}</small></div>;
}

function renderSegments(segments: TextSeg[], numbers: Record<string, NumberRef>, onNumber: (number: NumberRef) => void, onTerm: (term: string) => void): ReactNode {
  return segments.map((segment, index) => {
    if (segment.t === "text") return <span key={index}>{normalizeTextSegment(segment.text, index, segments, numbers)}</span>;
    if (segment.t === "term") return <button type="button" className="hud-term" key={index} onClick={() => onTerm(segment.text)}>{segment.text}</button>;
    const number = numbers[segment.id];
    return number ? <button type="button" className="hud-number" key={index} data-testid={`number-${number.id}`} onClick={() => onNumber(number)}>{number.display.simple}</button> : null;
  });
}

/** 注入 fixture 允许把单位写进 display；避免模板再接一个「张」时出现重复单位。 */
function normalizeTextSegment(text: string, index: number, segments: TextSeg[], numbers: Record<string, NumberRef>): string {
  if (index === 0) return text;
  const previous = segments[index - 1];
  if (!previous || previous.t !== "num") return text;
  const number = numbers[previous.id];
  if (number?.unit !== "count" || !number.display.simple.trimEnd().endsWith("张")) return text;
  return text.replace(/^(\s*)张(?=\s|outs|牌|$)/, "$1");
}

function DecisionReviewCard({ review, numbers, onNumber, onTerm }: { review: NonNullable<GameView["decisionReview"]>; numbers: Record<string, NumberRef>; onNumber: (number: NumberRef) => void; onTerm: (term: string) => void }) {
  return (
    <section className="hud-review" data-testid="review-card">
      <div className="hud-review-head"><b>行动后点评</b><span className={`hud-grade hud-grade--${review.grade}`} data-testid="rating-badge">{GRADE_LABEL[review.grade]}</span></div>
      <div className="hud-review-action">你选了 <strong className={ACTION_CLASS[review.heroAction.kind]}>{review.heroAction.label}</strong> · GTO 最常选：{review.bestLabel}</div>
      <p className="hud-review-reason">{renderSegments(review.reason, numbers, onNumber, onTerm)}</p>
      {review.mixed ? <div className="hud-review-mixed">混合，正常：这个动作在 GTO 配比里，长期 EV 不吃亏。</div> : null}
      {review.evLossBb100 ? <div className="hud-review-loss">每 100 手多输 <button type="button" className="hud-number" onClick={() => onNumber(review.evLossBb100!)}>{review.evLossBb100.display.simple}</button>{review.evLossPotPct ? <>（底池 <button type="button" className="hud-number" onClick={() => onNumber(review.evLossPotPct!)}>{review.evLossPotPct.display.simple}</button>）</> : null}</div> : null}
      {review.notes.map((note) => <small key={note}>{note}</small>)}
    </section>
  );
}

function NumberModal({ number, onClose }: { number: NumberRef; onClose: () => void }) {
  return <div className="hud-modal-backdrop" role="dialog" aria-modal="true" aria-label="怎么算出来的" data-testid="formula-modal" onClick={onClose}><div className="hud-modal" onClick={(event) => event.stopPropagation()}><div className="hud-modal-head"><b>怎么算出来的</b><button type="button" onClick={onClose} aria-label="关闭">×</button></div><h3>{number.display.pro}</h3>{number.formula ? <div><span>公式</span><code>{number.formula}</code></div> : null}{number.substituted ? <div><span>代入</span><code>{number.substituted}</code></div> : null}<p>数据来源：{number.source}</p></div></div>;
}

function TermModal({ term, onClose }: { term: string; onClose: () => void }) {
  return <div className="hud-modal-backdrop" role="dialog" aria-modal="true" aria-label={term} onClick={onClose}><div className="hud-modal" onClick={(event) => event.stopPropagation()}><div className="hud-modal-head"><b>{term}</b><button type="button" onClick={onClose} aria-label="关闭">×</button></div><p>{term}：这是当前局面里用来判断行动的术语。手册跳转待接入。</p></div></div>;
}
