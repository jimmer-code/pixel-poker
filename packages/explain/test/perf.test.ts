// explain() 性能测试（T-28）：HUD 在 hero 决策点调用，翻/转/河各 20 次，报 p50/p95。
// 断言用宽松上限（本机 CI 也能过）：重点是防止数量级回归，不是毫秒级基准。
import { describe, expect, it } from "vitest";
import type { Advice } from "@pp/advisor";
import type { Observation } from "@pp/engine";
import { combosOf, type Card, type HandClass, type WeightedCombo } from "@pp/evaluator";
import { explain } from "../src/index";

const seat = (
  s: number,
  stack: number,
  committed = 0,
): Observation["seats"][number] => ({
  seat: s,
  playerId: `p${s}`,
  name: `P${s}`,
  stack,
  committedThisStreet: committed,
  folded: false,
  allIn: false,
  inHand: true,
});

/** 真实量级的对手范围（BTN vs BB 单挑 ~150 组合）。 */
function realisticRange(blockers: Card[]): WeightedCombo[] {
  const blocked = new Set(blockers);
  const classes: HandClass[] = [
    "AA", "KK", "QQ", "JJ", "TT", "99", "88", "77",
    "AKs", "AQs", "AJs", "ATs", "KQs", "KJs", "QJs", "JTs", "T9s", "98s",
    "AKo", "AQo", "AJo", "KQo", "KJo", "QJo", "JTo",
    "A9s", "A8s", "K9s", "Q9s", "J9s", "87s", "76s", "65s",
  ];
  const out: WeightedCombo[] = [];
  for (const hc of classes) {
    for (const [c1, c2] of combosOf(hc)) {
      if (!blocked.has(c1) && !blocked.has(c2)) out.push({ cards: [c1, c2], weight: 1 });
    }
  }
  return out;
}

function obs(board: Card[], hole: [Card, Card], callAmount: number): Observation {
  return {
    handId: 7,
    seat: 0,
    holeCards: hole,
    board,
    street: board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river",
    button: 0,
    smallBlind: 50,
    bigBlind: 100,
    seats: [seat(0, 4000), seat(1, 3800, callAmount)],
    pot: 800 + callAmount,
    toAct: 0,
    legal: { seat: 0, canFold: true, canCheck: callAmount === 0, callAmount, betRange: { kind: "raise", min: 400, max: 4000 } },
    events: [
      { type: "hand-start", handId: 7, button: 0, seats: [
        { seat: 0, playerId: "p0", stack: 4000 },
        { seat: 1, playerId: "p1", stack: 4000 },
      ] },
      ...(board.length >= 3 ? [{ type: "board" as const, street: "flop" as const, cards: board.slice(0, 3) }] : []),
      ...(board.length >= 4 ? [{ type: "board" as const, street: "turn" as const, cards: board.slice(3, 4) }] : []),
      ...(board.length >= 5 ? [{ type: "board" as const, street: "river" as const, cards: board.slice(4, 5) }] : []),
      ...(callAmount > 0 ? [{ type: "action" as const, seat: 1, street: (board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river") as "flop" | "turn" | "river", action: { type: "bet" as const, to: callAmount }, committed: callAmount, allIn: false }] : []),
    ],
  };
}

function advice(pot: number, bb: number): Advice {
  return {
    spot: {
      source: "L3",
      approximate: false,
      approximations: [],
      actions: [
        { action: { kind: "fold" }, freq: 0.2, ev: 0 },
        { action: { kind: "call" }, freq: 0.65, ev: 45 },
        { action: { kind: "raise", to: 1200 }, freq: 0.15, ev: 40 },
      ],
      pot,
      bigBlind: bb,
    },
    layer: "L3",
    approx: false,
    approximations: [],
    offGtoLine: false,
    ranges: {},
    timing: { totalMs: 0, solveMs: 0 },
  };
}

function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]!;
}

describe("explain() 性能（20 次/街，真实范围）", () => {
  const cases: { name: string; board: Card[]; hole: [Card, Card]; call: number }[] = [
    { name: "flop", board: ["Td", "9d", "6h"], hole: ["Kd", "8d"], call: 300 },
    { name: "turn", board: ["Td", "9d", "6h", "Qc"], hole: ["Kd", "8d"], call: 450 },
    { name: "river", board: ["Td", "9d", "6h", "Qc", "2s"], hole: ["Kd", "8d"], call: 600 },
  ];

  for (const c of cases) {
    it(`${c.name}：p95 ≤ 250ms（含对 ~150 组合范围的胜率）`, () => {
      const o = obs(c.board, c.hole, c.call);
      const a = advice(o.pot, o.bigBlind);
      a.ranges = { 0: [{ cards: c.hole, weight: 1 }], 1: realisticRange([...c.hole, ...c.board]) };
      const ms: number[] = [];
      // 热身 1 次（YAML 同步加载只算一次）
      explain(a, o);
      for (let i = 0; i < 20; i++) {
        const t = performance.now();
        explain(a, o);
        ms.push(performance.now() - t);
      }
      const p50 = percentile(ms, 50);
      const p95 = percentile(ms, 95);
      console.log(`[T-28 perf] ${c.name}: p50=${p50.toFixed(1)}ms p95=${p95.toFixed(1)}ms max=${Math.max(...ms).toFixed(1)}ms`);
      expect(p95).toBeLessThan(250);
    });
  }
});
