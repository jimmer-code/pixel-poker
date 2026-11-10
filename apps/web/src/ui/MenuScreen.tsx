interface Props {
  onStart: () => void;
  onSettings: () => void;
}

export function MenuScreen({ onStart, onSettings }: Props) {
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
            onClick={onStart}
          >
            <span>开始自由桌</span>
            <small>100bb / 盲注 1/2</small>
          </button>
          <button type="button" className="btn menu-btn" onClick={onSettings}>
            <span>设置</span>
            <small>动画速度</small>
          </button>
          <button type="button" className="btn menu-btn" disabled>
            <span>主线课程</span>
            <span className="soon">即将推出</span>
          </button>
          <button type="button" className="btn menu-btn" disabled>
            <span>训练场</span>
            <span className="soon">即将推出</span>
          </button>
          <button type="button" className="btn menu-btn" disabled>
            <span>联机对战</span>
            <span className="soon">即将推出</span>
          </button>
        </div>

        <div className="menu-foot">
          <span>AGPL-3.0</span>
          <span>素材由代码生成</span>
          <span>键盘 F/C/R · 1–5 选下注尺度</span>
        </div>
      </div>
    </div>
  );
}
