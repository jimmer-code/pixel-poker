// 心算速练：一组 20 题，答完立刻揭晓；无时间限制（默默记录用时，小结只显示平均值）。
import { useMemo, useRef, useState } from "react";
import type { Card } from "@pp/evaluator";
import { CardsRow } from "./cards";
import {
  buildSet,
  drillRng,
  gradeMental,
  loadMentalResults,
  MENTAL_KINDS,
  mentalStats,
  recordMentalResult,
  type MentalGrade,
  type MentalQuestion,
  type MentalResult,
} from "./mental";
import { tr } from "../i18n";

type Phase = "menu" | "asking" | "revealed" | "summary";

const pct = (x: number, d = 0): string => `${(x * 100).toFixed(d)}%`;

function QuestionCards({ q }: { q: MentalQuestion }) {
  return (
    <div className="q-cards">
      {q.hero && (
        <span>
          {tr("Hero", "你")} <CardsRow cards={q.hero} />
        </span>
      )}
      {q.board && q.board.length > 0 && (
        <span>
          {tr("Board", "公共牌")} <CardsRow cards={q.board} />
        </span>
      )}
      {q.villain && (
        <span>
          {tr("Villain", "对手")} <CardsRow cards={q.villain} />
        </span>
      )}
    </div>
  );
}

function NumPad({
  value,
  onChange,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
}) {
  const push = (k: string): void => {
    if (k === "⌫") {
      onChange(value.slice(0, -1));
    } else if (k === ".") {
      if (!value.includes(".")) onChange(value === "" ? "0." : value + ".");
    } else if (value.replace(".", "").length < 6) {
      onChange(value + k);
    }
  };
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];
  return (
    <>
      <div className="numpad-display" data-testid="num-display">
        {value || " "}
      </div>
      <div className="numpad">
        {keys.map((k) => (
          <button key={k} type="button" data-testid={`num-${k}`} onClick={() => push(k)}>
            {k}
          </button>
        ))}
        <button type="button" className="go" data-testid="num-ok" onClick={onSubmit} style={{ gridColumn: "1 / -1" }}>
          {tr("Submit", "确定")}
        </button>
      </div>
    </>
  );
}

export function MentalDrill({
  onResult,
}: {
  /** 预留：以后接统一能力模型（T-35）。现在每答一题回调一次。 */
  onResult?: (r: MentalResult) => void;
}) {
  const [kindSel, setKindSel] = useState<string>("mixed");
  const [qs, setQs] = useState<MentalQuestion[]>([]);
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>("menu");
  const [numInput, setNumInput] = useState("");
  const [picked, setPicked] = useState<number | null>(null);
  const [graded, setGraded] = useState<MentalGrade | null>(null);
  const [results, setResults] = useState<MentalResult[]>([]);
  const startRef = useRef(0);

  const history = useMemo(() => loadMentalResults(), [phase === "menu"]);
  const stats = useMemo(() => mentalStats(history), [history]);

  const start = (): void => {
    const kinds =
      kindSel === "mixed" ? "mixed" : ([kindSel] as Parameters<typeof buildSet>[0]["kinds"]);
    const set = buildSet({ kinds, count: 20 }, drillRng());
    setQs(set);
    setIdx(0);
    setResults([]);
    setNumInput("");
    setPicked(null);
    setGraded(null);
    setPhase("asking");
    startRef.current = performance.now();
  };

  const answer = (raw: number): void => {
    const q = qs[idx];
    if (!q || phase !== "asking") return;
    const g = gradeMental(q, raw);
    const r: MentalResult = {
      kind: q.kind,
      correct: g.correct,
      ms: performance.now() - startRef.current,
      ts: Date.now(),
      given: raw,
      expected: q.answer,
    };
    setResults((rs) => [...rs, r]);
    recordMentalResult(r);
    onResult?.(r);
    setGraded(g);
    setPhase("revealed");
  };

  const next = (): void => {
    if (idx + 1 >= qs.length) {
      setPhase("summary");
      return;
    }
    setIdx((i) => i + 1);
    setNumInput("");
    setPicked(null);
    setGraded(null);
    setPhase("asking");
    startRef.current = performance.now();
  };

  if (phase === "menu") {
    return (
      <section className="calc-section" data-testid="drill-menu">
        <h3>{tr("Mental math · 20 questions, no time limit", "心算速练 · 一组 20 题，没有时间限制")}</h3>
        <div className="drill-kind" data-testid="kind-pick">
          <button
            type="button"
            className={kindSel === "mixed" ? "on" : ""}
            data-testid="kind-mixed"
            onClick={() => setKindSel("mixed")}
          >
            {tr("Mixed", "混合")}
          </button>
          {MENTAL_KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              className={kindSel === k.id ? "on" : ""}
              data-testid={`kind-${k.id}`}
              onClick={() => setKindSel(k.id)}
            >
              {k.label}
            </button>
          ))}
        </div>
        {history.length > 0 && (
          <>
            <h3 style={{ marginTop: 12 }}>
              {tr(`Recent accuracy (last ${history.length} answers)`, `近期正确率（最近 ${history.length} 条记录）`)}
            </h3>
            <div className="stat-grid" data-testid="recent-stats">
              {MENTAL_KINDS.map((k) => {
                const s = stats[k.id];
                return (
                  <div key={k.id} className="stat-cell">
                    {k.label}
                    <b>{s.acc === null ? "—" : pct(s.acc)}</b>
                    <span className="calc-hint">{tr(`${s.n} ${s.n === 1 ? "q" : "qs"}`, `${s.n} 题`)}</span>
                  </div>
                );
              })}
            </div>
          </>
        )}
        <button type="button" className="big-btn" data-testid="drill-start" onClick={start}>
          {tr("Start 20 questions", "开始 20 题")}
        </button>
      </section>
    );
  }

  if (phase === "summary") {
    const n = results.length;
    const correct = results.filter((r) => r.correct).length;
    const avgMs = n === 0 ? 0 : results.reduce((a, r) => a + r.ms, 0) / n;
    const per = mentalStats(results);
    let worst: { label: string; acc: number; n: number } | null = null;
    for (const k of MENTAL_KINDS) {
      const s = per[k.id];
      if (s.acc !== null && (worst === null || s.acc < worst.acc)) {
        worst = { label: k.label, acc: s.acc, n: s.n };
      }
    }
    return (
      <section className="calc-section" data-testid="drill-summary">
        <h3>{tr("Set summary", "本组小结")}</h3>
        <div className="stat-grid">
          <div className="stat-cell">
            {tr("Accuracy", "正确率")}<b>{pct(n === 0 ? 0 : correct / n)}</b>
            <span className="calc-hint">
              {correct}/{n}
            </span>
          </div>
          <div className="stat-cell">
            {tr("Avg time", "平均用时")}<b>{(avgMs / 1000).toFixed(1)}s</b>
            <span className="calc-hint">{tr("Tracked silently", "只记录，不评判")}</span>
          </div>
        </div>
        <h3 style={{ marginTop: 12 }}>{tr("By question type", "各题型")}</h3>
        <div className="stat-grid" data-testid="per-kind-stats">
          {MENTAL_KINDS.map((k) => {
            const s = per[k.id];
            return (
              <div key={k.id} className="stat-cell">
                {k.label}
                <b>{s.acc === null ? "—" : pct(s.acc)}</b>
                <span className="calc-hint">
                  {s.correct}/{s.n}
                </span>
              </div>
            );
          })}
        </div>
        {worst !== null && (
          <p className="calc-hint" data-testid="weakest">
            {tr(`Weakest type: ${worst.label} (${pct(worst.acc)}).`, `错得最多的题型：${worst.label}（${pct(worst.acc)}）。`)}
          </p>
        )}
        <button type="button" className="big-btn" data-testid="drill-again" onClick={start}>
          {tr("Play another set", "再来一组")}
        </button>
        <button type="button" className="ghost-btn" data-testid="drill-back" onClick={() => setPhase("menu")}>
          {tr("Back to menu", "返回选题")}
        </button>
      </section>
    );
  }

  const q = qs[idx]!;
  const isNumber = q.input === "number";
  return (
    <section className="calc-section" data-testid="drill-question">
      <div className="q-head">
        <span className="q-title">{q.title}</span>
        <span className="q-progress">
          {idx + 1} / {qs.length}
        </span>
      </div>
      <p className="q-prompt" data-testid="q-prompt">
        {q.prompt}
      </p>
      <QuestionCards q={q} />
      {q.note && (
        <p className="q-note" data-testid="q-note">
          {q.note}
        </p>
      )}

      {isNumber ? (
        phase === "asking" && (
          <NumPad
            value={numInput}
            onChange={setNumInput}
            onSubmit={() => {
              const v = Number(numInput);
              if (numInput.trim() !== "" && Number.isFinite(v)) answer(v);
            }}
          />
        )
      ) : (
        <div className="choice-list">
          {q.options!.map((opt, i) => (
            <button
              key={opt}
              type="button"
              className={`choice-btn${picked === i ? " picked" : ""}`}
              data-testid={`choice-${i}`}
              data-correct={phase === "revealed" && i === q.answer}
              data-wrong={phase === "revealed" && picked === i && i !== q.answer}
              disabled={phase === "revealed"}
              onClick={() => {
                setPicked(i);
                answer(i);
              }}
            >
              {opt}
            </button>
          ))}
        </div>
      )}

      {phase === "revealed" && graded && (
        <>
          <div className="reveal" data-ok={graded.correct} data-testid="reveal">
            <b>{graded.correct ? tr("✓ Correct", "✓ 对了") : tr("✗ Wrong", "✗ 错了")}</b>
            <p>
              {tr("Answer: ", "正确答案：")}{graded.expected}
              {isNumber && q.tolerance > 0 && tr(` (±${q.tolerance} pts counts)`, `（±${q.tolerance} 个百分点内都算对）`)}
            </p>
            <p>{graded.explain}</p>
          </div>
          <button type="button" className="big-btn" data-testid="next-btn" onClick={next}>
            {idx + 1 >= qs.length ? tr("See summary", "看小结") : tr("Next", "下一题")}
          </button>
        </>
      )}
    </section>
  );
}
