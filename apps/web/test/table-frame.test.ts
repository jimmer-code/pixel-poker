import { describe, expect, it } from "vitest";
import { applyAction, createTable, legalActions, observe, sitDown, startHand, type Observation, type PublicEvent, type TableState } from "@pp/engine";
import { seededRng } from "@pp/evaluator";
import type { GameView } from "../src/game/controller";
import { handSteps } from "../src/review/steps";
import type { HandRecord } from "../src/review/record";
import { generateSpots } from "../src/training/spots";
import { frameFromGameView, framesFromEvents, framesFromObservation, frameFromObservation, lastActs, positionNames } from "../src/table/frame";

function table(): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: 1, bigBlind: 2 } as never);
  for (let i = 0; i < 6; i++) s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack: 200 });
  return startHand(s, seededRng(42));
}

/** 按「能过就过、能跟就跟」把这手推进 n 步，第 raiseAt 步加注。 */
function play(s: TableState, steps: number, raiseAt = -1): TableState {
  for (let i = 0; i < steps && s.hand && !s.hand.finished && s.hand.toAct !== null; i++) {
    const seat = s.hand.toAct;
    const la = legalActions(s);
    if (!la) break;
    const a = i === raiseAt && la.betRange ? { type: la.betRange.kind, to: la.betRange.min } as const
      : la.canCheck ? { type: "check" } as const : { type: "call" } as const;
    s = applyAction(s, seat, a);
  }
  return s;
}

describe("table frames", () => {
  it("replaying an observation ends exactly on the observation", () => {
    for (const steps of [0, 3, 6, 9, 14]) {
      const s = play(table(), steps, 2);
      if (!s.hand || s.hand.finished) continue;
      const obs = observe(s, s.hand.toAct ?? 0);
      const frames = framesFromObservation(obs);
      const replayed = framesFromEvents({
        events: obs.events, heroSeat: obs.seat, heroCards: obs.holeCards,
        seats: obs.seats.map((x) => ({ seat: x.seat, name: x.name })), bigBlind: obs.bigBlind,
      }).at(-1)!;
      const direct = frameFromObservation(obs);
      expect(frames.length).toBe(obs.events.length + 1);
      expect(replayed.pot).toBe(direct.pot);
      expect(replayed.board).toEqual(direct.board);
      for (const seat of direct.seats) {
        const r = replayed.seats.find((x) => x.seat === seat.seat)!;
        expect([seat.seat, r.stack, r.bet, r.folded]).toEqual([seat.seat, seat.stack, seat.bet, seat.folded]);
      }
      // 总筹码守恒：桌上 + 面前 + 底池 = 6 × 200
      expect(direct.pot + direct.seats.reduce((a, x) => a + x.stack + x.bet, 0)).toBe(1200);
    }
  });

  it("never shows opponents' hole cards before a showdown", () => {
    const s = play(table(), 7, 1);
    const obs = observe(s, 3);
    for (const f of framesFromObservation(obs)) {
      for (const seat of f.seats) if (seat.seat !== 3) expect(seat.cards).toBeNull();
    }
  });

  it("names positions from the button", () => {
    const names = positionNames([0, 1, 2, 3, 4, 5], 3);
    expect([names.get(3), names.get(4), names.get(5), names.get(0), names.get(1), names.get(2)]).toEqual(["BTN", "SB", "BB", "UTG", "HJ", "CO"]);
  });

  it("clears street actions when a new board card is dealt but keeps folds", () => {
    const acts = lastActs([
      { type: "action", seat: 0, street: "preflop", action: { type: "fold" }, committed: 0, allIn: false },
      { type: "action", seat: 1, street: "preflop", action: { type: "call" }, committed: 2, allIn: false },
      { type: "board", street: "flop", cards: ["As", "Kd", "2c"] },
    ]);
    expect(acts.get(0)).toBe("fold");
    expect(acts.has(1)).toBe(false);
  });

  it("freezes positionBySeat at hand-start across folds", () => {
    let s = table();
    const button = s.hand!.button;
    const expected = Object.fromEntries(positionNames([0, 1, 2, 3, 4, 5], button));

    // Fold 3 players in a row (including checking direct observation frames at each step)
    const snapshots: Observation[] = [];
    for (let i = 0; i < 4; i++) {
      const obs = observe(s, s.hand!.toAct ?? 0);
      snapshots.push(obs);
      expect(frameFromObservation(obs).positionBySeat).toEqual(expected);
      if (i < 3) s = applyAction(s, s.hand!.toAct!, { type: "fold" });
    }

    const finalObs = snapshots[snapshots.length - 1]!;
    expect(finalObs.seats.filter((x) => x.folded).length).toBe(3);

    const frames = framesFromObservation(finalObs);
    // Before hand-start: empty
    expect(frames[0]!.positionBySeat).toEqual({});
    // Every frame from hand-start onward keeps the exact same frozen position map
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i]!.positionBySeat).toEqual(expected);
    }

    // Even if folded seats are omitted from obs.seats, hand-start keeps them frozen
    const prunedObs: Observation = {
      ...finalObs,
      seats: finalObs.seats.filter((x) => !x.folded),
    };
    expect(frameFromObservation(prunedObs).positionBySeat).toEqual(expected);
  });

  it("keeps positionBySeat frozen in frameFromGameView with or without events", () => {
    let s = table();
    const button = s.hand!.button;
    const expected = Object.fromEntries(positionNames([0, 1, 2, 3, 4, 5], button));
    s = applyAction(s, s.hand!.toAct!, { type: "fold" });
    s = applyAction(s, s.hand!.toAct!, { type: "fold" });
    const obs = observe(s, s.hand!.toAct ?? 0);
    const baseView: GameView = {
      phase: "hero",
      handId: obs.handId,
      handsPlayed: 1,
      autoplayTarget: null,
      errors: [],
      heroSeat: obs.seat,
      seats: obs.seats.map((x) => ({
        ...x,
        isHero: x.seat === obs.seat,
        isButton: x.seat === obs.button,
        thinking: false,
        holeCards: x.seat === obs.seat ? obs.holeCards : null,
        hasHoleCards: x.inHand,
        winnerAmount: 0,
        blind: null,
      })),
      board: obs.board,
      pot: obs.pot,
      street: obs.street,
      toAct: obs.toAct,
      waitingForHero: true,
      legal: obs.legal,
      button: obs.button,
      smallBlind: obs.smallBlind,
      bigBlind: obs.bigBlind,
      result: null,
      heroStack: 200,
      needsRebuy: false,
      done: false,
      events: obs.events,
    };
    expect(frameFromGameView(baseView).positionBySeat).toEqual(expected);
    // Fallback without events still counts folded seats as dealt in
    expect(frameFromGameView({ ...baseView, events: undefined }).positionBySeat).toEqual(expected);
  });

  it("falls back to dealt seats in handSteps when a legacy record has no hand-start event", () => {
    const legacyEvents: PublicEvent[] = [
      { type: "post-blind", seat: 1, kind: "sb", amount: 1 },
      { type: "post-blind", seat: 2, kind: "bb", amount: 2 },
      { type: "action", seat: 0, street: "preflop", action: { type: "fold" }, committed: 0, allIn: false },
      { type: "action", seat: 1, street: "preflop", action: { type: "call" }, committed: 2, allIn: false },
      { type: "award", seat: 2, amount: 4, potIndex: 0 },
      { type: "hand-end", handId: 1 },
    ];
    const rec: HandRecord = {
      v: 1,
      savedAt: 1,
      heroSeat: 2,
      history: {
        id: 1,
        button: 0,
        config: { maxSeats: 6, smallBlind: 1, bigBlind: 2 },
        startingStacks: { 0: 100, 1: 100, 2: 100 },
        holeCards: { 0: ["7h", "2c"], 1: ["Jd", "4s"], 2: ["Ac", "Jc"] },
        board: [],
        events: legacyEvents,
        finalStacks: { 0: 100, 1: 98, 2: 102 },
      },
      decisions: [],
    };
    const { steps } = handSteps(rec);
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.frame.positionBySeat).toEqual({ 0: "BTN", 1: "SB", 2: "BB" });
    }
  });

  it("labels spot-drill frames with the exact same hero position as the spot label", async () => {
    const spots = await generateSpots({ count: 16, rng: seededRng(20261226) });
    expect(spots.length).toBeGreaterThan(0);
    for (const spot of spots) {
      const direct = frameFromObservation(spot.obs);
      const replayed = framesFromObservation(spot.obs);
      const match = spot.label.match(/\b(BTN|SB|BB|UTG|HJ|CO)\b/);
      expect(match, `expected position in spot label: ${spot.label}`).not.toBeNull();
      const expectedPos = match![1]!;
      expect(direct.positionBySeat[spot.heroSeat], spot.id).toBe(expectedPos);
      // Folded players before the decision do not shift any label
      for (let i = 1; i < replayed.length; i++) {
        expect(replayed[i]!.positionBySeat, `${spot.id} frame ${i}`).toEqual(direct.positionBySeat);
      }
    }
  });
});
