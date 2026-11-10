// SpotStrategy 适配器：L1 翻前表 / NodeStrategy → 统一策略视图。
import { describe, expect, it } from "vitest";
import type { NodeStrategy } from "@pp/solver";
import {
  solverHandCandidates,
  spotFromActions,
  spotFromNode,
  spotFromPreflop,
} from "../src/index";

const ctx = { pot: 15, bigBlind: 10 };

describe("spotFromPreflop（L1 翻前表适配）", () => {
  it("rfi BTN AA：100% 加注，EV 为 null，raise.to = 2.5bb", () => {
    const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "AA", ctx);
    expect(s).not.toBeNull();
    expect(s!.source).toBe("L1");
    expect(s!.approximate).toBe(false);
    const raise = s!.actions.find((a) => a.action.kind === "raise")!;
    expect(raise.freq).toBe(1);
    expect(raise.ev).toBeNull();
    expect(raise.action.to).toBe(25); // raiseSizeBb 2.5 × bb 10
    expect(s!.actions.every((a) => a.ev === null)).toBe(true);
  });

  it("rfi BTN Q2s：fold/raise 各 50%（混合）", () => {
    const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "Q2s", ctx)!;
    const f = Object.fromEntries(s.actions.map((a) => [a.action.kind, a.freq]));
    expect(f.fold).toBeCloseTo(0.5, 10);
    expect(f.raise).toBeCloseTo(0.5, 10);
  });

  it("两张底牌 → 类别后查表（AhKd = AKo）", () => {
    const byClass = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "AKo", ctx)!;
    const byCards = spotFromPreflop({ kind: "rfi", hero: "BTN" }, ["Ah", "Kd"], ctx)!;
    expect(byCards.actions.map((a) => [a.action.kind, a.freq])).toEqual(
      byClass.actions.map((a) => [a.action.kind, a.freq]),
    );
  });

  it("vs-rfi BB vs BTN：含 call/raise/allin 动作", () => {
    const s = spotFromPreflop({ kind: "vs-rfi", hero: "BB", opener: "BTN" }, "A4s", ctx)!;
    const kinds = s.actions.map((a) => a.action.kind);
    expect(kinds).toContain("call");
    expect(kinds).toContain("raise");
    const call = s.actions.find((a) => a.action.kind === "call")!;
    expect(call.freq).toBeCloseTo(0.75, 10);
  });

  it("表不存在的局面返回 null；未覆盖类别按 100% fold", () => {
    expect(spotFromPreflop({ kind: "rfi", hero: "BB" }, "AA", ctx)).toBeNull();
    const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "72o", ctx)!;
    expect(s.actions).toHaveLength(1);
    expect(s.actions[0]!.action.kind).toBe("fold");
  });
});

describe("spotFromNode（L2/L3 求解结果适配）", () => {
  const node: NodeStrategy = {
    kind: "decision",
    player: "oop",
    actions: [
      { kind: "bet", amount: 75 },
      { kind: "check" },
      { kind: "fold" },
    ],
    hands: [
      { hand: "AhKs", freqs: [0.6, 0.3, 0.1], evs: [120, 90, 0], ev: 102 },
      { hand: "QdQc", freqs: [0.1, 0.8, 0.1], evs: [80, 95, 0], ev: 86 },
    ],
  };

  it("按组合取频率与 EV，bet 带 to/potPct", () => {
    const s = spotFromNode(node, "AhKs", { pot: 100, bigBlind: 10 }, { source: "L2" });
    expect(s.source).toBe("L2");
    expect(s.approximate).toBe(false);
    expect(s.actions).toHaveLength(3);
    const bet = s.actions[0]!;
    expect(bet.action).toMatchObject({ kind: "bet", to: 75, potPct: 0.75 });
    expect(bet.freq).toBeCloseTo(0.6, 10);
    expect(bet.ev).toBe(120);
    expect(s.actions[2]!.action.kind).toBe("fold");
  });

  it("两张底牌匹配（两种牌序都试）+ 近似标注", () => {
    const s = spotFromNode(node, ["Qc", "Qd"], { pot: 100, bigBlind: 10 }, {
      source: "L3",
      approximations: ["近似翻牌"],
    });
    expect(s.source).toBe("L3");
    expect(s.approximate).toBe(true);
    expect(s.approximations).toEqual(["近似翻牌"]);
    expect(s.actions[0]!.freq).toBeCloseTo(0.1, 10);
  });

  it("hand 带 :weight 后缀也能匹配", () => {
    const weighted: NodeStrategy = {
      kind: "decision",
      actions: [{ kind: "check" }],
      hands: [{ hand: "AhKs:0.5", freqs: [1], evs: [10], ev: 10 }],
    };
    const s = spotFromNode(weighted, "AhKs", { pot: 100, bigBlind: 10 }, { source: "L2" });
    expect(s.actions[0]!.freq).toBe(1);
  });

  it("组合不在节点 / 非决策节点 → 抛错", () => {
    expect(() => spotFromNode(node, "2c2d", ctx, { source: "L2" })).toThrow();
    const terminal: NodeStrategy = { kind: "terminal" };
    expect(() => spotFromNode(terminal, "AhKs", ctx, { source: "L2" })).toThrow();
  });
});

describe("solverHandCandidates / spotFromActions", () => {
  it("两种牌序", () => {
    expect(solverHandCandidates(["Ah", "Kd"])).toEqual(["AhKd", "KdAh"]);
  });

  it("手工构造：approximations 非空 → approximate", () => {
    const s = spotFromActions("L4", [{ action: { kind: "check" }, freq: 1, ev: null }], ctx, {
      approximations: ["启发式"],
    });
    expect(s.approximate).toBe(true);
    expect(s.pot).toBe(15);
  });
});
