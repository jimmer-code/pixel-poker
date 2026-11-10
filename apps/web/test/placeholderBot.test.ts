import { describe, expect, it } from "vitest";
import type { LegalActions, Observation } from "@pp/engine";
import { seededRng } from "@pp/evaluator";
import { isLegalChoice } from "../src/game/controller";
import { PlaceholderBot } from "../src/game/placeholderBot";

function makeObservation(legal: LegalActions, board: Observation["board"] = []): Observation {
  return {
    handId: 1,
    seat: 0,
    holeCards: ["As", "Kd"],
    board,
    street: board.length === 0 ? "preflop" : board.length === 3 ? "flop" : "river",
    button: 0,
    smallBlind: 1,
    bigBlind: 2,
    seats: [
      {
        seat: 0,
        playerId: "hero",
        name: "玩家",
        stack: 100,
        committedThisStreet: 0,
        folded: false,
        allIn: false,
        inHand: true,
      },
      {
        seat: 1,
        playerId: "bot",
        name: "对手",
        stack: 100,
        committedThisStreet: 6,
        folded: false,
        allIn: false,
        inHand: true,
      },
    ],
    pot: 10,
    toAct: 0,
    legal,
    events: [],
  };
}

const SCENARIOS: LegalActions[] = [
  { seat: 0, canFold: true, canCheck: true, callAmount: 0, betRange: null },
  {
    seat: 0,
    canFold: true,
    canCheck: true,
    callAmount: 0,
    betRange: { kind: "bet", min: 2, max: 100 },
  },
  {
    seat: 0,
    canFold: true,
    canCheck: false,
    callAmount: 4,
    betRange: { kind: "raise", min: 10, max: 100 },
  },
  { seat: 0, canFold: true, canCheck: false, callAmount: 80, betRange: null },
];

describe("PlaceholderBot", () => {
  it("在翻前/翻后、能加注/只能跟注等局面都返回合法动作", () => {
    const bot = new PlaceholderBot("测试 Bot");
    const boardSets: Observation["board"][] = [
      [],
      ["Ah", "7c", "2d"],
      ["Ah", "7c", "2d", "Ks", "9h"],
    ];
    let decisions = 0;
    for (const legal of SCENARIOS) {
      for (const board of boardSets) {
        for (let seed = 0; seed < 30; seed++) {
          const rng = seededRng(seed * 97 + 1);
          const decision = bot.decide(makeObservation(legal, board), rng);
          expect(decision.thinkMs).toBeGreaterThan(0);
          expect(isLegalChoice(legal, decision.action)).toBe(true);
          decisions++;
        }
      }
    }
    expect(decisions).toBe(SCENARIOS.length * boardSets.length * 30);
  });
});
