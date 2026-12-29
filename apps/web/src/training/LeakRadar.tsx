import { useEffect, useState } from "react";
import { tr } from "../i18n";
import { clearMistakes, listMistakes, loadLeakRadar } from "./store";
import type { RadarRow } from "./mistakes";
import "./leak-radar.css";

function axisName(id: RadarRow["id"]) {
  return {
    preflop: tr("Preflop", "翻前"), flop: tr("Flop", "翻牌"), turn: tr("Turn", "转牌"), river: tr("River", "河牌"),
    gto: "GTO", station: tr("Station", "跟注站"), nit: tr("Nit", "紧弱"), maniac: tr("Maniac", "疯鱼"),
  }[id];
}

const axes = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

function Radar({ rows, title }: { rows: RadarRow[]; title: string }) {
  const ranked = [...rows].sort((a, b) => (b.lossBb ?? -1) - (a.lossBb ?? -1) || b.decisions - a.decisions);
  const points = rows.map(({ decisions, correct }, index) => {
    if (!decisions) return null;
    const [x, y] = axes[index]!;
    const radius = 72 * correct / decisions;
    return { x: 145 + x * radius, y: 105 + y * radius };
  });
  return (
    <section className="lr-radar">
      <h3>{title}</h3>
      <svg viewBox="0 0 290 210" aria-hidden="true">
        {[18, 36, 54, 72].map((r) => (
          <path key={r} d={`M145 ${105 - r} L${145 + r} 105 145 ${105 + r} ${145 - r} 105 Z`}
            fill="none" stroke="var(--line-2)" />
        ))}
        <path d="M145 33V177 M73 105H217" fill="none" stroke="var(--line-2)" strokeDasharray="3 3" />
        {points.every((p) => p !== null) &&
          <polygon points={points.map((p) => `${p.x},${p.y}`).join(" ")} fill="var(--brass-tint-strong)" />}
        {points.map((p, i) => {
          if (!p) return null;
          const next = points[(i + 1) % points.length];
          return (
            <g key={i} stroke="var(--brass)" strokeWidth="2">
              <line x1="145" y1="105" x2={p.x} y2={p.y} />
              {next && <line x1={p.x} y1={p.y} x2={next.x} y2={next.y} />}
              <circle cx={p.x} cy={p.y} r="4" fill="var(--bg-2)" />
            </g>
          );
        })}
        {rows.map((row, i) => {
          const [x, y] = axes[i]!;
          return (
            <text key={row.id} x={145 + x * 110} y={105 + y * 90} textAnchor="middle" dominantBaseline="central"
              fill={row.decisions ? "var(--ivory)" : "var(--ivory-3)"}>{axisName(row.id)}</text>
          );
        })}
      </svg>
      <table aria-label={title}>
        <thead>
          <tr><th>{tr("Spot", "局面")}</th><th>{tr("Correct", "答对")}</th><th>{tr("Accuracy", "正确率")}</th><th>{tr("EV lost", "总 EV 损失")}</th></tr>
        </thead>
        <tbody>
          {ranked.map((row) => (
            <tr key={row.id} data-axis={row.id}>
              <th scope="row">{axisName(row.id)}</th>
              <td>{row.decisions ? `${row.correct}/${row.decisions}` : "—"}</td>
              <td>{row.decisions ? Math.round(100 * row.correct / row.decisions) + "%" : "—"}</td>
              <td>{row.lossBb === null ? "—" : `${row.lossBb.toFixed(2)} bb`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function LeakRadar({ onReplay }: { onReplay: () => void }) {
  const [radar, setRadar] = useState<Awaited<ReturnType<typeof loadLeakRadar>> | null>(null);
  const [pending, setPending] = useState(0);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([loadLeakRadar(), listMistakes()]).then(([data, items]) => {
      if (!active) return;
      setRadar(data);
      setPending(items.length);
    });
    return () => { active = false; };
  }, []);
  const hasData = radar?.opponents.some((row) => row.decisions > 0);
  if (!radar || (!hasData && !pending)) return null;
  return (
    <section className="lr" data-testid="leak-radar">
      <header className="lr-head">
        <h2>{tr("Leak report", "漏洞报告")}</h2>
        <span>{tr("Last 14 days", "近 14 天")}</span>
      </header>
      {hasData && (
        <>
          <div className="lr-pair">
            <Radar rows={radar.streets} title={tr("By street · GTO", "街道 · GTO")} />
            <Radar rows={radar.opponents} title={tr("By opponent", "对手类型")} />
          </div>
          <p>{tr("Outer ring = 100% correct. EV totals use known values only. Opponent profiles use model estimates.",
            "外圈代表答对 100%。仅累计有 EV 的决策，三种对手画像按教学模型估算。")}</p>
        </>
      )}
      <div className="lr-queue" data-testid="mistake-queue" data-count={pending}>
        <div>
          <h3>{tr(`Mistake queue · ${pending}`, `错题本 · ${pending} 题待攻克`)}</h3>
          <p>{tr("Get the same spot right twice in a row to clear it.", "同一题连续答对两次，自动移出队列。")}</p>
        </div>
        {pending > 0 && (confirm ? (
          <>
            <button type="button" onClick={() => setConfirm(false)}>{tr("Cancel", "取消")}</button>
            <button type="button" data-testid="clear-confirm" className="ap-chip" onClick={async () => {
              await clearMistakes();
              setPending(0);
              setConfirm(false);
            }}>{tr("Confirm clear", "确认清空队列")}</button>
          </>
        ) : (
          <>
            <button type="button" data-testid="clear-mistakes" onClick={() => setConfirm(true)}>{tr("Clear queue", "清空队列")}</button>
            <button type="button" data-testid="replay-mistakes" className="ap-chip is-on" onClick={onReplay}>
              {tr("Replay mistakes", "复刷错题")}
            </button>
          </>
        ))}
      </div>
    </section>
  );
}
