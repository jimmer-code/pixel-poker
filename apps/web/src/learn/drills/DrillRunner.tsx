// 单题作答器：题面 + 每种题型的专属作答 UI + 判分解释。
// 题型 UI 的答案都收敛成一个 number（choice = 选项下标，texture = 4 种组合的下标，
// 数值题 = 玩家输入的百分数 / 张数），交给 @pp/drills 的 grade() 判定。
import { useMemo, useState, type ReactNode } from "react";
import { grade, enumerateOuts, type Drill, type GradeResult } from "@pp/drills";
import type { Card } from "@pp/evaluator";
import { KIND_META } from "./session";
import type { LiveDrill, Mode } from "../types";
import { CardRow, PlayingCard, RichText } from "../components/Cards";
import { Num } from "../components/How";
import { answerText, answerUnit, explainChips } from "./explanations";
import { PreflopDiagram } from "./PreflopDiagram";
import { simpleify } from "../format";
import { tr } from "../../i18n";

export interface DrillRunnerProps {
  live: LiveDrill;
  mode: Mode;
  /** 第几题 / 共几题（错题本复习时不传） */
  index?: number;
  total?: number;
  onGraded: (live: LiveDrill, answer: number, result: GradeResult) => void;
  onNext: () => void;
  nextLabel?: string;
  /** 判分后附加信息（如错题本的下次复习时间） */
  extra?: ReactNode;
  onExit?: () => void;
  exitLabel?: string;
  /** E2E 专用：暴露答案与 outs 卡片，生产构建里 false */
  e2e: boolean;
}

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const SUIT_ROWS = [
  { suit: "s", glyph: "♠" },
  { suit: "h", glyph: "♥" },
  { suit: "d", glyph: "♦" },
  { suit: "c", glyph: "♣" },
];
const SUIT_CODE: Record<string, string> = { "♠": "s", "♥": "h", "♦": "d", "♣": "c" };

function cardsOf(value: string | undefined): string[] {
  if (!value) return [];
  return value.match(/.{2}/g) ?? [];
}

function glyphCards(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/([2-9TJQKA])([♠♥♦♣])/g)) {
    const suit = SUIT_CODE[m[2] ?? ""];
    if (suit) out.push(`${m[1]}${suit}`);
  }
  return out;
}

export function DrillRunner({
  live,
  mode,
  index,
  total,
  onGraded,
  onNext,
  nextLabel,
  extra,
  onExit,
  exitLabel,
  e2e,
}: DrillRunnerProps): ReactNode {
  const { drill } = live;
  const [answer, setAnswer] = useState<number | null>(null);
  const [inputText, setInputText] = useState("");
  const [textureRange, setTextureRange] = useState<"BTN" | "BB" | null>(null);
  const [textureNut, setTextureNut] = useState<"BTN" | "BB" | null>(null);
  const [outsPicked, setOutsPicked] = useState<Set<string>>(() => new Set());
  const [submitted, setSubmitted] = useState(false);
  const [result, setResult] = useState<GradeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState<string | null>(null);

  const board = cardsOf(typeof drill.meta["board"] === "string" ? drill.meta["board"] : undefined);
  const hero = cardsOf(typeof drill.meta["hero"] === "string" ? drill.meta["hero"] : undefined);
  const villain = cardsOf(typeof drill.meta["villain"] === "string" ? drill.meta["villain"] : undefined);

  const cleanOuts = useMemo<Card[]>(() => {
    if (drill.kind !== "outs") return [];
    try {
      return enumerateOuts(
        [hero[0] as Card, hero[1] as Card],
        [villain[0] as Card, villain[1] as Card],
        board as Card[],
      ).outs;
    } catch {
      return [];
    }
  }, [drill.kind, hero, villain, board]);

  const disabled = submitted;

  function submit(): void {
    if (submitted) return;
    let value: number | null = answer;
    if (drill.answerKind === "number") {
      const parsed = Number(inputText);
      value = inputText.trim() !== "" && Number.isFinite(parsed) ? parsed : null;
    } else if (drill.kind === "texture" && textureRange && textureNut) {
      value = textureRange === "BTN"
        ? textureNut === "BTN" ? 0 : 1
        : textureNut === "BTN" ? 3 : 2;
    }
    if (value === null) {
      setError(
        drill.kind === "texture"
          ? tr("Pick both range advantage and nut advantage before submitting.", "先选范围优势方和坚果优势方，再提交。")
          : tr("Choose an answer before submitting.", "先作答，再提交。"),
      );
      return;
    }
    setError(null);
    if (drill.kind === "outs") {
      const n = Number(inputText);
      if (Number.isFinite(n) && outsPicked.size !== n) {
        setMismatch(
          tr(
            `You selected ${outsPicked.size} card${outsPicked.size === 1 ? "" : "s"} on the grid, but entered ${n}.`,
            `你在网格上点了 ${outsPicked.size} 张牌，但填的是 ${n} 张。`,
          ),
        );
      }
    }
    const r = grade(drill, value);
    setAnswer(value);
    setResult(r);
    setSubmitted(true);
    onGraded(live, value, r);
  }

  const chips = result ? explainChips(drill, mode) : [];
  const userAnswer = result
    ? drill.kind === "texture"
      ? `${textureRange} / ${textureNut}`
      : drill.answerKind === "choice"
        ? drill.options?.[answer ?? -1] ?? String(answer)
        : `${answer}${answerUnit(drill)}`
    : "";

  const e2eAttrs: Record<string, string> = e2e
    ? {
        "data-answer":
          drill.answerKind === "choice"
            ? (drill.answer as number[]).join(",")
            : String(drill.answer),
        ...(drill.kind === "outs" ? { "data-out-cards": cleanOuts.join(",") } : {}),
      }
    : {};

  return (
    <div
      className="learn-card learn-card-drill"
      data-testid="drill-runner"
      data-kind={drill.kind}
      data-index={index}
      {...e2eAttrs}
    >
      <div className="learn-drill-head">
        <div>
          <div className="learn-kicker">
            {KIND_META[drill.kind].name} · {drill.difficulty === "easy" ? tr("Beginner", "入门") : drill.difficulty === "medium" ? tr("Intermediate", "进阶") : tr("Advanced", "挑战")}
            {index !== undefined && total !== undefined ? tr(` · #${index + 1} of ${total}`, ` · 第 ${index + 1}/${total} 题`) : ""}
          </div>
          <p className="learn-prompt" data-testid="drill-prompt">
            <RichText text={drill.prompt} />
          </p>
        </div>
        {onExit ? (
          <button type="button" className="learn-btn learn-btn-ghost learn-btn-sm" data-testid="exit-group" onClick={onExit}>
            {exitLabel ?? tr("Exit", "退出")}
          </button>
        ) : null}
      </div>

      <div className="learn-stage">
        {drill.kind === "preflop" ? <PreflopDiagram drill={drill} /> : null}
        {(drill.kind === "outs" || drill.kind === "equity") && board.length > 0 ? (
          <div className="learn-table-cards">
            <CardLabel label={tr("Board", "公共牌")} cards={board} size="md" />
            <CardLabel label={tr("Your hand", "你的手牌")} cards={hero} size="sm" />
            <CardLabel label={tr("Opponent hand", "对手手牌")} cards={villain} size="sm" />
          </div>
        ) : null}
        {(drill.kind === "pot-odds" || drill.kind === "mdf-bluff") ? (
          <PotVisual drill={drill} />
        ) : null}
        {drill.kind === "texture" ? <CardLabel label={tr("Flop", "翻牌")} cards={board} size="md" /> : null}
        {drill.kind === "blockers" ? (
          <div className="learn-blocker-board">
            <CardLabel label={tr("River board", "河牌圈公共牌")} cards={board} size="md" />
          </div>
        ) : null}
      </div>

      <div className="learn-answer">
        <div className="learn-answer-label">{tr("Your answer", "你的答案")}</div>
        {drill.kind === "preflop" ? (
          <PreflopAnswer
            drill={drill}
            selected={answer}
            disabled={disabled}
            onSelect={(i) => setAnswer(i)}
          />
        ) : null}
        {drill.kind === "outs" ? (
          <OutsAnswer
            drill={drill}
            board={board}
            hero={hero}
            villain={villain}
            picked={outsPicked}
            onToggle={(card) => {
              setOutsPicked((prev) => {
                const next = new Set(prev);
                if (next.has(card)) next.delete(card);
                else next.add(card);
                return next;
              });
            }}
            input={inputText}
            onInput={setInputText}
            disabled={disabled}
            submitted={submitted}
            cleanOuts={cleanOuts}
            onSubmit={submit}
          />
        ) : null}
        {(drill.kind === "equity" || drill.kind === "pot-odds" || drill.kind === "mdf-bluff") ? (
          <NumericAnswer
            drill={drill}
            input={inputText}
            onInput={setInputText}
            disabled={disabled}
            onSubmit={submit}
          />
        ) : null}
        {drill.kind === "texture" ? (
          <TextureAnswer
            range={textureRange}
            nut={textureNut}
            disabled={disabled}
            onRange={setTextureRange}
            onNut={setTextureNut}
          />
        ) : null}
        {drill.kind === "blockers" ? (
          <ChoiceAnswer
            drill={drill}
            selected={answer}
            disabled={disabled}
            onSelect={(i) => setAnswer(i)}
            renderOption={(text) => {
              const cards = glyphCards(text);
              return (
                <span className="learn-blocker-option">
                  {cards.length === 2 ? <CardRow cards={cards} size="sm" /> : text}
                </span>
              );
            }}
          />
        ) : null}

        {error ? <p className="learn-error">{error}</p> : null}

        {!submitted ? (
          <div className="learn-answer-actions">
            <button
              type="button"
              className="learn-btn learn-btn-primary"
              data-testid="answer-submit"
              onClick={submit}
            >
              {tr("Submit answer", "提交答案")}
            </button>
          </div>
        ) : null}
      </div>

      {result ? (
        <div className="learn-result" data-testid="grade-result" data-correct={result.correct}>
          <div className={`learn-verdict${result.correct ? " ok" : " bad"}`}>
            <b>{result.correct ? tr("✓ Correct", "✓ 答对了") : tr("✗ Incorrect", "✗ 答错了")}</b>
            <span className="learn-verdict-answer">
              {tr("Your answer: ", "你的答案：")}<b>{userAnswer}</b> · {tr("Answer: ", "标准答案：")}<b>{answerText(drill)}</b>
            </span>
          </div>
          {mismatch ? <p className="learn-mismatch">{mismatch}</p> : null}
          <p className="learn-explain" data-testid="grade-explanation">
            {simpleify(result.explanation, mode)}
          </p>
          {chips.length > 0 ? (
            <div className="learn-chips" aria-label={tr("Numbers in this spot — tap to see the math", "本题数字，可点开看算式")}>
              {chips.map((c) => (
                <Num key={c.id} spec={c.spec} testid={`num-${c.id}`}>
                  {c.text}
                </Num>
              ))}
            </div>
          ) : null}
          {extra}
          <div className="learn-answer-actions">
            <button
              type="button"
              className="learn-btn learn-btn-primary"
              data-testid="next-drill"
              onClick={onNext}
            >
              {nextLabel ?? (index !== undefined && total !== undefined && index + 1 >= total ? tr("See results", "看本组结果") : tr("Next", "下一题"))}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CardLabel({ label, cards, size }: { label: string; cards: readonly string[]; size: "xs" | "sm" | "md" }): ReactNode {
  return (
    <div className="learn-card-label">
      <span>{label}</span>
      {cards.length > 0 ? <CardRow cards={cards} size={size} /> : <span className="learn-muted">—</span>}
    </div>
  );
}

function PotVisual({ drill }: { drill: Drill }): ReactNode {
  const p = typeof drill.meta["p"] === "number" ? drill.meta["p"] : 0;
  const b = typeof drill.meta["b"] === "number" ? drill.meta["b"] : 0;
  const total = p + 2 * b;
  const bluff = drill.kind === "mdf-bluff" && drill.meta["ask"] === "bluff";
  return (
    <div className="learn-pot" aria-label={tr("Pot diagram", "底池示意")}>
      <div className="learn-pot-row">
        <span className="learn-pot-seg pot" style={{ flexGrow: Math.max(1, p) }}>
          <small>{tr("Pot", "底池")}</small>
          <b>{p}</b>
        </span>
        <span className="learn-pot-seg bet" style={{ flexGrow: Math.max(1, b) }}>
          <small>{bluff ? tr("Your bet", "你下注") : tr("Opponent bet", "对手下注")}</small>
          <b>{b}</b>
        </span>
        <span className="learn-pot-seg call" style={{ flexGrow: Math.max(1, b) }}>
          <small>{bluff ? tr("Opponent call", "对手跟注") : tr("Your call", "你跟注")}</small>
          <b>{b}</b>
        </span>
      </div>
      <p className="learn-pot-total">
        {bluff
          ? tr(`Final pot ${total}; risking ${b} to win ${p + b}`, `下注后底池 ${total}；你下 ${b} 去争 ${p + b}`)
          : tr(`Final pot ${total}; risking ${b} to win ${total}`, `跟注后争夺 ${total}；你出 ${b} 争 ${total}`)}
      </p>
    </div>
  );
}

function PreflopAnswer({
  drill,
  selected,
  disabled,
  onSelect,
}: {
  drill: Drill;
  selected: number | null;
  disabled: boolean;
  onSelect: (i: number) => void;
}): ReactNode {
  const accepted = drill.answerKind === "choice" ? (drill.answer as number[]) : [];
  return (
    <div className="learn-options">
      {(drill.options ?? []).map((label, i) => {
        const action = actionClass(label);
        const correct = disabled && accepted.includes(i);
        const picked = selected === i;
        return (
          <button
            key={label}
            type="button"
            data-testid={`option-${i}`}
            className={`learn-action-btn ${action}${picked ? " picked" : ""}${correct ? " correct" : ""}${disabled && picked && !accepted.includes(i) ? " wrong" : ""}`}
            disabled={disabled}
            onClick={() => onSelect(i)}
          >
            <span className="learn-action-glyph">{actionGlyph(action)}</span>
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function ChoiceAnswer({
  drill,
  selected,
  disabled,
  onSelect,
  renderOption,
}: {
  drill: Drill;
  selected: number | null;
  disabled: boolean;
  onSelect: (i: number) => void;
  renderOption?: (text: string) => ReactNode;
}): ReactNode {
  const accepted = drill.answerKind === "choice" ? (drill.answer as number[]) : [];
  return (
    <div className="learn-options learn-options-cards">
      {(drill.options ?? []).map((label, i) => {
        const correct = disabled && accepted.includes(i);
        const picked = selected === i;
        return (
          <button
            key={label}
            type="button"
            data-testid={`option-${i}`}
            className={`learn-choice-btn${picked ? " picked" : ""}${correct ? " correct" : ""}${disabled && picked && !accepted.includes(i) ? " wrong" : ""}`}
            disabled={disabled}
            onClick={() => onSelect(i)}
          >
            {renderOption ? renderOption(label) : label}
          </button>
        );
      })}
    </div>
  );
}

function TextureAnswer({
  range,
  nut,
  disabled,
  onRange,
  onNut,
}: {
  range: "BTN" | "BB" | null;
  nut: "BTN" | "BB" | null;
  disabled: boolean;
  onRange: (v: "BTN" | "BB") => void;
  onNut: (v: "BTN" | "BB") => void;
}): ReactNode {
  return (
    <div className="learn-texture-answer">
      <div className="learn-texture-row">
        <span className="learn-texture-label">{tr("Range advantage", "范围优势在")}</span>
        {(["BTN", "BB"] as const).map((v) => (
          <button
            key={v}
            type="button"
            data-testid={`texture-range-${v}`}
            className={`learn-seg-btn${range === v ? " on" : ""}`}
            disabled={disabled}
            onClick={() => onRange(v)}
          >
            {v}
          </button>
        ))}
      </div>
      <div className="learn-texture-row">
        <span className="learn-texture-label">{tr("Nut advantage", "坚果优势在")}</span>
        {(["BTN", "BB"] as const).map((v) => (
          <button
            key={v}
            type="button"
            data-testid={`texture-nut-${v}`}
            className={`learn-seg-btn${nut === v ? " on" : ""}`}
            disabled={disabled}
            onClick={() => onNut(v)}
          >
            {v}
          </button>
        ))}
      </div>
    </div>
  );
}

function NumericAnswer({
  drill,
  input,
  onInput,
  disabled,
  onSubmit,
}: {
  drill: Drill;
  input: string;
  onInput: (v: string) => void;
  disabled: boolean;
  onSubmit: () => void;
}): ReactNode {
  return (
    <div className="learn-numeric">
      <label className="learn-input-box">
        <input
          type="text"
          inputMode="decimal"
          className="learn-answer-input"
          data-testid="answer-input"
          value={input}
          disabled={disabled}
          placeholder={tr("Enter number", "键入数字")}
          onChange={(e) => onInput(e.target.value.replace(/[^\d.]/g, ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter") onSubmit();
          }}
          aria-label={tr(`Answer (${answerUnit(drill).trim()})`, `答案（${answerUnit(drill)}）`)}
        />
        <span className="learn-input-unit">{answerUnit(drill)}</span>
      </label>
      <span className="learn-muted learn-input-hint">
        {drill.kind === "equity"
          ? tr("Within ±5 points counts", "±5 个百分点以内算对")
          : drill.kind === "outs"
            ? tr("Must be the exact count", "必须是精确张数")
            : tr("Within ±1 point counts", "±1 个百分点以内算对")}
      </span>
    </div>
  );
}

function OutsAnswer({
  drill,
  board,
  hero,
  villain,
  picked,
  onToggle,
  input,
  onInput,
  disabled,
  submitted,
  cleanOuts,
  onSubmit,
}: {
  drill: Drill;
  board: readonly string[];
  hero: readonly string[];
  villain: readonly string[];
  picked: Set<string>;
  onToggle: (card: string) => void;
  input: string;
  onInput: (v: string) => void;
  disabled: boolean;
  submitted: boolean;
  cleanOuts: readonly Card[];
  onSubmit: () => void;
}): ReactNode {
  const dead = new Set<string>([...board, ...hero, ...villain]);
  const outSet = new Set<string>(cleanOuts);
  return (
    <div className="learn-outs">
      <div className="learn-outs-head">
        <span>{tr("Tap the outs you count on the grid (tap again to unselect)", "在牌面上点出你认为的 outs（点错可再点一下取消）")}</span>
        <span className="learn-outs-count">{tr(`${picked.size} selected`, `已点 ${picked.size} 张`)}</span>
      </div>
      <div className="learn-deck" data-testid="outs-grid" role="grid" aria-label={tr("52-card grid", "52 张牌网格")}>
        {SUIT_ROWS.map((row) => (
          <div className="learn-deck-row" key={row.suit}>
            <span className={`learn-deck-suit learn-suit-${row.suit}`}>{row.glyph}</span>
            {RANKS.map((rank) => {
              const card = `${rank}${row.suit}`;
              const isDead = dead.has(card);
              const isPicked = picked.has(card);
              const isOut = submitted && outSet.has(card);
              return (
                <button
                  key={card}
                  type="button"
                  role="gridcell"
                  className={`learn-deck-cell learn-suit-${row.suit}${isDead ? " dead" : ""}${isPicked ? " picked" : ""}${isOut ? " out" : ""}`}
                  data-card={card}
                  data-testid={`outs-card-${card}`}
                  disabled={isDead || disabled}
                  aria-pressed={isPicked}
                  aria-label={`${rank}${row.glyph}${isDead ? tr(" (seen)", "（已见）") : ""}`}
                  onClick={() => onToggle(card)}
                >
                  {rank}
                  <small>{row.glyph}</small>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="learn-numeric">
        <label className="learn-input-box">
          <input
            type="text"
            inputMode="numeric"
            className="learn-answer-input"
            data-testid="answer-input"
            value={input}
            disabled={disabled}
            placeholder={tr("Count", "共几张")}
            onChange={(e) => onInput(e.target.value.replace(/[^\d]/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") onSubmit();
            }}
            aria-label={tr("Clean outs count", "干净 outs 张数")}
          />
          <span className="learn-input-unit">{tr(" cards", "张")}</span>
        </label>
        <span className="learn-muted learn-input-hint">
          {tr("Enter card count; dirty outs that still lose to villain don't count", "答张数；能帮你成牌、但对手仍然更大的「脏 outs」不算")}
        </span>
      </div>
      {submitted ? (
        <p className="learn-outs-reveal">
          {tr(`${cleanOuts.length} clean out${cleanOuts.length === 1 ? "" : "s"}`, `干净 outs ${cleanOuts.length} 张`)}
          {cleanOuts.length > 0 && cleanOuts.length <= 10
            ? tr(`: ${cleanOuts.map((c) => `${c[0]}${SUIT_GLYPH[c[1] ?? ""] ?? ""}`).join(" ")}`, `：${cleanOuts.map((c) => `${c[0]}${SUIT_GLYPH[c[1] ?? ""] ?? ""}`).join(" ")}`)
            : ""}
        </p>
      ) : null}
    </div>
  );
}

const SUIT_GLYPH: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

function actionClass(label: string): string {
  const lower = label.toLowerCase();
  if (label.includes("弃") || lower.includes("fold")) return "fold";
  if (label.includes("全下") || lower.includes("all-in") || lower.includes("allin")) return "allin";
  if (
    label.includes("加注") ||
    lower.includes("raise") ||
    lower.includes("3bet") ||
    lower.includes("3-bet") ||
    lower.includes("4bet") ||
    lower.includes("4-bet")
  ) return "raise";
  if (label.includes("跟") || lower.includes("call") || lower.includes("limp")) return "call";
  return "raise";
}

function actionGlyph(action: string): string {
  if (action === "fold") return "✕";
  if (action === "call") return "＝";
  if (action === "allin") return "▲";
  return "↑";
}
