// L4 翻前收紧（T-31）：冷面对 3bet+、面对 ≥4bet、5bet+ 只允许 AA/KK；
// 以及 evLossVsSolution（校准脚本用的 EV 损失计算）的手算用例。
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Observation } from "@pp/engine";
import { parseRange, seededRng, type Card } from "@pp/evaluator";
import type { StrategyAction } from "@pp/solver";
import {
  evLossVsSolution,
  evUnderL4,
  heuristicInputFromObservation,
  solverActionIndexForLabel,
  suggestActionL4,
  type HeuristicInput,
} from "../src/heuristics";
import { parseHeuristicsYaml, parseReasonsYaml } from "../src/index";

const HEURISTICS = parseHeuristicsYaml(
  readFileSync(new URL("../../../data/coach/heuristics.yaml", import.meta.url), "utf8"),
);
const REASONS = parseReasonsYaml(
  readFileSync(new URL("../../../data/coach/reasons.zh.yaml", import.meta.url), "utf8"),
);
const R = (s: string) => parseRange(s);

const pfBase = (raises: number, over: Partial<HeuristicInput> = {}): HeuristicInput => ({
  hero: ["7h", "2d"],
  board: [],
  villainRanges: [R("TT+,AKs,AKo")],
  pot: 1500,
  heroStack: 9000,
  toCall: 1200,
  bigBlind: 100,
  position: "oop",
  rng: seededRng(7),
  iterations: 2000,
  preflop: { raises, heroCold: true, heroPos: "BB", lastRaiserPos: "BTN" },
  ...over,
});
const freqOf = (r: ReturnType<typeof suggestActionL4>, kind: string) =>
  r.actions.filter((a) => a.action.kind === kind).reduce((s, a) => s + a.freq, 0);

describe("翻前收紧：冷面对 3bet", () => {
  it("垃圾牌（72o）→ 弃牌", () => {
    const r = suggestActionL4(pfBase(2), HEURISTICS, REASONS);
    expect(r.suggested.kind).toBe("fold");
    expect(freqOf(r, "fold")).toBe(1);
    expect(r.firedRules).toContain("pf-vs3bet-fold");
  });

  it("AA → 继续（加注侧），不弃牌", () => {
    const r = suggestActionL4(pfBase(2, { hero: ["Ah", "As"] }), HEURISTICS, REASONS);
    expect(r.suggested.kind).not.toBe("fold");
    expect(freqOf(r, "fold")).toBe(0);
    expect(freqOf(r, "raise") + freqOf(r, "allin")).toBeGreaterThan(0);
    expect(r.firedRules).toContain("pf-vs3bet-aggro");
  });

  it("继续集跟注侧（BB 兜底：TT/AQs/AKo）→ 平跟", () => {
    for (const hero of [["Th", "Ts"], ["Ah", "Qh"], ["Ah", "Kd"]] as const) {
      const r = suggestActionL4(pfBase(2, { hero: hero as [Card, Card] }), HEURISTICS, REASONS);
      expect(r.suggested.kind).toBe("call");
      expect(freqOf(r, "call")).toBe(1);
    }
  });

  it("有位置表时按表收紧（BTN vs BB：AJs 跟注、72o 弃）", () => {
    const btn = { heroPos: "BTN" as const, lastRaiserPos: "BB" as const };
    const ajs = suggestActionL4(
      pfBase(2, { hero: ["Ah", "Jh"], preflop: { raises: 2, heroCold: true, ...btn } }),
      HEURISTICS,
      REASONS,
    );
    expect(ajs.suggested.kind).toBe("call");
    const junk = suggestActionL4(
      pfBase(2, { preflop: { raises: 2, heroCold: true, ...btn } }),
      HEURISTICS,
      REASONS,
    );
    expect(junk.suggested.kind).toBe("fold");
  });
});

describe("翻前收紧：面对 ≥4bet 与 5bet+", () => {
  it("面对 4bet：继续集外（66/72o）弃牌，AA 全下；按表 TT 也在全下侧", () => {
    for (const hero of [["6h", "6s"], ["7h", "2d"]] as const) {
      const r = suggestActionL4(pfBase(3, { hero: hero as [Card, Card] }), HEURISTICS, REASONS);
      expect(r.suggested.kind).toBe("fold");
      expect(freqOf(r, "fold")).toBe(1);
    }
    // BB-vs-BTN 表里 AA/TT 是 allin 侧
    for (const hero of [["Ah", "As"], ["Th", "Ts"]] as const) {
      const r = suggestActionL4(pfBase(3, { hero: hero as [Card, Card] }), HEURISTICS, REASONS);
      expect(r.suggested.kind).toBe("allin");
      expect(freqOf(r, "allin")).toBe(1);
    }
  });

  it("多人 5bet 战：QQ 不加注只能弃；AA/KK 全下", () => {
    const qq = suggestActionL4(pfBase(4, { hero: ["Qh", "Qs"] }), HEURISTICS, REASONS);
    expect(qq.suggested.kind).toBe("fold");
    expect(freqOf(qq, "raise") + freqOf(qq, "allin")).toBe(0);
    expect(qq.firedRules).toContain("pf-vs5bet-fold");
    for (const hero of [["Ah", "As"], ["Kh", "Ks"]] as const) {
      const r = suggestActionL4(pfBase(4, { hero: hero as [Card, Card] }), HEURISTICS, REASONS);
      expect(r.suggested.kind).toBe("allin");
      expect(freqOf(r, "allin")).toBe(1);
      expect(freqOf(r, "raise")).toBe(0);
    }
  });

  it("非冷 hero 面对多人加注战也收紧（翻前 L4 只打顶端）", () => {
    const r = suggestActionL4(
      pfBase(3, {
        hero: ["Ah", "Jh"],
        preflop: { raises: 3, heroCold: false, heroPos: "CO", lastRaiserPos: "BTN" },
      }),
      HEURISTICS,
      REASONS,
    );
    expect(r.suggested.kind).toBe("fold");
  });
});

describe("翻前规则与翻后规则互不影响", () => {
  it("翻后规则不命中翻前（firedRules 只有 pf-*）", () => {
    const r = suggestActionL4(pfBase(2), HEURISTICS, REASONS);
    expect(r.firedRules.length).toBeGreaterThan(0);
    expect(r.firedRules.every((id) => id.startsWith("pf-"))).toBe(true);
  });
});

describe("heuristicInputFromObservation：翻前上下文", () => {
  const seats = [0, 1, 2, 3, 4, 5].map((seat) => ({
    seat,
    playerId: `p${seat}`,
    name: `P${seat}`,
    stack: 10000,
    committedThisStreet: seat === 0 ? 900 : seat === 3 ? 300 : seat === 1 ? 50 : seat === 2 ? 100 : 0,
    folded: seat === 4 || seat === 5 || seat === 1,
    allIn: false,
    inHand: true,
  }));
  const obs: Observation = {
    handId: 1,
    seat: 2,
    holeCards: ["7h", "2d"],
    board: [],
    street: "preflop",
    button: 0,
    smallBlind: 50,
    bigBlind: 100,
    seats,
    pot: 1450,
    toAct: 2,
    legal: {
      seat: 2,
      canFold: true,
      canCheck: false,
      callAmount: 800,
      betRange: { kind: "raise", min: 1500, max: 9200 },
    },
    events: [
      { type: "hand-start", handId: 1, button: 0, seats: seats.map((s) => ({ seat: s.seat, playerId: s.playerId, stack: s.stack })) },
      { type: "post-blind", seat: 1, kind: "sb", amount: 50 },
      { type: "post-blind", seat: 2, kind: "bb", amount: 100 },
      { type: "action", seat: 3, street: "preflop", action: { type: "raise", to: 300 }, committed: 300, allIn: false },
      { type: "action", seat: 4, street: "preflop", action: { type: "fold" }, committed: 0, allIn: false },
      { type: "action", seat: 5, street: "preflop", action: { type: "fold" }, committed: 0, allIn: false },
      { type: "action", seat: 0, street: "preflop", action: { type: "raise", to: 900 }, committed: 900, allIn: false },
      { type: "action", seat: 1, street: "preflop", action: { type: "fold" }, committed: 50, allIn: false },
    ],
  };

  it("填 raises / heroCold / 位置", () => {
    const input = heuristicInputFromObservation(
      obs,
      { 0: R("QQ+,AKs"), 3: R("ATs+,KQs,AQo+") },
      seededRng(3),
    );
    expect(input.preflop).toMatchObject({
      raises: 2,
      heroCold: true,
      heroPos: "BB",
      lastRaiserPos: "BTN",
    });
    const r = suggestActionL4(input, HEURISTICS, REASONS);
    expect(r.suggested.kind).toBe("fold"); // BB 冷对 UTG 开池 + BTN 3bet，72o 弃
  });
});

describe("多人底池规则合理性（无真值，只查方向）", () => {
  // 43o 在 K72r 对紧范围权益 ~0.2（诈唬区：基准频率 bet 0.15/check 0.85）
  const post = (villains: number, hero: [Card, Card] = ["4h", "3h"]) => ({
    hero,
    board: ["Ks", "7h", "2c"] as Card[],
    villainRanges: Array.from({ length: villains }, () => R("22+,A2s+,KTs+,QTs+,JTs,A9o+,KJo+,QJo")),
    pot: 1500,
    heroStack: 9000,
    villainStacks: Array.from({ length: villains }, () => 9000),
    toCall: 0,
    bigBlind: 100,
    position: "ip" as const,
    rng: seededRng(11),
    iterations: 2000,
  });
  const betFreq = (r: ReturnType<typeof suggestActionL4>) =>
    Object.entries(r.freqs).filter(([k]) => k.startsWith("bet:")).reduce((s, [, f]) => s + f, 0);

  it("中等权益无人下注：多人底池的下注频率 ≤ 单挑", () => {
    const hu = suggestActionL4(post(1), HEURISTICS, REASONS);
    const mw = suggestActionL4(post(3), HEURISTICS, REASONS);
    expect(mw.firedRules).toContain("multiway-bluff-down");
    expect(betFreq(mw)).toBeLessThanOrEqual(betFreq(hu));
  });
});

describe("evLossVsSolution：手算用例", () => {
  const acts: StrategyAction[] = [{ kind: "check" }, { kind: "bet", amount: 50 }];

  it("solverActionIndexForLabel：bet:pct 按底池比例就近，allin 缺省退最大加注/下注", () => {
    expect(solverActionIndexForLabel("check", acts, 100)).toBe(0);
    expect(solverActionIndexForLabel("bet:0.5", acts, 100)).toBe(1);
    expect(solverActionIndexForLabel("bet:0.75", acts, 100)).toBe(1); // 只有一个 bet 动作
    expect(solverActionIndexForLabel("allin", acts, 100)).toBe(1); // 无 allin → 最大下注
    expect(solverActionIndexForLabel("fold", acts, 100)).toBe(-1); // 无 fold 动作
    const resp: StrategyAction[] = [{ kind: "fold" }, { kind: "call" }, { kind: "raise", amount: 150 }];
    expect(solverActionIndexForLabel("raise", resp, 100, 50)).toBe(2);
  });

  it("evUnderL4 / evLossVsSolution 手算", () => {
    // solver：check EV=0、bet50 EV=30；混合 EV=25；pot=100。
    // L4 {check:0.5, bet:0.5:0.5} → ev = 0.5*0 + 0.5*30 = 15 → loss = 10 筹码 = 10%pot。
    const freqs = new Map([["check", 0.5], ["bet:0.5", 0.5]]);
    expect(evUnderL4(freqs, acts, [0, 30], 100)).toBeCloseTo(15, 10);
    expect(evLossVsSolution(freqs, acts, [0, 30], 25, 100)).toBeCloseTo(10, 10);
    // 映射不到的频率按最差动作 EV 计：{fold:1} → fold 无对应动作 → min(0,30)=0 → loss=25。
    expect(evLossVsSolution(new Map([["fold", 1]]), acts, [0, 30], 25, 100)).toBeCloseTo(25, 10);
  });
});
