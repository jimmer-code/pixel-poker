import { useEffect, useState } from "react";
import { tr } from "../i18n";
import { SpotTrainer } from "./SpotTrainer";
import { listMistakes, recordDecision } from "./store";

type Queue = Awaited<ReturnType<typeof listMistakes>>;

export function MistakeReplay({ onExit }: { onExit: () => void }) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [skipped, setSkipped] = useState(0);
  useEffect(() => { void listMistakes().then(setQueue); }, []);
  const item = queue?.[0];
  const title = tr("Replay mistakes", "复刷错题");
  if (!queue) return <div className="center-note">{tr("Loading…", "正在读取…")}</div>;
  if (!item) return (
    <div className="scr" data-testid="replay-complete">
      <div className="center-note">
        <h2>{skipped ? tr(`${skipped} skipped for later`, `${skipped} 题留待下次复刷`) : tr("Queue cleared", "已攻克全部错题")}</h2>
        <button type="button" className="ap-chip is-on" onClick={onExit}>{tr("Home", "返回首页")}</button>
      </div>
    </div>
  );

  async function advance(items: Queue, skip: boolean) {
    const remaining = new Map((await listMistakes()).map((entry) => [entry.spot.id, entry]));
    const [current, ...next] = items;
    if (skip) setSkipped((n) => n + 1);
    else next.push(current!);
    setQueue(next.flatMap((entry) => remaining.get(entry.spot.id) ?? []));
    setAttempt((n) => n + 1);
  }

  return (
    <SpotTrainer key={attempt} spots={[item.spot]} replayQueue title={title} onExit={onExit}
      barExtra={<span className="bar-chip" data-testid="replay-streak">
        {tr(`${queue.length} left · ${item.streak}/2`, `剩 ${queue.length} 题 · 连对 ${item.streak}/2`)}
      </span>}
      onDecision={(spot, advice, action) => {
        if (spot.origin !== "exploit") void recordDecision({ kind: "drill", spot, advice, action });
      }}
      onFinish={(summary) => {
        const graded = summary.best + summary.acceptable + summary.mistakes + summary.blunders;
        void advance(queue, summary.skipped > 0 || summary.answered > graded);
      }}
    />
  );
}
