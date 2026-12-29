// 教练面板（PLAN 6.5.7 + 10.1）：局面已经画在牌桌上，这里只回答「为什么」。
// 顺序固定：点评（选完之后）→ 结论一句话 → 频率条 → 口诀 → 为什么 ▸（推理链、账本、反事实）。
import { useEffect, useState, type ReactNode } from "react";
import type { ActionKind } from "@pp/coach";
import { formatDecisionLoss, type DecisionReview, type Explanation, type Ledger, type NumberRef, type TextSeg } from "@pp/explain";
import type { CoachMode } from "../settings";
import { gradeLabel } from "../table/PokerTable";
import { tr } from "../i18n";
import { useLicense } from "../pro/license";
import { openUpgrade } from "../pro/ProLock";
import "./coach.css";

const KIND_COLOR: Record<ActionKind, string> = {
  fold: "var(--a-fold-fill)",
  check: "var(--a-call-fill)",
  call: "var(--a-call-fill)",
  bet: "var(--a-raise-fill)",
  raise: "var(--a-raise-fill)",
  allin: "var(--a-allin-fill)",
};

function sourceText(layer: string): string {
  switch (layer) {
    case "L1":
      return tr("Preflop charts", "翻前表");
    case "L2":
      return tr("Flop solve library", "翻牌解库");
    case "L3":
      return tr("Live WASM solve", "实时求解");
    case "L4":
      return tr("Heuristic", "启发式");
    default:
      return layer;
  }
}

export interface CoachProps {
  explanation: Explanation | null;
  review: DecisionReview | null;
  pending?: boolean;
  error?: string | null;
  /** 行动前不给提示（L1，或 L2 还没揭晓）。 */
  hidden?: boolean;
  /** L2：先猜胜率再揭晓。 */
  guess?: { onReveal: () => void } | null;
  mode: CoachMode;
  onMode?: (mode: CoachMode) => void;
  runout?: ReactNode;
  onOpenRange?: (() => void) | null;
  /** 空闲时的提示（还没轮到你）。 */
  idleHint?: string;
  testId?: string;
}

export function Coach({ explanation, review, pending, error, hidden, guess, mode, onMode, onOpenRange, runout, idleHint, testId = "hud" }: CoachProps) {
  const [whyOpen, setWhyOpen] = useState(mode === "pro");
  const [number, setNumber] = useState<NumberRef | null>(null);
  const [term, setTerm] = useState<string | null>(null);

  useEffect(() => {
    setWhyOpen(mode === "pro");
  }, [mode, explanation]);

  const showExplanation = explanation && !hidden;
  return (
    <section className="cz" data-testid={testId} data-mode={mode}>
      {review ? <ReviewLine review={review} onNumber={setNumber} onTerm={setTerm} /> : null}

      {runout}
      {hidden && !review ? (
        guess ? (
          <GuessBox onReveal={guess.onReveal} />
        ) : (
          <p className="cz-quiet" data-testid="hud-hidden">{tr("Play your own read first. After you act, the GTO answer appears on the action buttons.", "先按自己的判断打。选完以后，答案会出现在你按下的那排按钮上。")}</p>
        )
      ) : null}

      {!hidden && pending && !explanation ? <p className="cz-quiet" data-testid="hud-pending">{tr("Solving… you can act now.", "正在计算建议…可以先行动。")}</p> : null}
      {!hidden && !pending && !explanation && error ? <p className="cz-quiet" data-testid="hud-no-advice">{error}</p> : null}
      {!explanation && !pending && !error && !review && !hidden ? <p className="cz-quiet">{idleHint ?? tr("When it's your turn, this panel explains the why behind the play.", "轮到你时，这里会讲这一步为什么这样打。")}</p> : null}

      {showExplanation ? (
        <div className="cz-body">
          <div className="cz-sechead"><span className="eyebrow">{explanation.fallback || explanation.source === "L4" ? tr("Rule of thumb", "经验参考") : tr("GTO strategy", "GTO 策略")}</span><SourceTag explanation={explanation} /></div>
          <div className="cz-head">
            <b className={`cz-verdict${explanation.fallback ? " is-rule" : ""}`} data-testid="hud-headline">{explanation.headline}</b>
            <span className="cz-reason" data-testid="hud-reason">{explanation.reason}</span>
          </div>
          {!explanation.fallback && explanation.source !== "L4" ? <FreqBar explanation={explanation} picked={review?.heroAction.kind} mode={mode} /> : null}
          {explanation.mantra ? <p className="cz-mantra" data-testid="hud-mantra"><span className="cz-mantra-k">{tr("Key idea", "口诀")}</span>{explanation.mantra.text}</p> : null}
          <div className="cz-why">
            <button type="button" className="cz-link" data-testid="why-toggle" aria-expanded={whyOpen} onClick={() => setWhyOpen((v) => !v)}>
              {tr("Why", "为什么")} {whyOpen ? "▾" : "▸"}
            </button>
            {whyOpen ? (
              <ol className="cz-chain" data-testid="hud-chain">
                {explanation.chain.map((step, i) => (
                  <ChainStep key={step.id} index={i} step={step} numbers={explanation.numbers} onNumber={setNumber} onTerm={setTerm} />
                ))}
              </ol>
            ) : null}
            {whyOpen && explanation.counterfactual ? (
              <p className="cz-counter" data-testid="hud-counterfactual"><span className="cz-counter-k">{tr("Flip it: ", "如果换一下：")}</span>{renderSegs(explanation.counterfactual, explanation.numbers, setNumber, setTerm)}</p>
            ) : null}
          </div>
          <div className="cz-tools">
            {onOpenRange ? <button type="button" className="cz-chip" data-testid="pro-view-button" onClick={onOpenRange}>{tr("Ranges & EV", "看范围")}</button> : null}
            {onMode ? (
              <span className="cz-seg" role="group" aria-label={tr("Coach depth", "讲解深度")}>
                <button type="button" aria-pressed={mode === "simple"} data-testid="coach-mode-simple" onClick={() => onMode("simple")}>{tr("Simple", "简明")}</button>
                <button type="button" aria-pressed={mode === "pro"} data-testid="coach-mode-pro" onClick={() => onMode("pro")}>{tr("Pro", "专业")}</button>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {number ? <NumberModal number={number} onClose={() => setNumber(null)} /> : null}
      {term ? <TermModal term={term} onClose={() => setTerm(null)} /> : null}
    </section>
  );
}

/** 免费用户刚犯了 ≥1bb 的错：这是 Pro 最有用的时刻，给一句价值提示（P1-13），不弹窗。 */
function ProNudge({ review }: { review: DecisionReview }) {
  const { pro } = useLicense();
  const lossBb = review.evLossBb?.value ?? 0;
  if (pro || review.mixed || (review.grade !== "mistake" && review.grade !== "blunder") || lossBb < 1) return null;
  return (
    <div className="cz-nudge" data-testid="pro-nudge">
      <span>{tr("Pro schedules spaced reviews for missed spots.", "Pro 可为错题安排间隔复习。")}</span>
      <button type="button" className="cz-chip" onClick={openUpgrade}>{tr("See Pro", "看看 Pro")}</button>
    </div>
  );
}

function SourceTag({ explanation }: { explanation: Explanation }) {
  return (
    <span className={`cz-source${explanation.source === "L4" ? " is-heuristic" : ""}`} data-testid="hud-source" data-layer={explanation.source} title={explanation.approximations.join(tr("; ", "；"))}>
      {sourceText(explanation.source)}{explanation.approx ? tr(" · approx.", " · 近似") : ""}
    </span>
  );
}

function ReviewLine({ review, onNumber, onTerm }: { review: DecisionReview; onNumber: (n: NumberRef) => void; onTerm: (t: string) => void }) {
  return (
    <div className={`cz-review g-line-${review.grade}`} data-testid="review-card" data-grade={review.grade}>
      <span className="eyebrow">{tr("Your decision", "你的决策")}</span>
      <div className="cz-review-top">
        <span className={`cz-badge g-${review.grade}`} data-testid="rating-badge">{gradeLabel(review.grade, review.ungradedReason)}</span>
        <span className="cz-review-act">{tr("You chose", "你选了")} <b>{review.heroAction.label}</b></span>
        {review.mixed ? <span className="cz-mixed">{tr("Mixed spot, fine", "混合，正常")}</span> : null}
        {review.disputed ? <span className="cz-mixed" data-testid="review-disputed" title={tr("Our preflop chart disagrees with mainstream solver charts for this hand, so the grade is capped at OK.", "这手牌我们的翻前表和主流解有出入，评级最多给到「可以」。")}>{tr("Chart disputed", "表有争议")}</span> : null}
      </div>
      <p className="cz-review-reason">{renderSegs(review.reason, review.numbers, onNumber, onTerm)}</p>
      <ProNudge review={review} />
      {review.evLossBb && review.evLossPotPct && !review.mixed && review.evLossBb.value > 0 ? (
        <p className="cz-review-loss" data-testid="review-loss">
          <button type="button" className="cz-num" onClick={() => onNumber(review.evLossBb!)}>
            {formatDecisionLoss(review.evLossBb.value, review.evLossPotPct.value)}
          </button>
        </p>
      ) : null}
    </div>
  );
}

function FreqBar({ explanation, picked, mode }: { explanation: Explanation; picked?: ActionKind | undefined; mode: CoachMode }) {
  const segs = explanation.freqBar.filter((s) => s.freq > 0.0005);
  return (
    <div className="cz-freq" data-testid="hud-frequency">
      <div className="cz-bar" data-testid="freq-bar" role="img" aria-label={segs.map((s) => `${s.label} ${Math.round(s.freq * 100)}%`).join(tr(", ", "，"))}>
        {segs.map((s) => (
          <span key={`${s.kind}${s.action.to ?? ""}`} className={picked === s.kind ? "is-picked" : ""} style={{ width: `${s.freq * 100}%`, background: KIND_COLOR[s.kind] }}>
            {s.freq >= 0.12 ? `${Math.round(s.freq * 100)}%` : ""}
          </span>
        ))}
      </div>
      <div className="cz-legend">
        {segs.map((s) => (
          <span key={`${s.kind}${s.action.to ?? ""}`} className={picked === s.kind ? "is-picked" : ""}>
            <i style={{ background: KIND_COLOR[s.kind] }} />
            <b>{s.label}</b>
            <span className="cz-lf">{mode === "pro" ? `${(s.freq * 100).toFixed(1)}%` : `${Math.round(s.freq * 100)}%`}</span>
            {mode === "pro" && s.evBb !== null ? <em>EV {s.evBb >= 0 ? "+" : "−"}{Math.abs(s.evBb).toFixed(2)}bb</em> : null}
          </span>
        ))}
      </div>
      {explanation.mixed ? <p className="cz-note">{tr(
        `This is a mixed strategy: ${mixedCount(segs) > 2 ? `all ${mixedCount(segs)} plays` : "both plays"} are correct. Mixing them at these frequencies keeps you unexploitable.`,
        `这是一个配比：${mixedCount(segs) > 2 ? `${mixedCount(segs)} 种打法` : "两种打法"}都对，按比例混着打，对手才猜不透。`,
      )}</p> : null}
    </div>
  );
}

/** 配比里真正常用的动作数（≥5% 才算一种打法）。 */
function mixedCount(segs: { freq: number }[]): number {
  return Math.max(2, segs.filter((s) => s.freq >= 0.05).length);
}

function GuessBox({ onReveal }: { onReveal: () => void }) {
  const [value, setValue] = useState("");
  return (
    <div className="cz-guess" data-testid="l2-guess">
      <label htmlFor="cz-guess-input">{tr("Guess first: out of 10 runouts, how many does this hand win?", "先猜：这手牌 10 次里能赢几次？")}</label>
      <div>
        <input id="cz-guess-input" data-testid="equity-guess" inputMode="decimal" value={value} placeholder={tr("e.g. 3", "例如 3")} onChange={(e) => setValue(e.target.value)} />
        <button type="button" className="cz-chip is-on" data-testid="reveal-equity" onClick={onReveal}>{tr("Reveal", "揭晓")}</button>
      </div>
      <small>{tr("Or just act; the answer reveals after.", "也可以直接行动，行动后自动揭晓。")}</small>
    </div>
  );
}

function ChainStep({ step, index, numbers, onNumber, onTerm }: { step: Explanation["chain"][number]; index: number; numbers: Record<string, NumberRef>; onNumber: (n: NumberRef) => void; onTerm: (t: string) => void }) {
  const [open, setOpen] = useState(false);
  const detail = step.detail;
  return (
    <li className={step.verdict ? "is-verdict" : ""} data-testid={`chain-step-${index}`}>
      <span>{renderSegs(step.text, numbers, onNumber, onTerm)}</span>
      {detail ? (
        <button type="button" className="cz-link cz-more" data-testid={detail.kind === "ledger" ? `ledger-toggle-${step.id}` : undefined} onClick={() => setOpen((v) => !v)}>
          {open ? tr("Hide", "收起") : detail.kind === "ledger" ? tr("Show the EV math", "算成 EV") : detail.kind === "outs" ? tr("Which cards", "是哪些牌") : tr("Details", "细节")}
        </button>
      ) : null}
      {open && detail?.kind === "ledger" ? <LedgerView ledger={detail.ledger} /> : null}
      {open && detail?.kind === "outs" ? (
        <div className="cz-outs">
          {detail.groups.map((g) => (
            <div key={g.key}><b>{g.label}</b><span>{g.cards.join(" ")}</span></div>
          ))}
        </div>
      ) : null}
      {open && detail?.kind === "text" ? <p className="cz-detail">{renderSegs(detail.text, numbers, onNumber, onTerm)}</p> : null}
    </li>
  );
}

function LedgerView({ ledger }: { ledger: Ledger }) {
  return (
    <div className="cz-ledger" data-testid="ledger">
      <span>{tr(`Call ${ledger.trials} times: win ${ledger.wins.toFixed(2)} × ${ledger.winAmount} = +${ledger.plus.toFixed(0)}`, `跟 ${ledger.trials} 次：赢 ${ledger.wins.toFixed(2)} 次 × ${ledger.winAmount} = +${ledger.plus.toFixed(0)}`)}</span>
      <span>{tr(`Lose ${ledger.losses.toFixed(2)} × ${ledger.loseAmount} = −${ledger.minus.toFixed(0)}`, `输 ${ledger.losses.toFixed(2)} 次 × ${ledger.loseAmount} = −${ledger.minus.toFixed(0)}`)}</span>
      <b>{tr("Net EV about ", "净赚约 ")}{ledger.net >= 0 ? "+" : "−"}{Math.abs(ledger.net).toFixed(0)}{tr(", average per call ", "，平均每次 ")}{ledger.perTrial >= 0 ? "+" : "−"}{Math.abs(ledger.perTrial).toFixed(1)}</b>
      <small>{ledger.scope}</small>
    </div>
  );
}

export function renderSegs(segs: readonly TextSeg[], numbers: Record<string, NumberRef>, onNumber: (n: NumberRef) => void, onTerm: (t: string) => void): ReactNode {
  return segs.map((seg, i) => {
    if (seg.t === "text") return <span key={i}>{dedupeUnit(seg.text, i, segs, numbers)}</span>;
    if (seg.t === "term") return <button type="button" key={i} className="cz-term" onClick={() => onTerm(seg.text)}>{seg.text}</button>;
    const n = numbers[seg.id];
    return n ? <button type="button" key={i} className="cz-num" data-testid={`number-${n.id}`} onClick={() => onNumber(n)}>{n.display.simple}</button> : null;
  });
}

/** 数字的显示里已经带了「张」时，模板后面紧跟的「张」去掉。 */
function dedupeUnit(text: string, index: number, segs: readonly TextSeg[], numbers: Record<string, NumberRef>): string {
  const prev = segs[index - 1];
  if (!prev || prev.t !== "num") return text;
  const n = numbers[prev.id];
  if (n?.unit !== "count" || !n.display.simple.trimEnd().endsWith("张")) return text;
  return text.replace(/^(\s*)张(?=\s|outs|牌|$)/, "$1");
}

function NumberModal({ number, onClose }: { number: NumberRef; onClose: () => void }) {
  return (
    <div className="cz-modal-bg" role="dialog" aria-modal="true" aria-label={tr("How this was computed", "怎么算出来的")} data-testid="formula-modal" onClick={onClose}>
      <div className="cz-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cz-modal-head"><b>{tr("How this was computed", "怎么算出来的")}</b><button type="button" onClick={onClose} aria-label={tr("Close", "关闭")}>×</button></div>
        <p className="cz-modal-big">{number.display.pro}</p>
        {number.formula ? <p><span>{tr("Formula", "公式")}</span><code>{number.formula}</code></p> : null}
        {number.substituted ? <p><span>{tr("Plugged in", "代入")}</span><code>{number.substituted}</code></p> : null}
        <small>{tr("Source: ", "来源：")}{number.source}</small>
      </div>
    </div>
  );
}

function TermModal({ term, onClose }: { term: string; onClose: () => void }) {
  return (
    <div className="cz-modal-bg" role="dialog" aria-modal="true" aria-label={term} onClick={onClose}>
      <div className="cz-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cz-modal-head"><b>{term}</b><button type="button" onClick={onClose} aria-label={tr("Close", "关闭")}>×</button></div>
        <p>{tr("The Handbook has a full entry on this term.", "在《扑克手册》里有这一项的完整讲解。")}</p>
      </div>
    </div>
  );
}
