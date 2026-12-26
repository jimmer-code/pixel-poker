// 概念标签：tagDecision 从 Observation + SpotStrategy 推导概念 id（PLAN 6.3）。
import { describe, expect, it } from "vitest";
import type { Action, Observation, PublicEvent } from "@pp/engine";
import type { Card } from "@pp/evaluator";
import { conceptAncestors, indexConcepts, spotFromActions, tagDecision } from "../src/index";
import { parseConceptsYaml } from "../src/index";
import { readFileSync } from "node:fs";

const CONCEPTS = indexConcepts(
  parseConceptsYaml(readFileSync(new URL("../../../data/coach/concepts.yaml", import.meta.url), "utf8")),
);

type SeatRow = Observation["seats"][number];
const seat = (seat: number, over: Partial<SeatRow> = {}): SeatRow => ({
  seat,
  playerId: `p${seat}`,
  name: `P${seat}`,
  stack: 1000,
  committedThisStreet: 0,
  folded: false,
  allIn: false,
  inHand: true,
  ...over,
});

const act = (seat: number, street: string, action: Action): PublicEvent => ({
  type: "action",
  seat,
  street: street as "preflop" | "flop" | "turn" | "river",
  action,
  committed: 0,
  allIn: false,
});

function mkObs(over: Partial<Observation>): Observation {
  const seats = [0, 1, 2, 3, 4, 5].map((s) => seat(s));
  return {
    handId: 1,
    seat: 0,
    holeCards: ["Ah", "Kd"],
    board: [],
    street: "preflop",
    button: 0,
    smallBlind: 5,
    bigBlind: 10,
    seats,
    pot: 15,
    toAct: 0,
    legal: { seat: 0, canFold: true, canCheck: false, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    events: [
      {
        type: "hand-start",
        handId: 1,
        button: 0,
        seats: seats.map((s) => ({ seat: s.seat, playerId: s.playerId, stack: s.stack })),
      },
    ],
    ...over,
  };
}

describe("tagDecision：翻前", () => {
  it("全员弃到 BTN → preflop + preflop.rfi + preflop.rfi.BTN", () => {
    const obs = mkObs({}); // seat0 = BTN，无前序动作
    const tags = tagDecision(obs, null, CONCEPTS);
    expect(tags).toContain("preflop");
    expect(tags).toContain("preflop.rfi");
    expect(tags).toContain("preflop.rfi.BTN");
  });

  it("BB 面对 BTN 开池 → preflop.vs-rfi + preflop.bb-defense", () => {
    const obs = mkObs({
      seat: 2,
      events: [
        { type: "hand-start", handId: 1, button: 0, seats: [0, 1, 2, 3, 4, 5].map((s) => ({ seat: s, playerId: `p${s}`, stack: 1000 })) },
        act(0, "preflop", { type: "raise", to: 25 }),
      ],
      legal: { seat: 2, canFold: true, canCheck: false, callAmount: 15, betRange: { kind: "raise", min: 50, max: 1000 } },
    });
    const tags = tagDecision(obs, null, CONCEPTS);
    expect(tags).toContain("preflop.vs-rfi");
    expect(tags).toContain("preflop.bb-defense");
  });

  it("开池被 3bet → preflop.3bet + preflop.vs3bet", () => {
    const obs = mkObs({
      seat: 0,
      events: [
        { type: "hand-start", handId: 1, button: 0, seats: [0, 1, 2, 3, 4, 5].map((s) => ({ seat: s, playerId: `p${s}`, stack: 1000 })) },
        act(0, "preflop", { type: "raise", to: 25 }),
        act(1, "preflop", { type: "raise", to: 90 }),
      ],
      legal: { seat: 0, canFold: true, canCheck: false, callAmount: 65, betRange: { kind: "raise", min: 200, max: 1000 } },
    });
    const tags = tagDecision(obs, null, CONCEPTS);
    expect(tags).toContain("preflop.3bet");
    expect(tags).toContain("preflop.vs3bet");
  });
});

describe("tagDecision：翻后", () => {
  const flopBoard: Card[] = ["Kd", "7h", "2c"]; // K 高干燥彩虹面

  it("攻击方干燥面 c-bet 机会 → flop + texture.dry + flop.cbet.dry + position.ip", () => {
    const obs = mkObs({
      street: "flop",
      board: flopBoard,
      seat: 0, // BTN 攻击方
      pot: 65,
      events: [
        { type: "hand-start", handId: 1, button: 0, seats: [0, 2].map((s) => ({ seat: s, playerId: `p${s}`, stack: 1000 })) },
        act(0, "preflop", { type: "raise", to: 25 }),
        act(2, "preflop", { type: "call" }),
        { type: "board", street: "flop", cards: flopBoard },
      ],
      seats: [seat(0), seat(2)],
      legal: { seat: 0, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 900 } },
    });
    const tags = tagDecision(obs, null, CONCEPTS);
    expect(tags).toContain("flop");
    expect(tags).toContain("texture.dry");
    expect(tags).toContain("flop.cbet");
    expect(tags).toContain("flop.cbet.dry");
    expect(tags).toContain("position.ip");
  });

  it("防守方面对 cbet → flop.vs-cbet + odds.pot-odds + mdf", () => {
    const obs = mkObs({
      street: "flop",
      board: flopBoard,
      seat: 2, // BB 防守方
      pot: 95,
      events: [
        { type: "hand-start", handId: 1, button: 0, seats: [0, 2].map((s) => ({ seat: s, playerId: `p${s}`, stack: 1000 })) },
        act(0, "preflop", { type: "raise", to: 25 }),
        act(2, "preflop", { type: "call" }),
        { type: "board", street: "flop", cards: flopBoard },
        act(0, "flop", { type: "bet", to: 30 }),
      ],
      seats: [seat(0), seat(2)],
      legal: { seat: 2, canFold: true, canCheck: false, callAmount: 30, betRange: { kind: "raise", min: 90, max: 900 } },
    });
    const tags = tagDecision(obs, null, CONCEPTS);
    expect(tags).toContain("flop.vs-cbet");
    expect(tags).toContain("odds.pot-odds");
    expect(tags).toContain("mdf");
  });

  it("三人底池 + 低 SPR → multiway + spr.low + multiway.spr-low", () => {
    const obs = mkObs({
      street: "flop",
      board: ["Ts", "8d", "3h"],
      seat: 0,
      pot: 300,
      seats: [seat(0, { stack: 500 }), seat(1, { stack: 800 }), seat(2, { stack: 900 })],
      events: [
        { type: "hand-start", handId: 1, button: 0, seats: [0, 1, 2].map((s) => ({ seat: s, playerId: `p${s}`, stack: 500 })) },
        act(0, "preflop", { type: "raise", to: 100 }),
        act(1, "preflop", { type: "call" }),
        act(2, "preflop", { type: "call" }),
        { type: "board", street: "flop", cards: ["Ts", "8d", "3h"] },
      ],
    });
    const tags = tagDecision(obs, null, CONCEPTS);
    expect(tags).toContain("multiway");
    expect(tags).toContain("spr.low"); // eff 500 / pot 300 ≈ 1.7
    expect(tags).toContain("multiway.spr-low");
  });

  it("河牌一对面对下注 → river.bluffcatch；持坚果同花阻断 → river.blocker", () => {
    const events5: PublicEvent[] = [
      { type: "hand-start", handId: 1, button: 0, seats: [0, 1].map((s) => ({ seat: s, playerId: `p${s}`, stack: 1000 })) },
      act(0, "preflop", { type: "raise", to: 25 }),
      act(1, "preflop", { type: "call" }),
    ];
    const river1 = mkObs({
      street: "river",
      board: ["Kd", "7h", "2c", "5s", "9d"],
      holeCards: ["Qh", "Jh"], // Q 高牌 → 抓诈牌
      seat: 1,
      pot: 200,
      seats: [seat(0), seat(1)],
      events: [...events5, act(0, "river", { type: "bet", to: 100 })],
      legal: { seat: 1, canFold: true, canCheck: false, callAmount: 100, betRange: null },
    });
    expect(tagDecision(river1, null, CONCEPTS)).toContain("river.bluffcatch");

    const river2 = mkObs({
      street: "river",
      board: ["Kh", "7h", "2h", "5d", "9c"], // 三张红心
      holeCards: ["Ah", "Qd"], // 红心 A = 坚果同花阻断
      seat: 1,
      pot: 200,
      seats: [seat(0), seat(1)],
      events: events5,
      legal: { seat: 1, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 900 } },
    });
    expect(tagDecision(river2, null, CONCEPTS)).toContain("river.blocker");
  });

  it("L4 spot → heuristic + multiway.value-up；尺度近似 → sizing.mapped", () => {
    const obs = mkObs({
      street: "flop",
      board: ["Ts", "8d", "3h"],
      seats: [seat(0), seat(1), seat(2)],
      pot: 200,
    });
    const l4 = spotFromActions("L4", [{ action: { kind: "check" }, freq: 1, ev: null }], { pot: 200, bigBlind: 10 }, { approximations: ["启发式"] });
    const tags = tagDecision(obs, l4, CONCEPTS);
    expect(tags).toContain("heuristic");
    expect(tags).toContain("multiway.value-up");

    const mapped = spotFromActions("L3", [{ action: { kind: "bet", to: 50, potPct: 0.5 }, freq: 1, ev: 10 }], { pot: 200, bigBlind: 10 }, { approximations: ["已按 33%/75% 尺度近似"] });
    expect(tagDecision(obs, mapped, CONCEPTS)).toContain("sizing.mapped");

    const mappedEn = spotFromActions("L3", [{ action: { kind: "bet", to: 50, potPct: 0.5 }, freq: 1, ev: 10 }], { pot: 200, bigBlind: 10 }, { approximations: ["Approximated to 33%/75% pot (50%/50% split)"] });
    expect(tagDecision(obs, mappedEn, CONCEPTS)).toContain("sizing.mapped");
  });

  it("不传概念树时返回原始 id（含树里没有的也能发）", () => {
    const obs = mkObs({});
    const tags = tagDecision(obs);
    expect(tags).toContain("preflop.rfi.BTN");
  });
});

describe("概念树结构", () => {
  it("conceptAncestors 返回根到自身的路径", () => {
    const path = conceptAncestors(CONCEPTS, "flop.cbet.dry").map((n) => n.id);
    expect(path).toEqual(["flop", "cbet", "flop.cbet", "flop.cbet.dry"]);
  });
});
