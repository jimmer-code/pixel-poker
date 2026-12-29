import { useEffect, useState, type ReactNode } from "react";
import { cryptoRng } from "@pp/evaluator";
import { generateSpots } from "./spots";
import { SpotTrainer } from "./SpotTrainer";
import { getSpot, recordDecision } from "./store";
import type { TrainingSpot } from "./types";
import { tr } from "../i18n";
import { ThemeToggle } from "../ui/ThemeToggle";
import { countFreeSpot, FREE_SPOTS_PER_DAY, spotsLeft, useLicense } from "../pro/license";
import { ProLock } from "../pro/ProLock";

export interface PracticeScreenProps {
  focusConceptIds?: string[];
  spotIds?: string[];
  onExit: () => void;
  /** 免费题用完时，引导去每日挑战（永久免费）继续练（P1-10）。 */
  onDaily?: () => void;
}

const empty: string[] = [];
type PracticeMode = "early" | "turn" | "river" | "exploit";

export function PracticeScreen(props: PracticeScreenProps): ReactNode {
  const focus = props.focusConceptIds ?? empty;
  const initialMode = focus.some((id) => id.startsWith("river")) ? "river" : focus.includes("turn") ? "turn" : "early";
  const [mode, setMode] = useState<PracticeMode>(initialMode);
  const labels = { early: tr("Pre / Flop", "翻前与翻牌"), turn: tr("Turn", "转牌"), river: tr("River", "河牌"), exploit: tr("Exploit", "剥削练习") };
  const filters = props.spotIds?.length ? null : (
    <div className="seg2 st-modes" role="group" aria-label={tr("Practice focus", "快练主题")}>
      {(["early", "turn", "river", "exploit"] as const).map((value) => (
        <button key={value} type="button" aria-pressed={mode === value} data-testid={`practice-${value}`}
          onClick={() => setMode(value)}>
          {labels[value]}
        </button>
      ))}
    </div>
  );
  return <PracticeSet key={mode} {...props} focusConceptIds={mode === initialMode ? focus : empty} mode={mode} filters={filters} />;
}

/** 首页快练与错题重练共用的出题外壳。免费版每天（UTC）限 FREE_SPOTS_PER_DAY 题。 */
function PracticeSet({ focusConceptIds = empty, spotIds = empty, onExit, onDaily, mode, filters }: PracticeScreenProps & { mode: PracticeMode; filters: ReactNode }): ReactNode {
  const [spots, setSpots] = useState<TrainingSpot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const license = useLicense();
  // The set size is fixed when the screen opens so answering doesn't regenerate it.
  const [allowance] = useState(() => Math.min(20, spotsLeft()));
  const left = spotsLeft(license);

  useEffect(() => {
    if (allowance <= 0) return;
    let alive = true;
    void (async () => {
      try {
        const saved = spotIds.length > 0
          ? (await Promise.all(spotIds.map((id) => getSpot(id)))).filter((spot): spot is TrainingSpot => spot !== null)
          : [];
        const generated = saved.length > 0
          ? saved
          : await generateSpots({ count: allowance, rng: cryptoRng(), focusConceptIds, origins: mode === "early" ? ["preflop", "flop"] : [mode] });
        if (alive) setSpots(generated.slice(0, allowance));
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => { alive = false; };
  }, [allowance, focusConceptIds, spotIds, mode]);

  const title = spotIds.length > 0 ? tr("Mistake re-drill", "错题重练") : tr("Spot Trainer", "快练");

  if (allowance <= 0) {
    return (
      <div className="scr" data-testid="practice-screen">
        <header className="bar">
          <button type="button" className="bar-back" data-testid="practice-exit" onClick={onExit}>← {tr("Home", "首页")}</button>
          <span className="bar-title">{title}</span>
          <span className="bar-sp" />
          <ThemeToggle />
        </header>
        <div className="center-note" data-testid="practice-quota">
          {onDaily ? (
            <section className="quota-daily">
              <span className="eyebrow">{tr("Keep studying for free", "免费继续练")}</span>
              <b>{tr("The Daily GTO Challenge is always free", "每日 GTO 挑战永久免费")}</b>
              <span>{tr("Review your mistakes, 20 spots and 30 hands. No daily cap.", "错题回顾、20 道快练、30 手实战，不受每日题数限制。")}</span>
              <button type="button" className="btn btn-primary" data-testid="quota-open-daily" onClick={onDaily}>{tr("Open Daily Challenge", "去做每日挑战")}</button>
            </section>
          ) : null}
          <ProLock
            testId="spot-quota-lock"
            title={tr(`You've used today's ${FREE_SPOTS_PER_DAY} free spots`, `今天的 ${FREE_SPOTS_PER_DAY} 道免费题已用完`)}
            detail={tr("New free spots arrive at 00:00 UTC. Pro Study Pass unlocks unlimited drills.", "免费题在 UTC 0 点刷新。Pro 通行证可无限练习。")}
          />
        </div>
      </div>
    );
  }

  if (!spots) {
    return (
      <div className="scr" data-testid="practice-screen">
        <header className="bar">
          <button type="button" className="bar-back" data-testid="practice-exit" onClick={onExit}>← {tr("Home", "首页")}</button>
          <span className="bar-title">{title}</span>
          <span className="bar-sp" />
          <ThemeToggle />
        </header>
        {filters}
        {error ? <div className="center-note" data-testid="practice-error">{tr("Couldn't build spots right now: ", "暂时出不了题：")}{error}</div> : <div className="center-note" data-testid="practice-loading">{tr("Dealing…", "正在发牌…")}</div>}
      </div>
    );
  }
  return (
    <div className="scr" data-testid="practice-screen">
      <SpotTrainer
        spots={spots}
        title={title}
        filters={filters}
        onExit={onExit}
        barExtra={license.pro ? null : <span className="bar-chip" data-testid="free-spots-left">{tr(`${left} free left today`, `今天剩 ${left} 题`)}</span>}
        onDecision={(spot, advice, action) => {
          countFreeSpot();
          if (spot.origin === "exploit") return;
          void recordDecision({ kind: "drill", spot, advice, action });
        }}
        onFinish={() => undefined}
      />
    </div>
  );
}
