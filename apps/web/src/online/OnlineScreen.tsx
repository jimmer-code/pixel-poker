// 联机模式入口（T-15 实现）。约定：App 只渲染 <OnlineScreen onExit />，其余全在 src/online/ 内。
export interface OnlineScreenProps {
  onExit: () => void;
}

export function OnlineScreen({ onExit }: OnlineScreenProps) {
  return (
    <div className="menu-screen">
      <div className="menu-card">
        <p className="menu-sub">联机对战（开发中）</p>
        <button type="button" className="btn menu-btn" onClick={onExit}>
          返回
        </button>
      </div>
    </div>
  );
}
