// slots.ts 单测：切换公共牌张数后的焦点移动、选牌不静默覆盖已填槽位。
import { describe, expect, it } from "vitest";
import {
  buildSlotOrder,
  focusAfterBoardResize,
  resolveCardPick,
  type SlotState,
} from "./slots";

describe("focusAfterBoardResize", () => {
  it("0 → 3 且公共牌全空时聚焦 board[0]", () => {
    const board = [null, null, null, null, null];
    expect(focusAfterBoardResize(board, 3, { area: "hero", idx: 0 })).toEqual({
      area: "board",
      idx: 0,
    });
  });

  it("3 → 4 且前三张已填时聚焦 board[3]", () => {
    const board = ["2c", "7d", "Jh", null, null] as const;
    expect(focusAfterBoardResize(board, 4, { area: "hero", idx: 1 })).toEqual({
      area: "board",
      idx: 3,
    });
  });

  it("跳到第一个空的公共牌槽位（中间有空位）", () => {
    const board = ["2c", null, "Jh", null, null] as const;
    expect(focusAfterBoardResize(board, 5, { area: "villain", idx: 0 })).toEqual({
      area: "board",
      idx: 1,
    });
  });

  it("目标公共牌槽位全满时保持原焦点", () => {
    const board = ["2c", "7d", "Jh", null, null] as const;
    expect(focusAfterBoardResize(board, 3, { area: "hero", idx: 1 })).toEqual({
      area: "hero",
      idx: 1,
    });
  });

  it("切到翻前（0 张）时保持原焦点", () => {
    const board = [null, null, null, null, null];
    expect(focusAfterBoardResize(board, 0, { area: "hero", idx: 1 })).toEqual({
      area: "hero",
      idx: 1,
    });
  });
});

describe("resolveCardPick", () => {
  it("复现 P2-4：手牌已填且焦点在 Ah，切到 3 张公共牌后下一张牌进 board[0]", () => {
    const state: SlotState = {
      hero: ["Ah", "Kh"],
      board: [null, null, null, null, null],
      villain: [null, null],
    };
    const order = buildSlotOrder(3, "range");
    const active = focusAfterBoardResize(state.board, 3, { area: "hero", idx: 0 });
    expect(active).toEqual({ area: "board", idx: 0 });
    expect(resolveCardPick(state, order, active)).toEqual({
      target: { area: "board", idx: 0 },
      nextActive: { area: "board", idx: 1 },
    });
  });

  it("即使焦点仍停在已填的 hero[0]，也不会覆盖它，而是填下一个空位", () => {
    const state: SlotState = {
      hero: ["Ah", "Kh"],
      board: [null, null, null, null, null],
      villain: [null, null],
    };
    const order = buildSlotOrder(3, "range");
    expect(resolveCardPick(state, order, { area: "hero", idx: 0 })).toEqual({
      target: { area: "board", idx: 0 },
      nextActive: { area: "board", idx: 1 },
    });
  });

  it("当前焦点为空时直接填焦点，再按阅读顺序跳到下一个空位", () => {
    const state: SlotState = {
      hero: [null, null],
      board: [null, null, null, null, null],
      villain: [null, null],
    };
    const order = buildSlotOrder(3, "range");
    expect(resolveCardPick(state, order, { area: "board", idx: 1 })).toEqual({
      target: { area: "board", idx: 1 },
      nextActive: { area: "hero", idx: 0 },
    });
  });

  it("所有可见槽位都已填满时，覆盖当前焦点", () => {
    const state: SlotState = {
      hero: ["Ah", "Kh"],
      board: ["2c", "7d", "Jh", null, null],
      villain: ["Qs", "Qd"],
    };
    const order = buildSlotOrder(3, "hand");
    expect(resolveCardPick(state, order, { area: "hero", idx: 0 })).toEqual({
      target: { area: "hero", idx: 0 },
      nextActive: { area: "hero", idx: 0 },
    });
  });

  it("焦点不在当前可见槽位中时（例如切到 range 后仍指向 villain），不会写入隐藏槽位", () => {
    const state: SlotState = {
      hero: ["Ah", "Kh"],
      board: [null, null, null, null, null],
      villain: [null, null],
    };
    const order = buildSlotOrder(3, "range");
    expect(resolveCardPick(state, order, { area: "villain", idx: 0 })).toEqual({
      target: { area: "board", idx: 0 },
      nextActive: { area: "board", idx: 1 },
    });
  });

  it("隐藏槽位外的所有可见槽位已填满时，回落到第一个可见槽位", () => {
    const state: SlotState = {
      hero: ["Ah", "Kh"],
      board: ["2c", "7d", "Jh", null, null],
      villain: [null, null],
    };
    const order = buildSlotOrder(0, "range");
    expect(resolveCardPick(state, order, { area: "board", idx: 2 })).toEqual({
      target: { area: "hero", idx: 0 },
      nextActive: { area: "hero", idx: 0 },
    });
  });

  it("hand 模式下阅读顺序为 hero → board → villain", () => {
    const state: SlotState = {
      hero: ["Ah", "Kh"],
      board: ["2c", "7d", "Jh", null, null],
      villain: [null, null],
    };
    const order = buildSlotOrder(3, "hand");
    expect(resolveCardPick(state, order, { area: "board", idx: 0 })).toEqual({
      target: { area: "villain", idx: 0 },
      nextActive: { area: "villain", idx: 1 },
    });
  });
});
