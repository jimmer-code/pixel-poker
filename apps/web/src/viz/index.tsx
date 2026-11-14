// 专业视图（PLAN 6.5.1 第③层）共享约定（2026-11-14）：T-30 实现，T-29 的 HUD「专业视图」按钮打开它。
// 内容：13×13 范围热力图（当前手牌高亮、点格看组合频率/EV）、范围对比（简明档位条 / 专业权益分布）。
// 数据只来自 advice（rangeStrategy、ranges）和 @pp/explain，不自己求解。
import type { Advice } from "@pp/advisor";
import type { Observation } from "@pp/engine";
import type { ExplainMode } from "@pp/explain";

export interface ProOverlayProps {
  advice: Advice;
  /** hero 视角观测（与 advice 同一时刻）。 */
  obs: Observation;
  mode: ExplainMode;
  /** PC：盖住牌桌区域的浮层；手机：全屏页。 */
  layout: "pc" | "mobile";
  onClose: () => void;
}

/** 占位实现：T-30 替换。 */
export function ProOverlay({ onClose }: ProOverlayProps) {
  return (
    <div className="pro-overlay" role="dialog" aria-label="专业视图">
      <p>专业视图开发中</p>
      <button type="button" onClick={onClose}>
        关闭
      </button>
    </div>
  );
}
