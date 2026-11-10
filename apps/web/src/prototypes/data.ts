// 原型数据入口：固定局面、牌面工具、评级阈值。运行时只读生成好的 fixtures.json。
import { HAND_CLASSES } from "@pp/evaluator";
import raw from "./fixtures/fixtures.json";
import type { ActionKind, FixtureA, FixtureB, FixtureC, Fixtures, HeroFreq } from "./types";

export const fixtures = raw as unknown as Fixtures;
export { HAND_CLASSES };

export type ScenarioKey = "A" | "B" | "C";
export type AnyFixture = FixtureA | FixtureB | FixtureC;

export const SCENARIOS: { key: ScenarioKey; short: string; label: string; sub: string }[] = [
  { key: "A", short: "A", label: "转牌赔率", sub: "K♦8♦ · 200 底池 · 对手下注 150" },
  { key: "B", short: "B", label: "翻前 A5s", sub: "BTN 开池 · BB 防守 · Leakproof 表" },
  { key: "C", short: "C", label: "河牌 GTO", sub: "BTN vs BB SRP · K 高诈唬" },
];

export function scenario(key: ScenarioKey): AnyFixture {
  return key === "A" ? fixtures.a : key === "B" ? fixtures.b : fixtures.c;
}

export const RANKS = ["A", "K", "Q", "J", "T", "9", "8", "7", "6", "5", "4", "3", "2"] as const;
export const SUIT_SYMBOL: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
export const SUIT_CLASS: Record<string, string> = { s: "s-s", h: "s-h", d: "s-d", c: "s-c" };

/** 13×13 网格行优先展开，与 @pp/evaluator 的 HAND_CLASSES 顺序一致。 */
export function gridCells(): string[] {
  return [...HAND_CLASSES];
}

export function cellClassOf(row: number, col: number): string {
  const hi = RANKS[row]!;
  const lo = RANKS[col]!;
  if (row === col) return `${hi}${hi}`;
  if (row < col) return `${hi}${lo}s`;
  return `${lo}${hi}o`;
}

export function heroClassOf(kind: ScenarioKey): string {
  return kind === "B" ? fixtures.b.heroClass : "K8s";
}

export function heroHandText(kind: ScenarioKey): string {
  const f = scenario(kind);
  return f.hero.map((c) => `${c[0]}${SUIT_SYMBOL[c[1]!] ?? c[1]}`).join("");
}

export function bestOf(freqs: HeroFreq[]): HeroFreq | null {
  const withEv = freqs.filter((f) => f.ev !== null);
  if (withEv.length === 0) return null;
  return withEv.reduce((a, b) => ((b.ev ?? 0) > (a.ev ?? 0) ? b : a));
}

export function evOf(freq: HeroFreq | undefined | null): number | null {
  if (!freq || freq.ev === null || freq.ev === undefined) return null;
  return freq.ev;
}

export function findFreq(freqs: HeroFreq[], kind: ActionKind, amount?: number): HeroFreq | undefined {
  return freqs.find((f) => f.kind === kind && (amount === undefined || f.amount === amount));
}

export const RATING_ORDER = ["最佳", "可接受", "失误", "大错"] as const;
export type Rating = (typeof RATING_ORDER)[number];

/** PLAN 6.1B：最佳 ≈0；可接受 <2% 底池；失误 2–8%；大错 >8%。混合策略的在局动作按最佳算。 */
export function ratingOf(evLoss: number, pot: number, chosenFreq: number, mixCount: number): Rating {
  if (chosenFreq >= 0.05 && mixCount >= 2) return "最佳";
  if (evLoss <= 0.01) return "最佳";
  const p = evLoss / pot;
  if (p < 0.02) return "可接受";
  if (p <= 0.08) return "失误";
  return "大错";
}

export function isMixedStrategy(freqs: HeroFreq[]): boolean {
  return freqs.filter((f) => f.freq >= 0.05).length >= 2;
}

/** 下注 b 时跟注不亏的临界值：b / (p + 2b) = equity。 */
export function criticalBet(pot: number, equity: number): number {
  return (equity * pot) / (1 - 2 * equity);
}

export function equityCurvePoints(streets: { label: string; equity: number }[]): string {
  return streets.map((s, i) => {
    const x = 8 + (i * 244) / Math.max(1, streets.length - 1);
    const y = 92 - s.equity * 76;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}
