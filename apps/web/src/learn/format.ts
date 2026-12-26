// 显示格式（PLAN 6.5.5）：简明模式一律用自然频数「10 次里约几次」，
// 专业模式用百分比并保留一位小数。所有数字都来自题库的 meta / 公式包，不在这里现算。
import type { Card } from "@pp/evaluator";
import type { Mode } from "./types";
import { tr } from "../i18n";

export const SUIT_GLYPH: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };
export const SUIT_CLASS: Record<string, string> = { c: "learn-suit-c", d: "learn-suit-d", h: "learn-suit-h", s: "learn-suit-s" };

export function cardText(c: string): string {
  return `${c[0] ?? "?"}${SUIT_GLYPH[c[1] ?? ""] ?? ""}`;
}

export function cardsText(cs: readonly Card[] | readonly string[]): string {
  return cs.map((c) => cardText(c)).join(" ");
}

/** 0..1 的概率 → 显示文本。 */
export function probText(p: number, mode: Mode): string {
  const x = clamp01(p);
  if (mode === "pro") return `${(x * 100).toFixed(1)}%`;
  return tr(`~${n10(x)} in 10`, `10 次里约 ${n10(x)} 次`);
}

/** 自然频数：0.326 → "3.3"。最多一位小数，整数不补 .0。 */
function n10(p: number): string {
  const n = Math.round(p * 100) / 10;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function clamp01(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return Math.min(1, Math.max(0, p));
}

/** 专业口径百分比（0..1 → "32.6%"），仅用于与简明模式无关的辅助信息。 */
export function pct(p: number, digits = 1): string {
  return `${(p * 100).toFixed(digits)}%`;
}

/**
 * 把讲解文本里的百分比改写成自然频数（简明模式）。
 * 题库给的 explanation 是中文句子，只做显示层转换，不改任何判定。
 */
export function simpleify(text: string, mode: Mode): string {
  if (mode === "pro") return text;
  return text.replace(/(-?\d+(?:\.\d+)?)%/g, (whole, raw: string) => {
    const v = Number(raw);
    if (!Number.isFinite(v)) return whole;
    return tr(`~${n10(v / 100)} in 10`, `10 次里约 ${n10(v / 100)} 次`);
  });
}

export function dateText(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 下次复习时间：今天 / 明天 / N 天后 + 日期。 */
export function dueText(ts: number, now = Date.now()): string {
  const day = 86_400_000;
  const diff = ts - now;
  const days = Math.round(diff / day);
  let when: string;
  if (diff <= 0) when = tr("now", "现在");
  else if (days <= 0) when = tr("today", "今天");
  else if (days === 1) when = tr("tomorrow", "明天");
  else if (days < 30) when = tr(`in ${days} days`, `${days} 天后`);
  else when = dateText(ts).slice(0, 10);
  return tr(`${when} (${dateText(ts)})`, `${when}（${dateText(ts)}）`);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** "2026-06-01 09:30" 这样的短日期。 */
export function shortDate(ts: number): string {
  return dateText(ts).slice(5, 16);
}
