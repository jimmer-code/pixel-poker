// 专业视图的格式化与配色（PLAN 6.5.2）：动作颜色全站固定 ——
// 弃牌冷灰/蓝、过牌跟注绿、下注加注红且尺度越大越深；颜色之外一律配字母标签，
// 照顾色弱用户。简明模式用自然频数（10 次里约几次），专业模式用百分比一位小数。
import type { ActionKind, StrategyActionView } from "@pp/coach";
import { tr } from "../i18n";

/** 算法动作（StrategyActionView 的 kind）→ 文案。L1 只有 fold/call/raise/allin。 */
export function actionName(a: StrategyActionView, bigBlind?: number): string {
  // 定数额统一显示成 bb（和牌桌、按钮同一口径）；不给 bigBlind 时按原始筹码。
  const amt = a.to === undefined ? "" : bigBlind ? `${chipsText(a.to / Math.max(1, bigBlind))}bb` : String(a.to);
  switch (a.kind) {
    case "fold":
      return tr("Fold", "弃牌");
    case "check":
      return tr("Check", "过牌");
    case "call":
      return tr("Call", "跟注");
    case "bet":
      return a.to !== undefined
        ? tr(`Bet to ${amt}`, `下注到 ${amt}`)
        : a.potPct !== undefined
          ? tr(`Bet ${Math.round(a.potPct * 100)}% pot`, `下注 ${Math.round(a.potPct * 100)}%`)
          : tr("Bet", "下注");
    case "raise":
      return a.to !== undefined
        ? tr(`Raise to ${amt}`, `加注到 ${amt}`)
        : a.potPct !== undefined
          ? tr(`Raise ${Math.round(a.potPct * 100)}% pot`, `加注 ${Math.round(a.potPct * 100)}%`)
          : tr("Raise", "加注");
    case "allin":
      return tr("All-in", "全下");
  }
}

/** 频率条/图例里的短标签。 */
export function actionShort(a: StrategyActionView): string {
  switch (a.kind) {
    case "fold":
      return tr("F", "弃");
    case "check":
      return tr("X", "过");
    case "call":
      return tr("C", "跟");
    case "bet":
      return tr("B", "下");
    case "raise":
      return tr("R", "加");
    case "allin":
      return tr("A", "全下");
  }
}

/** 热力图格子里的字母（色弱用户只看字母也能分辨动作）。 */
export function actionLetter(kind: ActionKind): string {
  switch (kind) {
    case "fold":
      return "F";
    case "check":
      return "X";
    case "call":
      return "C";
    case "bet":
      return "B";
    case "raise":
      return "R";
    case "allin":
      return "A";
  }
}

/** 动作 → 配色类名（viz.css 里的 .vz-f-*）。下注尺度越大颜色越深。 */
export function actionClass(a: StrategyActionView): string {
  if (a.kind === "fold") return "vz-f-fold";
  if (a.kind === "check" || a.kind === "call") return "vz-f-call";
  if (a.kind === "allin") return "vz-f-allin";
  // bet/raise：按尺度分三档深色（<50% 底池 / 50–100% / >100%）。
  const pct = a.potPct ?? 0.5;
  if (pct < 0.5) return "vz-f-bet-sm";
  if (pct <= 1) return "vz-f-bet-md";
  return "vz-f-bet-lg";
}

export function pct(x: number, digits = 1): string {
  return `${(x * 100).toFixed(digits)}%`;
}

/** 简明模式的自然频数："10 次里约 3 次"。 */
export function naturalFreq(x: number): string {
  const n = x * 10;
  const rounded = Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
  return tr(`~${rounded} in 10`, `10 次里约 ${rounded} 次`);
}

/** 频率显示：专业百分比 / 简明自然频数。 */
export function freqText(x: number, mode: "simple" | "pro"): string {
  return mode === "pro" ? pct(x) : naturalFreq(x);
}

/** 组合数（可能是小数，按 0.1 取整）。 */
export function combosText(n: number): string {
  if (Math.abs(n - Math.round(n)) < 0.05) return String(Math.round(n));
  return n.toFixed(1);
}

export function chipsText(n: number): string {
  if (Math.abs(n - Math.round(n)) < 0.05) return String(Math.round(n));
  return (Math.round(n * 10) / 10).toFixed(1);
}

/** EV 文本：给了 bigBlind 时换成 bb（两位小数），否则按筹码。 */
export function evText(chips: number, bigBlind?: number): string {
  if (!bigBlind) return chipsText(chips);
  const v = chips / Math.max(1, bigBlind);
  return `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}bb`;
}

export function signedChips(n: number): string {
  if (Math.abs(n) < 0.05) return "0";
  return `${n > 0 ? "+" : "−"}${chipsText(Math.abs(n))}`;
}

/** 花色符号，用于牌面显示。 */
export const SUIT_SYMBOL: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

export function cardText(card: string): string {
  return `${card.slice(0, 1)}${SUIT_SYMBOL[card.slice(1)] ?? card.slice(1)}`;
}
