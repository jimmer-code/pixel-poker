// PC / 平板 / 手机布局判定：只依赖视口尺寸，纯函数，方便单测和折叠屏实时切换。
export type LayoutMode = "pc" | "tablet" | "mobile";

/**
 * - tablet：接近方形的大屏（折叠屏展开 884×1000 等）。用 425×340 的基础分辨率 ×2，
 *   让牌桌宽度达到视口 85% 以上；教练面板改为底部抽屉。
 * - pc：横向大屏，480×270 按左侧可用区域等比显示 + 右侧教练面板。
 * - mobile：竖屏窄屏，270×480 ×整数倍 + 底部抽屉。
 */
export function layoutFor(width: number, height: number): LayoutMode {
  if (!(width > 0) || !(height > 0)) return "pc";
  const aspect = width / height;
  // 425×340 的 2× 是 850×680，需要视口宽 ≥ 870、高 ≥ 990 才能放进底部抽屉。
  if (aspect >= 0.78 && aspect <= 1.3 && width >= 870 && width <= 1000 && height >= 990) {
    return "tablet";
  }
  return aspect >= 0.8 && width >= 640 ? "pc" : "mobile";
}

/** 牌桌画布的基础布局尺寸。 */
export const BASE_SIZE: Record<LayoutMode, { width: number; height: number }> = {
  pc: { width: 480, height: 270 },
  tablet: { width: 425, height: 340 },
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

/**
 * 牌桌在不同上下文的显示缩放：手机/平板坚持整数倍，PC 用可用宽高的最大等比尺寸。
 * PC 左侧区域在 1280px 宽时只有约 800px，整数倍会退回 1×，导致牌桌明显偏小；
 * 画布按设备像素比输出，手机牌桌也保持清晰。
 */
export function displayScale(
  mode: LayoutMode,
  availableWidth: number,
  availableHeight: number,
): number {
  if (mode === "tablet") {
    // Keep the logical canvas inside both the table stage and its width. The
    // coach drawer reduces the available height, so width-only scaling would
    // make CSS max-height squeeze the canvas and distort the table.
    return Math.max(1, Math.min(availableWidth / BASE_SIZE.tablet.width, availableHeight / BASE_SIZE.tablet.height, 2));
  }
  if (mode !== "pc") return integerScale(mode, availableWidth, availableHeight);
  const base = BASE_SIZE[mode];
  const fit = Math.min(availableWidth / base.width, availableHeight / base.height);
  return Math.max(1, fit);
}
