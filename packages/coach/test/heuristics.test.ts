// L4 启发式引擎：每条规则一个命中场景 + 输出结构（PLAN 7.5）。
// 窄范围 + 短公共牌时 equityVsRanges 走精确枚举，firedRules 断言确定性成立。
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Observation } from "@pp/engine";
import { parseRange, seededRng, type Card } from "@pp/evaluator";
import {
  heuristicInputFromObservation,
  heuristicSpot,
  parseHeuristicsYaml,
  parseReasonsYaml,
  suggestActionL4,
  type HeuristicInput,
} from "../src/index";

const HEURISTICS = parseHeuristicsYaml(
  readFileSync(new URL("../../../data/coach/heuristics.yaml", import.meta.url), "utf8"),
);
const REASONS = parseReasonsYaml(
  readFileSync(new URL("../../../data/coach/reasons.zh.yaml", import.meta.url), "utf8"),
);

const B = (...cs: string[]): Card[] => cs as Card[];
const R = (s: string) => parseRange(s);

const base: HeuristicInput = {
  hero: ["Kh", "Qd"],
  board: B("Ks", "7h", "2c", "5d", "9h"), // 河牌 K 高
  villainRanges: [R("QQ")],
  pot: 100,
  heroStack: 1000,
  toCall: 0,
  bigBlind: 10,
  position: "ip",
  rng: seededRng(1),
  iterations: 4000,
};

const run = (over: Partial<HeuristicInput>) => suggestActionL4({ ...base, ...over }, HEURISTICS, REASONS);
const freqOf = (r: ReturnType<typeof run>, kind: string) =>
  r.actions.filter((a) => a.action.kind === kind).reduce((s, a) => s + a.freq, 0);

describe("suggestActionL4：输出结构", () => {
  it("固定 L4 来源、EV 为 null、末尾固定启发式声明", () => {
    const r = run({});
    expect(r.source).toBe("L4");
    expect(r.actions.every((a) => a.ev === null)).toBe(true);
    expect(r.reasons[r.reasons.length - 1]).toContain("启发式");
    const sum = r.actions.reduce((s, a) => s + a.freq, 0);
    expect(sum).toBeCloseTo(1, 10);
    expect(r.equity).toBeGreaterThan(0.9); // 一对 K 对 QQ 河牌接近必胜
  });
});

describe("逐条规则", () => {
  it("dry-cbet-frequent：单挑干燥面高频小注", () => {
    const r = run({ board: B("Kd", "7h", "2c"), hero: ["Ah", "Qd"] });
    expect(r.firedRules).toContain("dry-cbet-frequent");
    expect(r.suggested).toMatchObject({ kind: "bet", potPct: 0.33 });
    expect(r.reasons.some((s) => s.includes("干燥"))).toBe(true);
  });

  it("wet-check-more：湿润面多过牌", () => {
    const r = run({ board: B("Jd", "Ts", "9h"), hero: ["2d", "3c"], villainRanges: [R("QQ")] });
    expect(r.firedRules).toContain("wet-check-more");
    expect(freqOf(r, "check")).toBeGreaterThan(0.9);
  });

  it("monotone-caution：单色面下注更谨慎", () => {
    const r = run({ board: B("Kh", "7h", "2h"), hero: ["Kd", "7s"], villainRanges: [R("AQs")] });
    expect(r.firedRules).toContain("monotone-caution");
    expect(r.reasons.some((s) => s.includes("单色面"))).toBe(true);
  });

  it("river-thin-value：河牌薄价值中注（equity = 0.75）", () => {
    // hero 一对 K 赢 JJ/QQ（12 组合）、输 AKs（4 组合）→ equity = 12/16 = 0.75
    const r = run({ villainRanges: [R("JJ,QQ,AKs")] });
    expect(r.firedRules).toContain("river-thin-value");
    expect(r.suggested).toMatchObject({ kind: "bet", potPct: 0.5 });
  });

  it("facing-bet-call：胜率够就跟注", () => {
    const r = run({ toCall: 50, pot: 100 });
    expect(r.firedRules).toContain("facing-bet-call");
    expect(r.suggested.kind).toBe("call");
    expect(freqOf(r, "call")).toBeGreaterThan(freqOf(r, "fold"));
  });

  it("mdf-marginal-call：赔率边缘多跟一点", () => {
    // hero Ah 同花听牌+高牌：33% 权益 vs KK；所需 90/270 ≈ 33.3%（margin ≈ -0.4%）
    const r = run({
      hero: ["Ah", "3d"],
      board: B("Qh", "7h", "2h", "5d"),
      villainRanges: [R("KK")],
      toCall: 90,
      pot: 90,
    });
    expect(r.firedRules).toContain("mdf-marginal-call");
    expect(r.firedRules).not.toContain("facing-bet-fold");
  });

  it("facing-bet-fold：胜率明显不够就弃牌", () => {
    const r = run({
      hero: ["8c", "9c"],
      board: B("Kh", "7h", "2h", "5d"),
      toCall: 80,
      pot: 100,
    });
    expect(r.firedRules).toContain("facing-bet-fold");
    expect(r.suggested.kind).toBe("fold");
    expect(freqOf(r, "fold")).toBeGreaterThan(0.8);
  });

  it("facing-bet-raise-strong：超强牌混入加注", () => {
    const r = run({ hero: ["Kh", "Kd"], board: B("Ks", "7h", "2h", "5d"), toCall: 50, pot: 100 });
    expect(r.firedRules).toContain("facing-bet-raise-strong");
    expect(freqOf(r, "raise")).toBeGreaterThan(0);
  });

  it("multiway-value-up / multiway-bluff-down / weak-give-up：多人底池", () => {
    const r = run({
      hero: ["3c", "4d"],
      board: B("Kd", "7h", "2s"),
      villainRanges: [R("QQ"), R("JJ")],
    });
    expect(r.firedRules).toContain("multiway-value-up");
    expect(r.firedRules).toContain("multiway-bluff-down");
    expect(r.firedRules).toContain("weak-give-up");
    expect(r.suggested.kind).toBe("check");
    expect(r.reasons.some((s) => s.includes("多人底池"))).toBe(true);
  });

  it("spr-low-jam：低 SPR 强牌全下", () => {
    const r = run({
      hero: ["Ah", "As"],
      pot: 200,
      heroStack: 150, // spr = 0.75
    });
    expect(r.firedRules).toContain("spr-low-jam");
    expect(r.suggested.kind).toBe("allin");
    expect(freqOf(r, "allin")).toBeGreaterThan(0.7);
  });

  it("spr-low-jam-facing：面对下注时不给过牌（PLAYTEST P0）", () => {
    const r = run({
      hero: ["Ah", "As"],
      pot: 200,
      heroStack: 150,
      toCall: 100,
    });
    expect(r.firedRules).toContain("spr-low-jam-facing");
    expect(freqOf(r, "check")).toBe(0);
    expect(freqOf(r, "allin")).toBeGreaterThan(0.7);
  });

  it("spr-low-fold：低 SPR 弱牌面对下注弃牌", () => {
    const r = run({
      hero: ["8c", "9c"],
      board: B("Kh", "7h", "2h", "5d"),
      pot: 200,
      heroStack: 150,
      toCall: 100,
    });
    expect(r.firedRules).toContain("spr-low-fold");
    expect(r.suggested.kind).toBe("fold");
  });
});

describe("heuristicSpot / heuristicInputFromObservation", () => {
  it("heuristicSpot → L4 SpotStrategy 带启发式标注", () => {
    const r = run({});
    const s = heuristicSpot(r, { pot: 100, bigBlind: 10 });
    expect(s.source).toBe("L4");
    expect(s.approximate).toBe(true);
    expect(s.approximations).toContain("启发式");
    expect(s.actions.length).toBeGreaterThan(0);
  });

  it("从 Observation 组装输入", () => {
    const obs: Observation = {
      handId: 1,
      seat: 0,
      holeCards: ["Kh", "Qd"],
      board: B("Ks", "7h", "2c"),
      street: "flop",
      button: 0,
      smallBlind: 5,
      bigBlind: 10,
      seats: [
        { seat: 0, playerId: "p0", name: "P0", stack: 900, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
        { seat: 1, playerId: "p1", name: "P1", stack: 800, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
      ],
      pot: 100,
      toAct: 0,
      legal: { seat: 0, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 900 } },
      events: [],
    };
    const input = heuristicInputFromObservation(obs, { 1: R("QQ") }, seededRng(2));
    expect(input.hero).toEqual(["Kh", "Qd"]);
    expect(input.pot).toBe(100);
    expect(input.toCall).toBe(0);
    expect(input.position).toBe("ip"); // button 位翻后最后行动
    expect(input.villainRanges).toHaveLength(1);
    expect(input.villainStacks).toEqual([800]);
  });
});
