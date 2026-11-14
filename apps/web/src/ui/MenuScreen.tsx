import { useState } from "react";
import { loadTableRoster, saveTableRoster } from "../settings";
import type { TableRoster } from "../game/roster";
import { OpponentPicker } from "./OpponentPicker";

interface Props {
  onStart: (roster: TableRoster) => void;
  onSettings: () => void;
  onLearn: () => void;
  onOnline: () => void;
  onAbout: () => void;
  onReview: () => void;
}

export function MenuScreen({ onStart, onSettings, onLearn, onOnline, onAbout, onReview }: Props) {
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
        <div className="menu-kicker">PIXEL POKER · M1</div>
        <h1 className="menu-title">
          像素<span>德州</span>
        </h1>
        <p className="menu-sub">6 人桌 · 起始 100bb · 盲注 1/2 · 只用虚拟筹码</p>

        <div className="menu-actions">
          <button
            type="button"
            className="btn btn-primary menu-btn"
            data-testid="start-game"
            onClick={() => setPicking(true)}
          >
            <span>开始自由桌</span>
            <small>选对手 · 100bb / 盲注 1/2</small>
          </button>
          <button type="button" className="btn menu-btn" onClick={onSettings}>
            <span>设置</span>
            <small>动画速度</small>
          </button>
          <button type="button" className="btn menu-btn" disabled>
            <span>主线课程</span>
            <span className="soon">即将推出</span>
          </button>
          <button type="button" className="btn menu-btn" data-testid="open-learn" onClick={onLearn}>
            <span>训练场</span>
            <small>刷题 · 错题本 · 手册</small>
          </button>
          <button type="button" className="btn menu-btn" data-testid="open-online" onClick={onOnline}>
            <span>联机对战</span>
            <small>建房 · 邀请好友</small>
          </button>
          <button type="button" className="btn menu-btn" data-testid="open-review" onClick={onReview}>
            <span>复盘</span>
            <small>逐街回放 · 评级 · 范围</small>
          </button>
        </div>

        <div className="menu-foot">
          <span>AGPL-3.0</span>
          <span>素材由代码生成</span>
          <span>键盘 F/C/R · 1–5 选下注尺度</span>
          <button type="button" className="menu-about" data-testid="open-about" onClick={onAbout}>
            关于 · 致谢
          </button>
        </div>
      </div>
    </div>
  );
}
