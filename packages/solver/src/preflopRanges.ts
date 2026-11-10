// 翻前范围表 → postflop-solver 范围字符串（带 "AKs:0.25" 权重写法）。
// 权重口径与 @pp/strategy 的 rangeOf 一致：weight = reach × 动作频率。
// 本文件只做纯函数计算，不依赖 tables.ts（生成脚本在 Node 下直接读 data/preflop JSON，
// 等效性由 packages/solver/test/scenarios.test.ts 与 rangeOf 对比保证）。
import type { HandClass } from "../../evaluator/src/handclass.ts";
import type { PreflopActionName, PreflopTable } from "@pp/strategy";

export interface WeightedClass {
  hc: HandClass;
  /** 权重 = reach × freq ∈ (0,1] */
  weight: number;
}

/** 表内某动作的加权类别列表：reach（缺省 1）× 该动作频率；只保留 >0 项。 */
export function weightedClassesOfTable(
  table: PreflopTable,
  action: PreflopActionName,
): WeightedClass[] {
  const out: WeightedClass[] = [];
  for (const [hc, freqs] of Object.entries(table.strategy)) {
    const w = (table.reach?.[hc as HandClass] ?? 1) * (freqs[action] ?? 0);
    if (w > 0) out.push({ hc: hc as HandClass, weight: w });
  }
  return out;
}

/** 加权类别 → solver 范围字符串（"QQ,AKs:0.25,…"；权重 1 省略冒号）。 */
export function rangeToSolverString(classes: readonly WeightedClass[]): string {
  return classes
    .slice()
    .sort((a, b) => (a.hc < b.hc ? -1 : 1))
    .map(({ hc, weight }) => (weight >= 0.999999 ? hc : `${hc}:${trimNum(weight)}`))
    .join(",");
}

function trimNum(w: number): string {
  return String(Number(w.toFixed(6)));
}

/** 加权组合数（对报告用）：Σ 类别组合数 × 权重（对子 6、同花 4、不同花 12）。 */
export function weightedComboCount(classes: readonly WeightedClass[]): number {
  const n = (hc: string) => (hc.length === 2 ? 6 : hc.endsWith("s") ? 4 : 12);
  return classes.reduce((s, c) => s + n(c.hc) * c.weight, 0);
}
