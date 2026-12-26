import { describe, expect, it, beforeEach } from "vitest";
import { loadProgressState } from "../src/learn/storage";
import type { Advice } from "@pp/advisor";
import type { Observation } from "@pp/engine";
import {
  dueSpots,
  getSpot,
  listDecisionLogs,
  makeSpotFromObs,
  recordDecision,
  resetTrainingStoreForTests,
} from "../src/training/store";

const obs: Observation = {
  handId: 1,
  seat: 0,
  holeCards: ["As", "Kd"],
  board: [],
  street: "preflop",
  button: 0,
  smallBlind: 1,
  bigBlind: 2,
  seats: [
    { seat: 0, playerId: "hero", name: "Hero", stack: 100, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
    { seat: 1, playerId: "villain", name: "Villain", stack: 100, committedThisStreet: 2, folded: false, allIn: false, inHand: true },
  ],
  pot: 3,
  toAct: 0,
  legal: { seat: 0, canFold: true, canCheck: false, callAmount: 2, betRange: { kind: "raise", min: 4, max: 100 } },
  events: [],
};

function advice(source: "L1" | "L4"): Advice {
  return {
    spot: {
      source,
      approximate: source === "L4",
      approximations: source === "L4" ? ["启发式"] : [],
      actions: [{ action: { kind: "fold" }, freq: 1, ev: null }],
      pot: 3,
      bigBlind: 2,
    },
    layer: source,
    approx: source === "L4",
    approximations: source === "L4" ? ["启发式"] : [],
    offGtoLine: false,
    ranges: {},
    timing: { totalMs: 1, solveMs: 0 },
  };
}

describe("training store", () => {
  beforeEach(() => resetTrainingStoreForTests());

  it("记录日志、能力证据、可信错题和到期局面", async () => {
    const spot = makeSpotFromObs(obs, 0, "hand");
    const log = await recordDecision({ kind: "table", spot, advice: advice("L1"), action: { type: "raise", to: 10 }, now: 1_000 });
    expect(log.grade).toBe("mistake");
    expect((await listDecisionLogs()).map((x) => x.spotId)).toEqual([spot.id]);
    expect(await getSpot(spot.id)).not.toBeNull();
    const progress = await loadProgressState();
    expect(progress.mastery.events).toHaveLength(1);
    expect(progress.wrongbook.items).toHaveLength(1);
    expect((await dueSpots(1_000, 5)).map((x) => x.id)).toEqual([spot.id]);
  });

  it("L4 启发式不评级：不进能力证据、错题本或 spot 库（DESIGN.md）", async () => {
    const spot = makeSpotFromObs(obs, 0, "hand");
    const log = await recordDecision({ kind: "table", spot, advice: advice("L4"), action: { type: "raise", to: 10 }, now: 2_000 });
    expect(log.source).toBe("L4");
    expect(log.grade).toBe("ungraded");
    const progress = await loadProgressState();
    expect(progress.mastery.events).toHaveLength(0);
    expect(progress.wrongbook.items).toHaveLength(0);
    expect(await getSpot(spot.id)).toBeNull();
  });

  it("快练答错后答对会推进 SM-2", async () => {
    const spot = makeSpotFromObs(obs, 0, "preflop");
    await recordDecision({ kind: "drill", spot, advice: advice("L1"), action: { type: "raise", to: 10 }, now: 3_000 });
    const first = (await loadProgressState()).wrongbook.items[0]!;
    await recordDecision({ kind: "drill", spot, advice: advice("L1"), action: { type: "fold" }, now: 4_000 });
    const second = (await loadProgressState()).wrongbook.items[0]!;
    expect(second.id).toBe(first.id);
    expect(second.reps).toBe(1);
    expect(second.dueAt).toBeGreaterThan(4_000);
  });

  it("超出解树的全下记为 ungraded，不进能力证据、错题本或 spot 库", async () => {
    const flopObs: Observation = {
      ...obs,
      street: "flop",
      board: ["As", "7d", "2c"],
      pot: 240,
      bigBlind: 10,
      seats: [
        { seat: 0, playerId: "hero", name: "Hero", stack: 885, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
        { seat: 1, playerId: "villain", name: "Villain", stack: 885, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
      ],
      legal: { seat: 0, canFold: false, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 885 } },
    };
    const flopAdvice: Advice = {
      spot: {
        source: "L2",
        approximate: false,
        approximations: [],
        actions: [
          { action: { kind: "check" }, freq: 0.3, ev: 116 },
          { action: { kind: "bet", to: 79, potPct: 0.33 }, freq: 0.65, ev: 120 },
          { action: { kind: "bet", to: 180, potPct: 0.75 }, freq: 0.05, ev: 116 },
        ],
        pot: 240,
        bigBlind: 10,
      },
      layer: "L2",
      approx: false,
      approximations: [],
      offGtoLine: false,
      ranges: {},
      timing: { totalMs: 1, solveMs: 0 },
    };
    const spot = makeSpotFromObs(flopObs, 0, "flop");
    const log = await recordDecision({ kind: "drill", spot, advice: flopAdvice, action: { type: "bet", to: 885 }, now: 5_000 });
    expect(log.grade).toBe("ungraded");
    expect(log.evLossBb).toBeNull();
    expect(log.evLossPotPct).toBeNull();
    const progress = await loadProgressState();
    expect(progress.mastery.events).toHaveLength(0);
    expect(progress.wrongbook.items).toHaveLength(0);
    expect(await getSpot(spot.id)).toBeNull();
  });

  it("fallback 建议在实战和快练中都不评级、不进掌握度/错题本/spot 库，EV 为 null", async () => {
    const fbAdvice: Advice = {
      ...advice("L4"),
      fallback: true,
      spot: { ...advice("L4").spot, fallback: true },
    };
    const tableSpot = makeSpotFromObs(obs, 0, "hand");
    const tableLog = await recordDecision({ kind: "table", spot: tableSpot, advice: fbAdvice, action: { type: "raise", to: 10 }, now: 5_000 });
    expect(tableLog.grade).toBe("ungraded");
    expect(tableLog.evLossBb).toBeNull();
    expect(tableLog.evLossPotPct).toBeNull();

    const drillSpot = makeSpotFromObs(obs, 0, "preflop");
    const drillLog = await recordDecision({ kind: "drill", spot: drillSpot, advice: fbAdvice, action: { type: "raise", to: 10 }, now: 6_000 });
    expect(drillLog.grade).toBe("ungraded");
    expect(drillLog.evLossBb).toBeNull();
    expect(drillLog.evLossPotPct).toBeNull();

    const progress = await loadProgressState();
    expect(progress.mastery.events).toHaveLength(0);
    expect(progress.wrongbook.items).toHaveLength(0);
    expect(await getSpot(tableSpot.id)).toBeNull();
    expect(await getSpot(drillSpot.id)).toBeNull();
  });
});
