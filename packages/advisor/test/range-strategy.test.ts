// Advice.rangeStrategy 单元测试（T-28）：L1 翻前表、L2/L3 节点、rep→actual 花色置换。
import { describe, expect, it } from "vitest";
import { getPreflopTable } from "@pp/strategy";
import type { SpotStrategy } from "@pp/coach";
import type { NodeStrategy } from "@pp/solver";
import {
  rangeStrategyFromNode,
  rangeStrategyFromPreflop,
  repToActualPerm,
} from "../src/index";

const spot = (actions: SpotStrategy["actions"]): SpotStrategy => ({
  source: "L2",
  approximate: false,
  approximations: [],
  actions,
  pot: 600,
  bigBlind: 100,
});

describe("rangeStrategyFromPreflop", () => {
  it("L1：翻前表所有类别展开成组合，freqs 对齐 spot.actions，evs=null", () => {
    const table = getPreflopTable({ kind: "rfi", hero: "BTN" });
    expect(table).not.toBeNull();
    const s = spot([
      { action: { kind: "fold" }, freq: 0.5, ev: null },
      { action: { kind: "call" }, freq: 0.1, ev: null },
      { action: { kind: "raise", to: 250 }, freq: 0.4, ev: null },
    ]);
    const rs = rangeStrategyFromPreflop(table!, s);
    expect(rs.actions.map((a) => a.kind)).toEqual(["fold", "call", "raise"]);
    expect(rs.hands.length).toBeGreaterThan(100); // 整段范围展开成具体组合
    for (const h of rs.hands.slice(0, 50)) {
      expect(h.freqs).toHaveLength(3);
      expect(h.freqs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
      expect(h.evs).toBeNull();
      expect(h.weight).toBeGreaterThan(0);
    }
    // AA 在 BTN RFI 里基本总是加注
    const aa = rs.hands.find((h) => h.combo === "AsAh" || h.combo === "AhAs");
    expect(aa).toBeDefined();
    expect(aa!.freqs[2]).toBeGreaterThan(0.5);
  });
});

describe("rangeStrategyFromNode", () => {
  const node: NodeStrategy = {
    kind: "decision",
    player: "ip",
    actions: [
      { kind: "chance" }, // 应被跳过
      { kind: "check" },
      { kind: "bet", amount: 200 },
      { kind: "none" }, // 应被跳过
    ],
    hands: [
      { hand: "AsKd:0.8", freqs: [0, 0.3, 0.7, 0], evs: [0, 10, 12, 0], ev: 11 },
      { hand: "QhJh", freqs: [0, 0.9, 0.1, 0], evs: [0, 8, 5, 0], ev: 8 },
    ],
  };
  const s = spot([
    { action: { kind: "check" }, freq: 0.4, ev: 9.5 },
    { action: { kind: "bet", to: 200, potPct: 1 / 3 }, freq: 0.6, ev: 10.5 },
  ]);

  it("repSuit=false：原样取组合，跳过 chance/none 动作，权重来自 actingRange", () => {
    const rs = rangeStrategyFromNode(node, s, {
      repSuit: false,
      actingRange: [
        { cards: ["As", "Kd"], weight: 0.6 },
        { cards: ["Qh", "Jh"], weight: 1 },
      ],
    });
    expect(rs.actions.map((a) => a.kind)).toEqual(["check", "bet"]);
    expect(rs.hands).toHaveLength(2);
    const ak = rs.hands.find((h) => h.combo === "AsKd")!;
    expect(ak.freqs).toEqual([0.3, 0.7]);
    expect(ak.evs).toEqual([10, 12]);
    expect(ak.weight).toBe(0.6); // actingRange 权重优先于 ":0.8" 后缀
    const qj = rs.hands.find((h) => h.combo === "QhJh")!;
    expect(qj.weight).toBe(1);
  });

  it("repSuit=true + perm：组合按花色置换映回实际翻牌", () => {
    // rep 翻牌 AhKd2c → 实际翻牌 AcKh2d：h→c、K 列花色 d→h、c→d…
    // 直接构造置换：rep 里的 s→c、d→h（让 "AsKd" 映成 "AcKh"）。
    const perm = { c: "d", d: "h", h: "c", s: "c" } as const;
    const rs = rangeStrategyFromNode(node, s, {
      repSuit: true,
      perm: perm as never,
      actingRange: [{ cards: ["Ac", "Kh"], weight: 0.9 }],
    });
    const mapped = rs.hands.find((h) => h.combo === "AcKh");
    expect(mapped).toBeDefined();
    expect(mapped!.weight).toBe(0.9);
    expect(mapped!.freqs).toEqual([0.3, 0.7]);
  });

  it("权重兜底：actingRange 查不到时用 ':w' 后缀，再不行 1", () => {
    const rs = rangeStrategyFromNode(node, s, { repSuit: false, actingRange: [] });
    expect(rs.hands.find((h) => h.combo === "AsKd")!.weight).toBe(0.8);
    expect(rs.hands.find((h) => h.combo === "QhJh")!.weight).toBe(1);
  });

  it("按解库筹码单位缩放 EV，频率保持不变", () => {
    const rs = rangeStrategyFromNode(node, s, { repSuit: false, actingRange: [], valueScale: 0.02 });
    expect(rs.hands.find((h) => h.combo === "AsKd")!.freqs).toEqual([0.3, 0.7]);
    expect(rs.hands.find((h) => h.combo === "AsKd")!.evs).toEqual([0.2, 0.24]);
  });
});

describe("repToActualPerm", () => {
  it("同构翻牌：置换把 rep 翻牌映到 actual 翻牌", () => {
    const perm = repToActualPerm(["Ah", "Kd", "2c"], ["Ac", "Kh", "2d"]);
    // rep A♥→actual A♣，K♦→K♥，2♣→2♦
    expect(perm["h"]).toBe("c");
    expect(perm["d"]).toBe("h");
    expect(perm["c"]).toBe("d");
    expect(perm["s"]).toBe("s");
  });

  it("非同构翻牌退回 loose 置换（不抛错）", () => {
    const perm = repToActualPerm(["Ah", "Kd", "2c"], ["9s", "8h", "7d"]);
    expect(Object.keys(perm).sort()).toEqual(["c", "d", "h", "s"]);
  });
});
