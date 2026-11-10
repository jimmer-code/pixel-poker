// 显示格式：简明模式一律用自然频数（10 次里约几次 / 100 次里约几次），
// 专业模式用百分比并保留一位小数（PLAN 6.5.5）。
import type { ActionDef, ActionKind, HeroFreq, Mix } from "./types";

export type Mode = "simple" | "pro";
export type Assist = "L1" | "L2" | "L3";

export function prob(x: number, mode: Mode): string {
  if (mode === "pro") return `${(x * 100).toFixed(1)}%`;
  const n = x * 10;
  const rounded = Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1);
  return `10 次里约 ${rounded} 次`;
}

export function freq(x: number, mode: Mode): string {
  if (mode === "pro") return `${(x * 100).toFixed(1)}%`;
  const n = x * 100;
  return `100 次里约 ${Math.round(n)} 次`;
}

/** 频率条内部的短标签，宽度不够时会被 CSS 截断。 */
export function freqShort(x: number, mode: Mode): string {
  if (x <= 0) return "0%";
  if (mode === "pro") return `${(x * 100).toFixed(1)}%`;
  return `${Math.round(x * 100)} 次`;
}

/** 紧凑列（表格/按钮副标题）用：简明给 100 次口径的次数，专业给一位小数百分比。 */
export function freqTight(x: number, mode: Mode): string {
  if (mode === "pro") return `${(x * 100).toFixed(1)}%`;
  return `${Math.round(x * 100)} 次`;
}

export function chips(n: number): string {
  const rounded = Math.abs(n - Math.round(n)) < 0.05 ? Math.round(n) : Math.round(n * 10) / 10;
  return rounded.toLocaleString("en-US");
}

export function chipsSigned(n: number): string {
  if (Math.abs(n) < 0.05) return "0";
  return `${n > 0 ? "+" : "−"}${chips(Math.abs(n))}`;
}

export function bb(n: number): string {
  return `${(n / 20).toFixed(1)} bb`;
}

export function actionName(kind: ActionKind): string {
  switch (kind) {
    case "fold":
      return "弃牌";
    case "check":
      return "过牌";
    case "call":
      return "跟注";
    case "bet":
      return "下注";
    case "raise":
      return "加注";
    case "allin":
      return "全下";
  }
}

export function actionText(a: ActionDef | HeroFreq): string {
  const name = actionName(a.kind);
  const amount = "amount" in a ? a.amount : undefined;
  if (amount === undefined) return name;
  if (a.kind === "raise") return `${name}到 ${chips(amount)}`;
  return `${name} ${chips(amount)}`;
}

export function actionClass(kind: ActionKind): string {
  if (kind === "fold") return "fold";
  if (kind === "check" || kind === "call") return "call";
  if (kind === "allin") return "allin";
  return "raise";
}

export function mixEntries(mix: Mix): { kind: ActionKind; value: number }[] {
  const out: { kind: ActionKind; value: number }[] = [];
  const order: ActionKind[] = ["fold", "check", "call", "bet", "raise", "allin"];
  for (const kind of order) {
    const value = mix[kind];
    if (value !== undefined && value > 0.0005) out.push({ kind, value });
  }
  return out;
}

export function dominantAction(freqs: number[], actions: ActionDef[]): { kind: ActionKind; index: number } {
  let best = 0;
  for (let i = 1; i < freqs.length; i++) if ((freqs[i] ?? 0) > (freqs[best] ?? 0)) best = i;
  return { kind: actions[best]?.kind ?? "fold", index: best };
}

/** 热力图格子用的大写字母，色弱用户只看文字也能分辨动作。 */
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
