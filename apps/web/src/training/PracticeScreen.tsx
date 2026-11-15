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

  if (!spots) {
    return (
      <div className="scr" data-testid="practice-screen">
        <header className="bar">
          <button type="button" className="bar-back" data-testid="practice-exit" onClick={onExit}>← 首页</button>
          <span className="bar-title">快练</span>
        </header>
        {error ? <div className="center-note" data-testid="practice-error">暂时出不了题：{error}</div> : <div className="center-note" data-testid="practice-loading">正在发牌…</div>}
      </div>
    );
  }
  return (
    <div className="scr" data-testid="practice-screen">
      <SpotTrainer
        spots={spots}
        title={spotIds.length > 0 ? "错题重练" : "快练"}
        onExit={onExit}
        onDecision={(spot, advice, action) => { void recordDecision({ kind: "drill", spot, advice, action }); }}
        onFinish={() => undefined}
      />
    </div>
  );
}
