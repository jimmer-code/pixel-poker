// 首页（PLAN 10.1）：今天练什么 + 近 7 天走势 + 亏得最多的局面（迷你牌桌，点开直接快练）+ 入口。
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { loadResetStacksEachHand, loadTableRoster, saveResetStacksEachHand, saveTableRoster } from "../settings";
import type { TableRoster } from "../game/roster";
import { OpponentPicker } from "./OpponentPicker";
import { leakReport } from "../training/leaks";
import { dueSpots, getSpot, listDecisionLogs } from "../training/store";
import type { DecisionLog, Leak, TrainingSpot } from "../training/types";
import { readDailyProgress, type DailyStep } from "../training/DailyScreen";
import { PokerTable } from "../table/PokerTable";
import { frameFromObservation } from "../table/frame";
import "./menu.css";

interface Props {
  onStart: (roster: TableRoster, resetStacksEachHand: boolean) => void;
  onDaily: () => void;
  onSettings: () => void;
  onLearn: () => void;
  onPractice: (focusConceptIds?: string[]) => void;
  onAbility: () => void;
  onHandbook: () => void;
  onOnline: () => void;
  onAbout: () => void;
  onReview: () => void;
  onlineUnavailable?: boolean;
}

const TRUSTED = new Set(["L1", "L2", "L3"]);
const lossOf = (row: DecisionLog): number => row.evLossBb ?? (row.grade === "blunder" ? 1.5 : row.grade === "mistake" ? 0.5 : 0);

export function MenuScreen({ onStart, onDaily, onSettings, onLearn, onPractice, onAbility, onHandbook, onOnline, onAbout, onReview, onlineUnavailable = false }: Props) {
  const [roster, setRoster] = useState<TableRoster>(() => loadTableRoster());
  const [resetStacksEachHand, setResetStacksEachHand] = useState(loadResetStacksEachHand);
  const [picking, setPicking] = useState(false);
  const [logs, setLogs] = useState<DecisionLog[] | null>(null);
  const [due, setDue] = useState<number | null>(null);
  const [daily] = useState(readDailyProgress);

  useEffect(() => {
    void listDecisionLogs().then(setLogs).catch(() => setLogs([]));
    void dueSpots(Date.now(), 99).then((s) => setDue(s.length)).catch(() => setDue(0));
  }, []);

  const changeRoster = (next: TableRoster): void => {
    setRoster(next);
    saveTableRoster(next);
  };

  if (picking) {
    return (
      <OpponentPicker
        roster={roster}
        onChange={changeRoster}
        resetStacksEachHand={resetStacksEachHand}
        onResetStacksEachHandChange={(value) => {
          setResetStacksEachHand(value);
          saveResetStacksEachHand(value);
        }}
        onStart={() => onStart(roster, resetStacksEachHand)}
        onBack={() => setPicking(false)}
      />
    );
  }

  return (
    <div className="scr" data-testid="menu-screen">
      <header className="bar">
        <span className="hm-brand">牌室</span>
        <span className="bar-sp" />
        <button type="button" className="bar-chip" data-testid="open-settings" onClick={onSettings}>设置</button>
      </header>
      <main className="hm">
        <div className="hm-top">
          <Today step={daily.step} hands={daily.hands} due={due} onDaily={onDaily} />
          <Trend logs={logs} />
        </div>
        <Leaks logs={logs} onPractice={onPractice} />
        <nav className="hm-nav" aria-label="训练工具">
          <button type="button" data-testid="start-game" onClick={() => setPicking(true)}><b>自由桌</b><span>和 5 个风格 AI 打</span></button>
          <button type="button" data-testid="open-practice" onClick={() => onPractice()}><b>快练</b><span>一题一个决策</span></button>
          <button type="button" data-testid="open-review" onClick={onReview}><b>复盘</b><span>整手放回桌上重放</span></button>
          <button type="button" data-testid="open-ability" onClick={onAbility}><b>错题本</b><span>{due ? `${due} 题待复习` : "能力和错题"}</span></button>
          <button type="button" data-testid="open-handbook" onClick={onHandbook}><b>手册</b><span>赔率、范围、牌面</span></button>
          <a data-testid="open-calc" href="/calc.html"><b>算牌器</b><span>胜率、心算、速查</span></a>
        </nav>
        <footer className="hm-foot">
          <button type="button" data-testid="open-learn" onClick={onLearn}>旧题库</button>
          <button type="button" data-testid="open-online" onClick={onOnline}>联机对战</button>
          <button type="button" data-testid="open-about" onClick={onAbout}>关于 · 致谢</button>
        </footer>
        {onlineUnavailable ? (
          <div className="hm-notice" data-testid="online-static-notice">联机需要服务器，这个站点只能单机练。</div>
        ) : null}
      </main>
    </div>
  );
}

const DAILY_STEPS: readonly { id: DailyStep; label: string }[] = [
  { id: "wrongbook", label: "错题" },
  { id: "leaks", label: "快练 20" },
  { id: "hands", label: "实战 30" },
  { id: "summary", label: "小结" },
];

function Today({ step, hands, due, onDaily }: { step: DailyStep; hands: number; due: number | null; onDaily: () => void }): ReactNode {
  const at = DAILY_STEPS.findIndex((s) => s.id === step);
  const started = at > 0 || hands > 0;
  const vis = [
    <span className="hm-vis" key="w">{[0, 1].map((i) => <i key={i} className="hm-vis-card" />)}</span>,
    <span className="hm-vis" key="l">{Array.from({ length: 8 }, (_, i) => <i key={i} className={`hm-vis-dot${i < 3 ? " on" : ""}`} />)}</span>,
    <span className="hm-vis" key="h"><i className="hm-vis-felt" /></span>,
    <span className="hm-vis" key="s">{[10, 18, 14, 24].map((h, i) => <i key={i} className="hm-vis-bar" style={{ height: h }} />)}</span>,
  ];
  return (
    <section className="hm-today" data-testid="daily-card">
      <h2>今天练 15 分钟</h2>
      <ol className="hm-steps">
        {DAILY_STEPS.map((s, i) => (
          <li key={s.id} className={i === at ? "is-on" : i < at ? "is-done" : ""}>
            {vis[i]}
            <span>{s.id === "wrongbook" && due !== null ? `错题 ${Math.min(10, due)}` : s.id === "hands" && hands > 0 ? `实战 ${hands}/30` : s.label}</span>
          </li>
        ))}
      </ol>
      <button type="button" className="hm-cta" data-testid="open-daily" onClick={onDaily}>
        {step === "summary" ? "看今天的小结" : started ? "继续" : "开始"}
      </button>
    </section>
  );
}

function Trend({ logs }: { logs: DecisionLog[] | null }): ReactNode {
  const { days, avg, prevAvg } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dayMs = 86_400_000;
    const rows = (logs ?? []).filter((l) => TRUSTED.has(l.source));
    const days = Array.from({ length: 7 }, (_, k) => {
      const from = today.getTime() - (6 - k) * dayMs;
      const inDay = rows.filter((l) => l.at >= from && l.at < from + dayMs);
      return inDay.length ? inDay.reduce((s, l) => s + lossOf(l), 0) / inDay.length : null;
    });
    const week = rows.filter((l) => l.at >= today.getTime() - 6 * dayMs);
    const prev = rows.filter((l) => l.at < today.getTime() - 6 * dayMs && l.at >= today.getTime() - 13 * dayMs);
    const mean = (xs: DecisionLog[]): number | null => (xs.length ? xs.reduce((s, l) => s + lossOf(l), 0) / xs.length : null);
    return { days, avg: mean(week), prevAvg: mean(prev) };
  }, [logs]);

  const known = days.map((v, i) => [i, v] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  const W = 260;
  const H = 70;
  const max = Math.max(0.05, ...known.map((p) => p[1])) * 1.15;
  const pt = (i: number, v: number): [number, number] => [10 + (i * (W - 20)) / 6, H - 8 - (v / max) * (H - 16)];
  const path = known.map(([i, v]) => pt(i, v).join(",")).join("L");
  const last = known[known.length - 1];
  const change = avg !== null && prevAvg !== null && prevAvg > 0 ? (avg - prevAvg) / prevAvg : null;

  return (
    <section className="hm-trend" data-testid="loss-curve-placeholder">
      <div className="hm-sec-h"><h3>平均每个决策少赚</h3><span>近 7 天</span></div>
      {avg === null ? (
        <p className="hm-dim">打几手或做一组快练后显示。</p>
      ) : (
        <>
          <div className="hm-big">{avg.toFixed(2)}<small>bb</small></div>
          {known.length < 2 ? <p className="hm-dim" data-testid="loss-curve-data">再练一天就能看到走势。</p> : (
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" data-testid="loss-curve-data" aria-label="近 7 天每个决策平均少赚">
            <path d={`M${path}L${pt(last![0], 0)[0]},${H}L${pt(known[0]![0], 0)[0]},${H}Z`} className="hm-area" />
            <path d={`M${path}`} className="hm-line" />
            {last ? <circle cx={pt(last[0], last[1])[0]} cy={pt(last[0], last[1])[1]} r="4" className="hm-dot" /> : null}
          </svg>
          )}
          {change !== null ? (
            <span className={`hm-dim ${change <= 0 ? "is-good" : "is-bad"}`}>比上周{change <= 0 ? "少亏" : "多亏"} {Math.abs(Math.round(change * 100))}%</span>
          ) : null}
        </>
      )}
    </section>
  );
}

function Leaks({ logs, onPractice }: { logs: DecisionLog[] | null; onPractice: (ids?: string[]) => void }): ReactNode {
  const leaks = useMemo<Leak[]>(() => (logs ? leakReport(logs, { top: 6 }).filter((l) => l.mistakes > 0 && l.evLostBb >= 0.05).slice(0, 3) : []), [logs]);
  const [spots, setSpots] = useState<Record<string, TrainingSpot | null>>({});
  useEffect(() => {
    let alive = true;
    for (const leak of leaks) {
      const id = leak.sampleSpotIds[0];
      if (!id || spots[leak.conceptId] !== undefined) continue;
      void getSpot(id).then((s) => alive && setSpots((prev) => ({ ...prev, [leak.conceptId]: s }))).catch(() => {});
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaks]);

  if (logs === null) return null;
  const maxLost = Math.max(1, ...leaks.map((l) => l.evLostBb));
  return (
    <section className="hm-leaks" data-testid="leak-report-placeholder">
      <div className="hm-sec-h"><h3>亏得最多的局面</h3><span>{leaks.length ? "点开直接快练" : ""}</span></div>
      {leaks.length === 0 ? (
        <button type="button" className="hm-leak-empty" data-testid="leak-report" onClick={() => onPractice([])}>
          <span>还没有数据。先做一组快练，这里会排出最该练的三个局面。</span>
          <b>做一组快练 →</b>
        </button>
      ) : (
        <div className="thumbs hm-leak-grid" data-testid="leak-report">
          {leaks.map((leak) => {
            const spot = spots[leak.conceptId];
            return (
              <button type="button" key={leak.conceptId} className="thumb" data-testid={`leak-${leak.conceptId}`} onClick={() => onPractice(leak.conceptIds ?? [leak.conceptId])}>
                <span className="pt-stage thumb-stage">
                  {spot ? <PokerTable frame={frameFromObservation(spot.obs)} shape="wide" mini /> : <span className="hm-thumb-felt" />}
                </span>
                <span className="thumb-meta hm-leak-meta">
                  <span className="thumb-name">{leak.name}</span>
                  <span className="hm-lossbar"><b style={{ width: `${(leak.evLostBb / maxLost) * 100}%` }} /></span>
                  <span className="hm-leak-row">
                    <span>少赚 {leak.evLostBb.toFixed(1)}bb</span>
                    <span>{leak.mistakes}/{leak.decisions} 次失误</span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
