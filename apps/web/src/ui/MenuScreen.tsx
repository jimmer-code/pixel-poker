import { useEffect, useMemo, useState } from "react";
import { loadResetStacksEachHand, loadTableRoster, saveResetStacksEachHand, saveTableRoster } from "../settings";
import type { TableRoster } from "../game/roster";
import { OpponentPicker } from "./OpponentPicker";
import { LeakReport } from "../training/LeakReport";
import { listDecisionLogs } from "../training/store";
import type { DecisionLog } from "../training/types";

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

export function MenuScreen({ onStart, onDaily, onSettings, onLearn, onPractice, onAbility, onHandbook, onOnline, onAbout, onReview, onlineUnavailable = false }: Props) {
  const [roster, setRoster] = useState<TableRoster>(() => loadTableRoster());
  const [resetStacksEachHand, setResetStacksEachHand] = useState(loadResetStacksEachHand);
  const [picking, setPicking] = useState(false);
  const [logs, setLogs] = useState<DecisionLog[] | null>(null);

  useEffect(() => {
    void listDecisionLogs().then(setLogs).catch(() => setLogs([]));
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
    <div className="menu-screen">
      <div className="menu-card">
        <header className="menu-header">
          <h1 className="menu-title">牌室<span>德州</span></h1>
          <p className="menu-sub">每天花 15 分钟，把亏得最多的地方练熟。</p>
        </header>

        <section className="menu-focus" aria-labelledby="daily-focus-title">
          <div className="menu-focus-copy">
            <h2 id="daily-focus-title">今天练 15 分钟</h2>
            <p>错题 → 漏洞快练 → 实战 30 手</p>
          </div>
          <ol className="menu-focus-steps" aria-label="今日训练流程">
            <li><b>01</b><span>复习错题</span></li>
            <li><b>02</b><span>快练漏洞</span></li>
            <li><b>03</b><span>实战 30 手</span></li>
            <li><b>04</b><span>看训练小结</span></li>
          </ol>
          <button
            type="button"
            className="btn btn-primary menu-focus-action"
            data-testid="open-daily"
            onClick={onDaily}
          >
            开始今天的训练 <span aria-hidden="true">→</span>
          </button>
        </section>

        <section className="menu-insights" aria-label="训练概览">
          <div className="menu-insight menu-insight-leak" data-testid="leak-report-placeholder">
            <LeakReport onPractice={onPractice} />
          </div>
          <div className="menu-insight menu-insight-curve" data-testid="loss-curve-placeholder">
            <div className="menu-insight-head"><span className="menu-insight-label">近 7 天每决策平均亏损</span><span className="menu-insight-unit">bb / 决策</span></div>
            <LossCurve logs={logs} />
          </div>
        </section>

        <nav className="menu-actions" aria-label="训练工具">
          <button type="button" className="btn menu-btn" data-testid="open-practice" onClick={() => onPractice()}>
            <span>快练</span>
            <small>按概念刷题，马上看到反馈</small>
          </button>
          <a
            className="btn menu-btn"
            data-testid="open-calc"
            href="/calc.html"
            style={{ textDecoration: "none" }}
          >
            <span>算牌器</span>
            <small>算胜率、心算练习、速查卡</small>
          </a>
          <button type="button" className="btn menu-btn" data-testid="start-game" onClick={() => setPicking(true)}>
            <span>自由桌</span>
            <small>选对手 · 100bb / 盲注 1/2</small>
          </button>
          <button type="button" className="btn menu-btn" data-testid="open-review" onClick={onReview}>
            <span>复盘</span>
            <small>逐街回放 · 评级 · 范围</small>
          </button>
          <button type="button" className="btn menu-btn" data-testid="open-ability" onClick={onAbility}>
            <span>我的能力 / 错题本</span>
            <small>看进步，也看该复习什么</small>
          </button>
          <button type="button" className="btn menu-btn" data-testid="open-handbook" onClick={onHandbook}>
            <span>手册</span>
            <small>底池赔率、范围和牌面纹理</small>
          </button>
        </nav>

        <div className="menu-foot">
          <button type="button" className="menu-secondary" data-testid="open-learn" onClick={onLearn}>
            训练场旧题库
          </button>
          <button type="button" className="menu-secondary" data-testid="open-online" onClick={onOnline}>
            联机对战 <small>需要服务器</small>
          </button>
          <button type="button" className="menu-secondary" onClick={onSettings}>
            设置
          </button>
          <button type="button" className="menu-about" data-testid="open-about" onClick={onAbout}>
            关于 · 致谢
          </button>
        </div>
        {onlineUnavailable ? (
          <div className="menu-static-notice" data-testid="online-static-notice">
            联机需要服务器；当前静态站点可以继续使用单机训练。
          </div>
        ) : null}
      </div>
    </div>
  );
}

function LossCurve({ logs }: { logs: DecisionLog[] | null }) {
  const days = useMemo(() => {
    const now = new Date();
    const values = Array.from({ length: 7 }, (_, offset) => {
      const day = new Date(now);
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() - (6 - offset));
      const next = new Date(day);
      next.setDate(next.getDate() + 1);
      const rows = (logs ?? []).filter((log) => log.at >= day.getTime() && log.at < next.getTime() && (log.source === "L1" || log.source === "L2" || log.source === "L3"));
      const loss = rows.reduce((sum, row) => sum + (row.evLossBb ?? (row.grade === "blunder" ? 1.5 : row.grade === "mistake" ? 0.5 : 0)), 0);
      return rows.length > 0 ? loss / rows.length : null;
    });
    return values;
  }, [logs]);
  const hasData = days.some((value) => value !== null);
  if (!hasData) return <p className="menu-empty-state">完成可信决策后显示趋势</p>;
  const max = Math.max(...days.map((value) => value ?? 0), 0.01);
  return (
    <div className="menu-real-curve" data-testid="loss-curve-data" aria-label="近 7 天每决策平均亏损">
      <span className="menu-curve-axis" aria-hidden="true"><b>{max.toFixed(1)}bb</b><b>0</b></span>
      <div className="menu-curve-bars">{days.map((value, index) => <i key={index} style={{ height: `${Math.max(8, ((value ?? 0) / max) * 100)}%` }} />)}</div>
    </div>
  );
}
