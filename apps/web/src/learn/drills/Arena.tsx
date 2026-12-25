// 训练场：题型列表（7 种 + 熟练度）→ 选难度 → 10 题一组 → 本组正确率。
// 组内题目从父级传入的 rng 抽种子；同一道题的参数写进错题本，复习时可重建。
import { useMemo, useState, type ReactNode } from "react";
import type { Difficulty, DrillKind, GradeResult } from "@pp/drills";
import { masteryOf, type EvalContext, type ProgressState } from "@pp/progress";
import type { Rng } from "@pp/evaluator";
import { DIFFICULTY_META, GROUP_SIZE, KIND_META, newDrill } from "./session";
import { DrillRunner } from "./DrillRunner";
import type { LiveDrill, Mode } from "../types";
import { conceptName } from "../curriculum";
import { tr } from "../../i18n";

interface Group {
  kind: DrillKind;
  difficulty: Difficulty;
  index: number;
  current: LiveDrill;
  results: boolean[];
}

export interface ArenaProps {
  state: ProgressState;
  ctx: EvalContext;
  mode: Mode;
  rng: Rng;
  e2e: boolean;
  onResult: (live: LiveDrill, result: GradeResult) => void;
}

export function Arena({ state, ctx, mode, rng, e2e, onResult }: ArenaProps): ReactNode {
  const [kind, setKind] = useState<DrillKind | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [group, setGroup] = useState<Group | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mastery = useMemo(() => {
    const out = {} as Record<DrillKind, number>;
    for (const k of Object.keys(KIND_META) as DrillKind[]) {
      const roots = KIND_META[k].roots;
      const scores = roots.map((id) => masteryOf(state, id, ctx));
      out[k] = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
    }
    return out;
    // ctx 里 now 变化需要重算；state 变化也要重算。
  }, [state, ctx]);

  function startGroup(k: DrillKind, d: Difficulty): void {
    try {
      const current = newDrill(k, d, rng);
      setKind(k);
      setDifficulty(d);
      setGroup({ kind: k, difficulty: d, index: 0, current, results: [] });
      setDone(false);
      setError(null);
    } catch (err) {
      setError(tr(`Couldn't build drills: ${(err as Error).message}`, `出题失败：${(err as Error).message}`));
    }
  }

  function handleGraded(live: LiveDrill, _answer: number, result: GradeResult): void {
    setGroup((g) => (g ? { ...g, results: [...g.results, result.correct] } : g));
    onResult(live, result);
  }

  function nextQuestion(): void {
    if (!group) return;
    if (group.index + 1 >= GROUP_SIZE) {
      setDone(true);
      return;
    }
    try {
      const current = newDrill(group.kind, group.difficulty, rng);
      setGroup({ ...group, index: group.index + 1, current });
      setError(null);
    } catch (err) {
      setError(tr(`Couldn't build drills: ${(err as Error).message}`, `出题失败：${(err as Error).message}`));
    }
  }

  // ── 本组结束 ─────────────────────────────────────────────
  if (done && group) {
    const correct = group.results.filter(Boolean).length;
    const pct = group.results.length > 0 ? Math.round((correct / group.results.length) * 100) : 0;
    return (
      <div className="learn-card learn-summary" data-testid="group-summary">
        <div className="learn-kicker">{tr("Set complete", "本组结束")}</div>
        <h2 className="learn-h2">{KIND_META[group.kind].name} · {tr("10 drills", "10 题")}</h2>
        <div className="learn-accuracy" data-testid="group-accuracy" data-value={pct}>
          <b>{pct}%</b>
          <span>
            {tr(`${correct} correct (${correct} / ${group.results.length})`, `10 次里答对 ${correct} 次（${correct} / ${group.results.length}）`)}
          </span>
        </div>
        <div className="learn-dots" aria-label={tr("Result per drill", "每题对错")}>
          {group.results.map((ok, i) => (
            <span key={i} className={`learn-dot${ok ? " ok" : " bad"}`} title={tr(`Drill ${i + 1}: ${ok ? "correct" : "missed"}`, `第 ${i + 1} 题：${ok ? "对" : "错"}`)} />
          ))}
        </div>
        <p className="learn-muted">
          {tr(
            "Misses went into the Mistake Notebook for spaced review, and this set counts toward My Skills.",
            "错题已经进了错题本，会按间隔重复安排复习；这一组的熟练度也记进了「我的能力」。",
          )}
        </p>
        <div className="learn-row-actions">
          <button
            type="button"
            className="learn-btn learn-btn-primary"
            data-testid="again-group"
            onClick={() => startGroup(group.kind, group.difficulty)}
          >
            {tr("Another set", "再来一组")}
          </button>
          <button type="button" className="learn-btn" onClick={() => setGroup(null)}>
            {tr("Back to drill types", "返回题型列表")}
          </button>
        </div>
      </div>
    );
  }

  // ── 作答中 ─────────────────────────────────────────────
  if (group) {
    return (
      <div className="learn-group" data-testid="drill-group">
        <div className="learn-group-bar">
          <span>
            {KIND_META[group.kind].name} · {tr(`${group.index + 1} of ${GROUP_SIZE}`, `第 ${group.index + 1} / ${GROUP_SIZE} 题`)}
          </span>
          <span className="learn-group-progress" aria-hidden="true">
            {Array.from({ length: GROUP_SIZE }, (_, i) => (
              <i
                key={i}
                className={`learn-bar-dot${i < group.results.length ? (group.results[i] ? " ok" : " bad") : i === group.index ? " now" : ""}`}
              />
            ))}
          </span>
          <span className="learn-muted">{tr(`${group.results.filter(Boolean).length} correct`, `本组 ${group.results.filter(Boolean).length} 对`)}</span>
        </div>
        {error ? <p className="learn-error">{error}</p> : null}
        <DrillRunner
          key={group.current.id}
          live={group.current}
          mode={mode}
          index={group.index}
          total={GROUP_SIZE}
          e2e={e2e}
          onGraded={handleGraded}
          onNext={nextQuestion}
          onExit={() => setGroup(null)}
          exitLabel={tr("Quit set", "退出本组")}
        />
      </div>
    );
  }

  // ── 选难度 ─────────────────────────────────────────────
  if (kind) {
    const meta = KIND_META[kind];
    return (
      <div className="learn-card" data-testid="drill-config">
        <button type="button" className="learn-back" onClick={() => setKind(null)}>
          ← {tr("Drill types", "题型列表")}
        </button>
        <div className="learn-kicker">{tr("Drill Arena", "训练场")} · {meta.name}</div>
        <h2 className="learn-h2">{meta.name}</h2>
        <p className="learn-sub">{meta.desc}</p>
        <p className="learn-muted">
          {tr("This drill trains: ", "本题型练的是：")}{meta.roots.map(conceptName).join(tr(", ", "、"))}{tr(". Each answer is graded instantly; the set ends with your accuracy.", "。每题做完立刻判分，最后看这一组的正确率。")}
        </p>
        <div className="learn-difficulty">
          {(Object.keys(DIFFICULTY_META) as Difficulty[]).map((d) => (
            <button
              key={d}
              type="button"
              className={`learn-diff-btn${difficulty === d ? " on" : ""}`}
              data-testid={`difficulty-${d}`}
              onClick={() => setDifficulty(d)}
            >
              <b>{DIFFICULTY_META[d].name}</b>
              <span>{DIFFICULTY_META[d].desc}</span>
            </button>
          ))}
        </div>
        <div className="learn-row-actions">
          <button
            type="button"
            className="learn-btn learn-btn-primary"
            data-testid="start-group"
            onClick={() => startGroup(kind, difficulty)}
          >
            {tr("Start 10 drills", "开始 10 题")}
          </button>
        </div>
      </div>
    );
  }

  // ── 题型列表 ───────────────────────────────────────────
  return (
    <div className="learn-arena" data-testid="arena-list">
      <div className="learn-section-head">
        <div>
          <h2 className="learn-h2">{tr("Drill Arena", "训练场")}</h2>
          <p className="learn-sub">{tr("Seven single-skill drills, 10 per set. Misses go straight into the Mistake Notebook.", "七种单项技能，每种 10 题一组。做错的题自动进错题本。")}</p>
        </div>
      </div>
      <div className="learn-kind-grid">
        {(Object.keys(KIND_META) as DrillKind[]).map((k) => {
          const meta = KIND_META[k];
          const score = mastery[k];
          return (
            <button
              key={k}
              type="button"
              className="learn-kind"
              data-testid={`kind-${k}`}
              onClick={() => {
                setKind(k);
                setError(null);
              }}
            >
              <span className="learn-kind-icon" aria-hidden="true">
                {meta.icon}
              </span>
              <span className="learn-kind-body">
                <b>{meta.name}</b>
                <span className="learn-kind-desc">{meta.desc}</span>
                <span className="learn-mastery-line">
                  <i className="learn-mastery-bar">
                    <i style={{ width: `${Math.max(0, Math.round(score))}%` }} />
                  </i>
                  <span data-testid={`kind-mastery-${k}`}>
                    {tr("Skill ", "熟练度 ")}{Math.round(score)}/100
                  </span>
                </span>
              </span>
              <span className="learn-kind-go" aria-hidden="true">
                →
              </span>
            </button>
          );
        })}
      </div>
      {error ? <p className="learn-error">{error}</p> : null}
      <p className="learn-foot-note">
        {tr("Skill comes from your last 14 days of drills and table play, with time decay. My Skills shows the full radar.", "熟练度来自最近 14 天的答题与实战，按时间衰减；「我的能力」里能看到完整雷达图。")}
      </p>
    </div>
  );
}

