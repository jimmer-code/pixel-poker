import type { LegalActions } from "@pp/engine";

/** 只依赖 view 里和下注相关的字段，便于单测。 */
export interface BetView {
  legal: LegalActions | null;
  pot: number;
  seats: { seat: number; committedThisStreet: number }[];
  heroSeat: number;
}

export type BetFraction = number | "allin";

/** 下注/加注预设的目标金额（本街总下注额），会夹到引擎给的合法区间。 */
export function raiseTarget(view: BetView, fraction: BetFraction): number | null {
  const legal = view.legal;
  const range = legal?.betRange;
  if (!legal || !range) return null;
  if (fraction === "allin") return range.max;
  const me = view.seats.find((s) => s.seat === view.heroSeat);
  const potAfterCall = Math.max(1, view.pot + legal.callAmount);
  const raw =
    (me?.committedThisStreet ?? 0) +
    legal.callAmount +
    Math.round(potAfterCall * fraction);
  return Math.min(range.max, Math.max(range.min, raw));
}

/** 滑块/输入框的值也夹到合法区间。 */
export function clampToRange(view: BetView, value: number): number {
  const range = view.legal?.betRange;
  if (!range) return value;
  return Math.min(range.max, Math.max(range.min, Math.round(value)));
}
