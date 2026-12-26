// 错题本（PLAN 6.1D）：做错的训练题与「失误/大错」实战决策进来，按 SM-2 安排复习。
//
// 与标准 SM-2（Wozniak 1987）的差异：
// 1. 失败项（q<3）：原算法要求当天反复重练到 q≥4；我们统一 interval=1 天（次日到期）。
// 2. 间隔用复习前存储的 EF 计算，随后按 q 更新 EF 供下次使用（主流实现的写法）。
// 3. 质量分由调用方给 0..5；提供 qualityOfGrade/qualityOfDrill 两个约定映射。
// 4. 同 key（同一道错题/同一决策点）重复进本不新增条目，只重置排程、保留 EF。
import type { Grade } from "@pp/coach";
import type { ProgressState, WrongbookState, WrongItem } from "./types";

export const DAY_MS = 86_400_000;
export const SM2_DEFAULT_EF = 2.5;
export const SM2_MIN_EF = 1.3;

/** 评级 → SM-2 质量分：best=5 / ok=4 / mistake=2 / blunder=1。 */
export function qualityOfGrade(grade: Grade): number {
  switch (grade) {
    case "best":
      return 5;
    case "ok":
      return 4;
    case "mistake":
      return 2;
    case "blunder":
      return 1;
    case "ungraded":
      return 4;
  }
}

/** 训练题结果 → 质量分：答对 3–5（按部分分），答错 0–2。 */
export function qualityOfDrill(correct: boolean, score: number): number {
  const s = Math.min(1, Math.max(0, score));
  return correct ? 3 + Math.round(s * 2) : Math.round(s * 2);
}

/** 错题入本（或同键重置排程）。返回新的 WrongbookState。 */
export function addWrongItem(
  wb: WrongbookState,
  input: { kind: "hand" | "drill"; key: string; ref: string; conceptIds: string[]; at: number },
): WrongbookState {
  const existing = wb.items.find((i) => i.key === input.key);
  if (existing) {
    const items = wb.items.map((i) =>
      i === existing
        ? {
            ...i,
            kind: input.kind,
            ref: input.ref,
            conceptIds: [...new Set([...i.conceptIds, ...input.conceptIds])],
            reps: 0,
            intervalDays: 0,
            dueAt: input.at,
          }
        : i,
    );
    return { ...wb, items };
  }
  const item: WrongItem = {
    id: `w${wb.nextSeq}`,
    key: input.key,
    kind: input.kind,
    ref: input.ref,
    conceptIds: [...input.conceptIds],
    addedAt: input.at,
    reps: 0,
    ef: SM2_DEFAULT_EF,
    intervalDays: 0,
    dueAt: input.at,
    lastReviewAt: null,
    lastQuality: null,
  };
  return { items: [...wb.items, item], nextSeq: wb.nextSeq + 1 };
}

/** 到期的错题（dueAt ≤ now），按到期时间升序。 */
export function dueItems(state: ProgressState, now: number): WrongItem[] {
  return state.wrongbook.items
    .filter((i) => i.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id));
}

/** 全部错题（按到期时间升序）。 */
export function wrongItems(state: ProgressState): WrongItem[] {
  return [...state.wrongbook.items].sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id));
}

/**
 * SM-2 复习：q 0..5；q<3 重置 reps 并 interval=1 天；
 * q≥3 时 reps+1，间隔序列 1、6、以后 round(上次间隔 × EF)，随后更新 EF（下限 1.3）。
 */
export function review(
  state: ProgressState,
  itemId: string,
  quality: number,
  now: number,
): ProgressState {
  const item = state.wrongbook.items.find((i) => i.id === itemId);
  if (!item) throw new Error(`unknown wrong item: ${itemId}`);
  const q = Math.min(5, Math.max(0, Math.round(quality)));

  let reps: number;
  let intervalDays: number;
  if (q < 3) {
    reps = 0;
    intervalDays = 1;
  } else {
    reps = item.reps + 1;
    intervalDays = reps === 1 ? 1 : reps === 2 ? 6 : Math.round(item.intervalDays * item.ef);
  }
  const ef = Math.max(SM2_MIN_EF, item.ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));

  const items = state.wrongbook.items.map((i) =>
    i.id === itemId
      ? { ...i, reps, ef, intervalDays, dueAt: now + intervalDays * DAY_MS, lastReviewAt: now, lastQuality: q }
      : i,
  );
  return { ...state, wrongbook: { ...state.wrongbook, items } };
}
