// 首页（PLAN 10.1）：今天练什么 + 近 7 天走势 + 亏得最多的局面（迷你牌桌，点开直接快练）+ 入口。
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { loadResetStacksEachHand, loadTableRoster, saveResetStacksEachHand, saveTableRoster } from "../settings";
import type { TableRoster } from "../game/roster";
import { OpponentPicker } from "./OpponentPicker";
import { dueSpots, listDecisionLogs } from "../training/store";
import { LeakReport } from "../training/LeakReport";
import type { DecisionLog } from "../training/types";
import { readDailyProgress, type DailyStep } from "../training/DailyScreen";
import { listHandRecords, type HandRecord } from "../review/record";
import { heroNet } from "../review/steps";
import { Card } from "../table/Card";
import { signedBb } from "../table/format";
import { tr } from "../i18n";
import { LangSwitch } from "../pro/LangSwitch";
import { spotsLeft, useLicense } from "../pro/license";
import "./menu.css";

interface Props {
  onStart: (roster: TableRoster, resetStacksEachHand: boolean) => void;
  onDaily: () => void;
  onSettings: () => void;
  onLearn: () => void;
  onPractice: (focusConceptIds?: string[]) => void;
  onWrongbook: () => void;
  /** 打开某一手的复盘（listHandRecords 的下标，最新 = 0）。 */
  onReviewHand?: (index: number) => void;
  onHandbook: () => void;
  onOnline: () => void;
  onAbout: () => void;
  onUpgrade: () => void;
  onReview: () => void;
  onlineUnavailable?: boolean;
}

const TRUSTED = new Set(["L1", "L2", "L3"]);
const lossOf = (row: DecisionLog): number => row.evLossBb ?? (row.grade === "blunder" ? 1.5 : row.grade === "mistake" ? 0.5 : 0);

export function MenuScreen({ onStart, onDaily, onSettings, onLearn, onPractice, onWrongbook, onReviewHand, onHandbook, onOnline, onAbout, onUpgrade, onReview, onlineUnavailable = false }: Props) {
  const [roster, setRoster] = useState<TableRoster>(() => loadTableRoster());
  const [resetStacksEachHand, setResetStacksEachHand] = useState(loadResetStacksEachHand);
  const [picking, setPicking] = useState(false);
  const [logs, setLogs] = useState<DecisionLog[] | null>(null);
  const [due, setDue] = useState<number | null>(null);
  const [daily] = useState(readDailyProgress);
  const license = useLicense();
  const left = spotsLeft(license);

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
        <span className="hm-brand">Pixel Poker</span>
        <span className="hm-tag">{tr("GTO Study Trainer", "GTO 数学训练器")}</span>
        <span className="bar-sp" />
        <button type="button" className={`bar-chip hm-pro${license.pro ? " is-pro" : ""}`} data-testid="open-upgrade" onClick={onUpgrade}>
          {license.pro ? "PRO" : tr("Go Pro", "升级 Pro")}
        </button>
        <button type="button" className="bar-chip hm-settings" data-testid="open-settings" onClick={onSettings}>{tr("Settings", "设置")}</button>
      </header>
      <main className="hm">
        {logs !== null && logs.length === 0 ? <Onboarding /> : null}
        <div className="hm-top">
          <Today step={daily.step} hands={daily.hands} due={due} onDaily={onDaily} streak={streakDays(logs ?? [])} />
          <Trend logs={logs} />
        </div>
        <LeakReport logs={logs} onPractice={onPractice} />
        <RecentHands onOpen={onReviewHand ?? (() => onReview())} onAll={onReview} />
        <nav className="hm-nav" aria-label={tr("Study tools", "训练工具")}>
          <button type="button" data-testid="start-game" onClick={() => setPicking(true)}><i className="hm-ico" aria-hidden="true">♠</i><b>{tr("Practice Table", "练习桌")}</b><span>{tr("Play 5 AI styles", "和 5 个风格 AI 打")}</span></button>
          <button type="button" data-testid="open-practice" onClick={() => onPractice()}><i className="hm-ico" aria-hidden="true">◎</i><b>{tr("Spot Trainer", "局面快练")}</b><span>{left === Number.POSITIVE_INFINITY ? tr("Unlimited spots", "不限题数") : tr(`${left} free spots left today`, `今天还剩 ${left} 道免费题`)}</span></button>
          <button type="button" data-testid="open-review" onClick={onReview}><i className="hm-ico" aria-hidden="true">↺</i><b>{tr("Hand Review", "复盘")}</b><span>{tr("Replay any hand on the table", "整手放回桌上重放")}</span></button>
          <button type="button" data-testid="open-wrongbook" onClick={onWrongbook}><i className="hm-ico" aria-hidden="true">✕</i><b>{tr("Mistake Notebook", "错题本")}{license.pro ? null : <i className="hm-pro-tag">PRO</i>}</b><span>{due ? tr(`${due} due for review`, `${due} 题待复习`) : tr("Re-drill the spots you missed", "做错的局面再练")}</span></button>
          <button type="button" data-testid="open-handbook" onClick={onHandbook}><i className="hm-ico" aria-hidden="true">§</i><b>{tr("Handbook", "手册")}</b><span>{tr("Odds, ranges, board texture", "赔率、范围、牌面")}</span></button>
          <a data-testid="open-calc" href="/calc.html"><i className="hm-ico" aria-hidden="true">%</i><b>{tr("Equity Calculator", "算牌器")}</b><span>{tr("Equity, mental math, cheat sheet", "胜率、心算、速查")}</span></a>
        </nav>
        <footer className="hm-foot">
          <button type="button" data-testid="open-learn" onClick={onLearn}>{tr("Study Camp · My Skills", "训练营 · 我的能力")}</button>
          <button type="button" data-testid="open-online" onClick={onOnline}>{tr("Multiplayer", "联机对战")}</button>
          <button type="button" data-testid="open-about" onClick={onAbout}>{tr("About · Credits", "关于 · 致谢")}</button>
          <span className="bar-sp" />
          <LangSwitch />
        </footer>
        {onlineUnavailable ? (
          <div className="hm-notice" data-testid="online-static-notice">{tr("Multiplayer needs a server; this site is single-player only.", "联机需要服务器，这个站点只能单机练。")}</div>
        ) : null}
      </main>
    </div>
  );
}

const DAILY_STEPS: readonly { id: DailyStep; label: string }[] = [
  { id: "wrongbook", label: tr("Review", "错题") },
  { id: "leaks", label: tr("20 spots", "快练 20") },
  { id: "hands", label: tr("30 hands", "实战 30") },
  { id: "summary", label: tr("Recap", "小结") },
];

/** 连续打卡天数：从今天（或昨天，今天还没练时）往回数，每天至少一个决策记录。 */
function streakDays(logs: readonly DecisionLog[]): number {
  if (logs.length === 0) return 0;
  const day = (t: number): number => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const days = new Set(logs.map((l) => day(l.at)));
  const dayMs = 86_400_000;
  let cur = day(Date.now());
  if (!days.has(cur)) cur -= dayMs;
  let n = 0;
  while (days.has(cur)) {
    n++;
    cur -= dayMs;
  }
  return n;
}

/** 第一次来：三步看懂这个工具（P2-3）。有了第一条训练记录就不再显示。 */
function Onboarding(): ReactNode {
  const steps = [
    { k: "1", t: tr("Play a hand", "打一手牌"), d: tr("Real table, real decisions. No sign-up.", "真牌桌、真决策，不用注册。") },
    { k: "2", t: tr("Colors on buttons = GTO", "按钮上的颜色 = GTO"), d: tr("Each action fills with its solver frequency.", "每个动作按求解器频率填色。") },
    { k: "3", t: tr("Graded in one second", "一秒出评级"), d: tr("Best / Mistake and the EV you gave up, then replay.", "最佳 / 失误和少赚的 EV，一键复盘。") },
  ];
  return (
    <section className="hm-onb" data-testid="onboarding" aria-label={tr("How it works", "怎么用")}>
      <span className="eyebrow">{tr("How it works · 1 minute", "1 分钟看懂")}</span>
      <ol>
        {steps.map((s) => (
          <li key={s.k}><i>{s.k}</i><b>{s.t}</b><span>{s.d}</span></li>
        ))}
      </ol>
    </section>
  );
}

function Today({ step, hands, due, onDaily, streak }: { step: DailyStep; hands: number; due: number | null; onDaily: () => void; streak: number }): ReactNode {
  const at = DAILY_STEPS.findIndex((s) => s.id === step);
  const started = at > 0 || hands > 0;
  const vis = [
    <span className="hm-vis hm-vis-cards" key="w" aria-hidden="true"><Card card={null} /><Card card={null} /></span>,
    <span className="hm-vis" key="l">{Array.from({ length: 8 }, (_, i) => <i key={i} className={`hm-vis-dot${i < 3 ? " on" : ""}`} />)}</span>,
    <span className="hm-vis" key="h"><i className="hm-vis-felt" /></span>,
    <span className="hm-vis" key="s">{[10, 18, 14, 24].map((h, i) => <i key={i} className="hm-vis-bar" style={{ height: h }} />)}</span>,
  ];
  return (
    <section className="hm-today" data-testid="daily-card">
      <div className="hm-today-h">
        <span className="hm-eyebrow">{tr("Daily GTO Challenge · always free", "每日 GTO 挑战 · 永久免费")}</span>
        {streak > 0 ? <span className="hm-streak" data-testid="streak">{tr(`${streak}-day streak`, `连续 ${streak} 天`)}</span> : null}
      </div>
      <h2>{tr("15 minutes of study today", "今天练 15 分钟")}</h2>
      <ol className="hm-steps">
        {DAILY_STEPS.map((s, i) => (
          <li key={s.id} className={i === at ? "is-on" : i < at ? "is-done" : ""}>
            {vis[i]}
            <span>{s.id === "wrongbook" && due !== null ? tr(`Review ${Math.min(10, due)}`, `错题 ${Math.min(10, due)}`) : s.id === "hands" && hands > 0 ? tr(`${hands}/30 hands`, `实战 ${hands}/30`) : s.label}</span>
          </li>
        ))}
      </ol>
      <div className="hm-cta-row">
        <button type="button" className="hm-cta" data-testid="open-daily" onClick={onDaily}>
          {step === "summary" ? tr("See today's recap", "看今天的小结") : started ? tr("Continue", "继续") : tr("Start challenge", "开始")}
        </button>
        <span className="hm-dim">{streak > 0 ? tr("Come back tomorrow to keep the streak.", "明天再来，保持连续。") : tr("Review, 20 spots, 30 hands, recap.", "错题、20 道快练、30 手实战、小结。")}</span>
      </div>
    </section>
  );
}

function Trend({ logs }: { logs: DecisionLog[] | null }): ReactNode {
  const { days, avg, prevAvg } = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dayMs = 86_400_000;
    const rows = (logs ?? []).filter((l) => TRUSTED.has(l.source) && l.grade !== "ungraded");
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
      <div className="hm-sec-h"><h3>{tr("Avg EV lost per decision", "平均每个决策少赚")}</h3><span>{tr("Last 7 days", "近 7 天")}</span></div>
      {avg === null ? (
        <p className="hm-dim">{tr("Play a few hands or a drill set to see this.", "打几手或做一组快练后显示。")}</p>
      ) : (
        <>
          <div className="hm-big">{avg.toFixed(2)}<small>bb</small></div>
          {known.length < 2 ? <p className="hm-dim" data-testid="loss-curve-data">{tr("One more day of study to see the trend.", "再练一天就能看到走势。")}</p> : (
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" data-testid="loss-curve-data" aria-label={tr("Average EV lost per decision, last 7 days", "近 7 天每个决策平均少赚")}>
            <path d={`M${path}L${pt(last![0], 0)[0]},${H}L${pt(known[0]![0], 0)[0]},${H}Z`} className="hm-area" />
            <path d={`M${path}`} className="hm-line" />
            {last ? <circle cx={pt(last[0], last[1])[0]} cy={pt(last[0], last[1])[1]} r="4" className="hm-dot" /> : null}
          </svg>
          )}
          {change !== null ? (
            <span className={`hm-dim ${change <= 0 ? "is-good" : "is-bad"}`}>{change <= 0 ? tr("Down", "比上周少亏") : tr("Up", "比上周多亏")} {Math.abs(Math.round(change * 100))}%{tr(" vs last week", "")}</span>
          ) : null}
        </>
      )}
    </section>
  );
}

/** 最近几手：底牌 + 输赢，点开直接复盘（填满桌面首页下方的空白，也是最常用的回看入口）。 */
function RecentHands({ onOpen, onAll }: { onOpen: (index: number) => void; onAll: () => void }): ReactNode {
  const [records] = useState<HandRecord[]>(() => {
    try {
      return listHandRecords().slice(0, 6);
    } catch {
      return [];
    }
  });
  if (records.length === 0) return null;
  return (
    <section className="hm-recent" data-testid="recent-hands">
      <div className="hm-sec-h"><h3>{tr("Recent hands", "最近几手")}</h3><button type="button" className="hm-recent-all" onClick={onAll}>{tr("Review all →", "全部复盘 →")}</button></div>
      <div className="hm-recent-row">
        {records.map((r, i) => {
          const net = heroNet(r) / Math.max(1, r.history.config.bigBlind);
          const cards = r.history.holeCards[r.heroSeat];
          return (
            <button type="button" key={`${r.savedAt}-${r.history.id}`} className="hm-recent-hand" data-testid={`recent-hand-${i}`} onClick={() => onOpen(i)}>
              <span className="pt-cardrow">{cards ? cards.map((c) => <Card key={c} card={c} />) : null}</span>
              <span className={`hm-recent-net ${net > 0 ? "is-up" : net < 0 ? "is-down" : ""}`}>{signedBb(net)}<small>bb</small></span>
              <span className="hm-recent-go">{tr("Review", "复盘")}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
