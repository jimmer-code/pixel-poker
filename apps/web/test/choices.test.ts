// 回归：PLAYTEST 2026-11-15 P0——面对全下时教练策略里带「过牌」，按钮出现非法过牌，点下去牌局卡死。
import { describe, expect, it } from "vitest";
import type { Advice } from "@pp/advisor";
import type { ActionStat } from "@pp/coach";
import type { LegalActions } from "@pp/engine";
import { adviceChoices, isLegal, type BetContext } from "../src/table/choices";

function advice(actions: ActionStat[]): Advice {
  return {
    spot: { source: "L4", approximate: true, approximations: [], actions, pot: 11650, bigBlind: 100 },
    layer: "L4",
    approx: true,
    approximations: [],
    offGtoLine: false,
    ranges: {},
  } as unknown as Advice;
}

const facingAllIn: LegalActions = { seat: 0, canFold: true, canCheck: false, callAmount: 6200, betRange: null };
const ctx = (legal: LegalActions): BetContext => ({ legal, pot: 11650, bigBlind: 100, committed: 0 });

describe("adviceChoices legality", () => {
  it("面对全下：策略里的过牌不出按钮，频率并到跟注", () => {
    const out = adviceChoices(advice([
      { action: { kind: "allin" }, freq: 0.8, ev: null },
      { action: { kind: "check" }, freq: 0.2, ev: null },
    ]), ctx(facingAllIn));
    expect(out.some((c) => c.action.type === "check")).toBe(false);
    for (const c of out) expect(isLegal(c.action, facingAllIn)).toBe(true);
    const call = out.find((c) => c.action.type === "call");
    expect(call?.freq).toBeCloseTo(0.2);
    expect(out.find((c) => c.action.type === "fold")).toBeTruthy();
  });

  it("可以过牌时：不出弃牌和跟注按钮", () => {
    const legal: LegalActions = { seat: 0, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 100, max: 5000 } };
    const out = adviceChoices(advice([
      { action: { kind: "fold" }, freq: 0.3, ev: null },
      { action: { kind: "call" }, freq: 0.3, ev: null },
      { action: { kind: "bet", potPct: 0.33 }, freq: 0.4, ev: null },
    ]), ctx(legal));
    expect(out.map((c) => c.action.type)).not.toContain("fold");
    expect(out.map((c) => c.action.type)).not.toContain("call");
    for (const c of out) expect(isLegal(c.action, legal)).toBe(true);
  });

  it("fallback 建议：所有按钮 freq/lossBb 都为 null，不显示假频率", () => {
    const fb = {
      ...advice([
        { action: { kind: "fold" }, freq: 0.8, ev: null },
        { action: { kind: "call" }, freq: 0.15, ev: null },
        { action: { kind: "raise", to: 12400 }, freq: 0.05, ev: null },
      ]),
      fallback: true,
    };
    const out = adviceChoices(fb, ctx(facingAllIn));
    expect(out.length).toBeGreaterThan(0);
    for (const c of out) {
      expect(c.freq).toBeNull();
      expect(c.lossBb).toBeNull();
    }
  });

  it("非 fallback 建议：策略外补齐的合法按钮 freq 仍为 0", () => {
    const out = adviceChoices(advice([{ action: { kind: "call" }, freq: 1, ev: null }]), ctx(facingAllIn));
    const fold = out.find((c) => c.action.type === "fold");
    expect(fold?.freq).toBe(0);
  });
});
