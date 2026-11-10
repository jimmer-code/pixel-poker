import { describe, expect, it } from "vitest";
import type { LegalActions } from "@pp/engine";
import { clampToRange, raiseTarget, type BetView } from "../src/game/betting";

const legal: LegalActions = {
  seat: 0,
  canFold: true,
  canCheck: false,
  callAmount: 20,
  betRange: { kind: "raise", min: 40, max: 300 },
};

const view: BetView = {
  legal,
  pot: 80,
  seats: [{ seat: 0, committedThisStreet: 10 }],
  heroSeat: 0,
};

describe("下注尺度", () => {
  it("按底池比例计算目标金额（含跟注额）", () => {
    // 已下注 10 + 跟注 20 + (80 + 20) * 1/2 = 80
    expect(raiseTarget(view, 1 / 2)).toBe(80);
    expect(raiseTarget(view, 1 / 3)).toBe(10 + 20 + 33);
  });

  it("全下取合法上限，超出范围会被夹住", () => {
    expect(raiseTarget(view, "allin")).toBe(300);
    expect(raiseTarget(view, 10)).toBe(300);
  });

  it("没有加注权限时返回 null", () => {
    expect(raiseTarget({ ...view, legal: { ...legal, betRange: null } }, 1 / 2)).toBeNull();
    expect(raiseTarget({ ...view, legal: null }, 1 / 2)).toBeNull();
  });

  it("滑块值夹到合法区间", () => {
    expect(clampToRange(view, 1)).toBe(40);
    expect(clampToRange(view, 999)).toBe(300);
    expect(clampToRange(view, 120.4)).toBe(120);
  });
});
