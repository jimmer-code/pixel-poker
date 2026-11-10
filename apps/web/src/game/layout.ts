// PC / 手机布局判定：只依赖视口尺寸，纯函数，方便单测和折叠屏实时切换。
export type LayoutMode = "pc" | "mobile";

/**
 * PC：横向或接近方形的大屏（PLAN 10.2 的折叠屏展开 884×1000 也属于这里）。
 * 手机：竖屏窄屏（折叠状态 412×915、iPhone 375×812）。
 */
export function layoutFor(width: number, height: number): LayoutMode {
  if (!(width > 0) || !(height > 0)) return "pc";
  const aspect = width / height;
  return aspect >= 0.8 && width >= 640 ? "pc" : "mobile";
}

/** 像素画布的基础分辨率（PLAN 10.2）。 */
export const BASE_SIZE: Record<LayoutMode, { width: number; height: number }> = {
  pc: { width: 480, height: 270 },
  mobile: { width: 270, height: 480 },
};

/** 整数倍缩放：取能放进容器的最大整数倍，至少 1 倍。 */
export function integerScale(
  mode: LayoutMode,
  availableWidth: number,
  availableHeight: number,
): number {
  const base = BASE_SIZE[mode];
  const fit = Math.min(availableWidth / base.width, availableHeight / base.height);
  return Math.max(1, Math.floor(fit));
}
