import { useState } from "react";
import { loadTableRoster, saveTableRoster } from "../settings";
import type { TableRoster } from "../game/roster";
import { OpponentPicker } from "./OpponentPicker";

interface Props {
  onStart: (roster: TableRoster) => void;
  onDaily: () => void;
  onSettings: () => void;
  onLearn: () => void;
  onAbility: () => void;
  onHandbook: () => void;
  onOnline: () => void;
  onAbout: () => void;
  onReview: () => void;
  onlineUnavailable?: boolean;
}

export function MenuScreen({ onStart, onDaily, onSettings, onLearn, onAbility, onHandbook, onOnline, onAbout, onReview, onlineUnavailable = false }: Props) {
  const [roster, setRoster] = useState<TableRoster>(() => loadTableRoster());
  const [picking, setPicking] = useState(false);

  const changeRoster = (next: TableRoster): void => {
    setRoster(next);
    saveTableRoster(next);
  };

  if (picking) {
    return (
      <OpponentPicker
        roster={roster}
        onChange={changeRoster}
        onStart={() => onStart(roster)}
        onBack={() => setPicking(false)}
      />
    );
  }

  return (
    <div className="menu-screen">
      <div className="menu-card">
        <div className="menu-kicker">PIXEL POKER · 训练闭环</div>
        <h1 className="menu-title">
          像素<span>德州</span>
        </h1>
        <p className="menu-sub">每天花 15 分钟，把亏得最多的地方练熟。</p>

        <div className="menu-insights" aria-label="训练概览">
          <div className="menu-insight menu-insight-leak" data-testid="leak-report-placeholder">
            <span className="menu-insight-label">漏洞报告</span>
            <b>T-35 合并后接入</b>
            <small>自动找出最该练的概念</small>
          </div>
          <div className="menu-insight menu-insight-curve" data-testid="loss-curve-placeholder">
            <span className="menu-insight-label">近 7 天每决策平均亏损</span>
            <p className="menu-empty-state">数据积累后显示趋势</p>
            <small>T-35 合并后接入真实数据</small>
          </div>
        </div>

        <div className="menu-actions">
          <button
            type="button"
            className="btn btn-primary menu-btn menu-btn-featured"
            data-testid="open-daily"
            onClick={onDaily}
          >
            <span>今天练 15 分钟</span>
            <small>错题 → 漏洞快练 → 实战 30 手</small>
          </button>
          <button type="button" className="btn menu-btn" data-testid="open-learn" onClick={onLearn}>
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
        </div>

        <div className="menu-foot">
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
