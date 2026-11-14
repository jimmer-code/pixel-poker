import { useEffect, useState, type ReactNode } from "react";
import { cryptoRng } from "@pp/evaluator";
import { generateSpots } from "./spots";
import { SpotTrainer } from "./SpotTrainer";
import { getSpot, recordDecision } from "./store";
import type { TrainingSpot } from "./types";

export interface PracticeScreenProps {
  focusConceptIds?: string[];
  spotIds?: string[];
  onExit: () => void;
}

/** 首页快练与错题重练共用的出题外壳。 */
export function PracticeScreen({ focusConceptIds = [], spotIds = [], onExit }: PracticeScreenProps): ReactNode {
  const [spots, setSpots] = useState<TrainingSpot[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const saved = spotIds.length > 0
          ? (await Promise.all(spotIds.map((id) => getSpot(id)))).filter((spot): spot is TrainingSpot => spot !== null)
          : [];
        const generated = saved.length > 0
          ? saved
          : await generateSpots({ count: 20, rng: cryptoRng(), focusConceptIds, origins: ["preflop", "flop"] });
        if (alive) setSpots(generated);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => { alive = false; };
  }, [focusConceptIds, spotIds]);

  return (
    <div className="practice-screen" data-testid="practice-screen">
      <header className="practice-topbar">
        <button type="button" className="btn btn-ghost" data-testid="practice-exit" onClick={onExit}>← 菜单</button>
        <span>快练 · 20 题</span>
      </header>
      {error ? <div className="practice-error" data-testid="practice-error">暂时无法生成题目：{error}</div> : null}
      {!error && !spots ? <div className="practice-loading" data-testid="practice-loading">正在准备局面…</div> : null}
      {spots ? (
        <SpotTrainer
          spots={spots}
          title="快练"
          onDecision={(spot, advice, action) => { void recordDecision({ kind: "drill", spot, advice, action }); }}
          onFinish={() => undefined}
        />
      ) : null}
    </div>
  );
}
