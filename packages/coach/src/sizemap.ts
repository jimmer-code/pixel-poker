// 下注尺度映射（PLAN 7.2）：玩家实际下注额不在抽象树里时，用伪谐波映射
// （pseudo-harmonic mapping）分摊到相邻两个抽象尺度。
//
// 出处：Ganzfried & Sandholm, "Action Translation in Extensive-Form Games with
// Large Action Spaces: Axioms, Paradoxes, and the Pseudo-Harmonic Mapping", IJCAI 2013.
//
// 设实际尺度 x（底池比例），相邻抽象尺度 A < x < B，则：
//   w(A) = (B − x)·(1 + A) / ((B − A)·(1 + x))      （论文里的 f_{A,B}(x)）
//   w(B) = 1 − w(A)
// 性质：w(A)/(1+A) + w(B)/(1+B) = 1/(1+x)。1/(1+x) 正是对手面对 x 尺度时的 MDF，
// 所以映射在期望意义下保持防守频率不变；且 w(A) 单调递减、在 A 处为 1、在 B 处为 0。

import { tr } from "@pp/i18n";

/** mapBetSize 的输出。 */
export interface SizeMapping {
  /** 映射到的抽象尺度（升序；精确命中或钳到边界时只有 1 个）。 */
  mapped: number[];
  /** 与 mapped 一一对应的权重，和为 1。 */
  weights: number[];
  /** 实际尺度是否不在抽象树里（需要近似说明）。 */
  approximated: boolean;
  /** 给点评卡用的说明文字，例如 "已按 33%/75% 尺度近似"。 */
  note: string;
}

function pctText(x: number): string {
  const p = x * 100;
  return `${Number.isInteger(p) ? p : p.toFixed(1)}%`;
}

/**
 * 把实际下注尺度 x（底池比例，例如 0.75）伪谐波映射到抽象尺度表。
 * - sizes：升序的抽象尺度（底池比例），必须全为正数；全下要算进来时用
 *   「有效筹码 / 底池」作为一个尺度放入。
 * - x <= 0 抛错（那不是下注）；x 等于某尺度（容差 tol 内）→ 权重 1；
 *   x 小于最小 / 大于最大 → 钳到边界尺度，权重 1，approximated = true。
 */
export function mapBetSize(
  x: number,
  sizes: readonly number[],
  opts: { tol?: number } = {},
): SizeMapping {
  if (!Number.isFinite(x) || x <= 0) {
    throw new Error(`mapBetSize: bet size must be positive, got ${x}`);
  }
  const s = sizes.slice().sort((a, b) => a - b);
  if (s.length === 0) throw new Error("mapBetSize: empty abstract size list");
  for (const v of s) {
    if (!Number.isFinite(v) || v <= 0) {
      throw new Error(`mapBetSize: abstract sizes must be positive, got ${v}`);
    }
  }
  const tol = opts.tol ?? 1e-6;

  // 精确命中某个尺度
  for (const v of s) {
    if (Math.abs(x - v) <= tol * Math.max(1, v)) {
      return { mapped: [v], weights: [1], approximated: false, note: "" };
    }
  }
  // 小于最小 / 大于最大 → 钳到边界
  const lo = s[0]!;
  const hi = s[s.length - 1]!;
  if (x < lo) {
    return {
      mapped: [lo],
      weights: [1],
      approximated: true,
      note: tr(
        `Approximated to ${pctText(lo)} pot (actual ${pctText(x)} below min size)`,
        `已按 ${pctText(lo)} 尺度近似（实际 ${pctText(x)} 低于抽象下限）`,
      ),
    };
  }
  if (x > hi) {
    return {
      mapped: [hi],
      weights: [1],
      approximated: true,
      note: tr(
        `Approximated to ${pctText(hi)} pot (actual ${pctText(x)} above max size)`,
        `已按 ${pctText(hi)} 尺度近似（实际 ${pctText(x)} 高于抽象上限）`,
      ),
    };
  }
  if (s.length === 1) {
    // 只有一个尺度时上面的分支已经覆盖（x≠s[0] 必然 < 或 > 它）
    return {
      mapped: [lo],
      weights: [1],
      approximated: true,
      note: tr(`Approximated to ${pctText(lo)} pot`, `已按 ${pctText(lo)} 尺度近似`),
    };
  }
  // 找相邻两个尺度 A < x < B
  let i = 0;
  while (s[i + 1]! < x) i++;
  const A = s[i]!;
  const B = s[i + 1]!;
  const wA = ((B - x) * (1 + A)) / ((B - A) * (1 + x));
  const wB = 1 - wA;
  const w = (v: number) => `${Math.round(v * 100)}%`;
  return {
    mapped: [A, B],
    weights: [wA, wB],
    approximated: true,
    note: tr(
      `Approximated to ${pctText(A)}/${pctText(B)} pot (${w(wA)}/${w(wB)} split)`,
      `已按 ${pctText(A)}/${pctText(B)} 尺度近似（权重 ${w(wA)}/${w(wB)}）`,
    ),
  };
}

/**
 * 从动作列表里抽出升序的抽象尺度表（potPct 去重排序）。
 * 没有 potPct 的动作不算进尺度映射域。
 */
export function abstractSizesOf(
  actions: readonly { potPct?: number }[],
): number[] {
  const set = new Set<number>();
  for (const a of actions) if (a.potPct !== undefined && a.potPct > 0) set.add(a.potPct);
  return [...set].sort((a, b) => a - b);
}
