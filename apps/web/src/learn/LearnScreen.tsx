// 学习模式入口（T-16 实现：训练场、错题本、手册、我的能力）。约定：App 只渲染 <LearnScreen onExit />，其余全在 src/learn/ 内。
export interface LearnScreenProps {
  onExit: () => void;
}

export function LearnScreen({ onExit }: LearnScreenProps) {
  return (
    <div className="menu-screen">
      <div className="menu-card">
        <p className="menu-sub">训练场（开发中）</p>
        <button type="button" className="btn menu-btn" onClick={onExit}>
          返回
        </button>
      </div>
    </div>
  );
}
