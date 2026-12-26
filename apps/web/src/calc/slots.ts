// 计算器槽位焦点与补位顺序的纯逻辑。
import type { Card } from "@pp/evaluator";

export type SlotArea = "hero" | "board" | "villain";

export interface SlotRef {
  area: SlotArea;
  idx: number;
}

export type Slot = Card | null;

export interface SlotState {
  hero: readonly Slot[];
  board: readonly Slot[];
  villain: readonly Slot[];
}

export function sameSlot(a: SlotRef | null, b: SlotRef): boolean {
  return a !== null && a.area === b.area && a.idx === b.idx;
}

export function getSlotValue(state: SlotState, ref: SlotRef): Slot {
  const arr = ref.area === "hero" ? state.hero : ref.area === "board" ? state.board : state.villain;
  return arr[ref.idx] ?? null;
}

/** 自动补位顺序（阅读顺序）：hero → 公共牌 → 对手。 */
export function buildSlotOrder(boardN: number, oppMode: "hand" | "range"): SlotRef[] {
  const order: SlotRef[] = [
    { area: "hero", idx: 0 },
    { area: "hero", idx: 1 },
  ];
  for (let i = 0; i < boardN; i++) order.push({ area: "board", idx: i });
  if (oppMode === "hand") order.push({ area: "villain", idx: 0 }, { area: "villain", idx: 1 });
  return order;
}

/**
 * 切换公共牌张数（0/3/4/5）后的焦点：
 * 移到第一个空的公共牌槽位；如果已填满或没有公共牌槽位，保持原焦点不变。
 */
export function focusAfterBoardResize(
  board: readonly Slot[],
  nextBoardN: number,
  active: SlotRef,
): SlotRef {
  for (let i = 0; i < nextBoardN; i++) {
    if ((board[i] ?? null) === null) return { area: "board", idx: i };
  }
  return active;
}

/**
 * 从牌堆选牌时决定落点与下一焦点：
 * 当前焦点为空时才填入焦点；否则按阅读顺序找第一个空位；
 * 没有任何空位时才覆盖当前焦点（保留原有行为）。
 */
export function resolveCardPick(
  state: SlotState,
  slotOrder: readonly SlotRef[],
  active: SlotRef,
): { target: SlotRef; nextActive: SlotRef } {
  const isEmpty = (ref: SlotRef): boolean => getSlotValue(state, ref) === null;
  const fallback = slotOrder[0] ?? active;
  const safeActive = slotOrder.some((s) => sameSlot(s, active)) ? active : fallback;
  const target = isEmpty(safeActive) ? safeActive : (slotOrder.find(isEmpty) ?? safeActive);
  const nextActive = slotOrder.find((s) => !sameSlot(s, target) && isEmpty(s)) ?? target;
  return { target, nextActive };
}
