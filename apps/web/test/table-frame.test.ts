import { describe, expect, it } from "vitest";
import { applyAction, createTable, legalActions, observe, sitDown, startHand, type TableState } from "@pp/engine";
import { seededRng } from "@pp/evaluator";
import { framesFromEvents, framesFromObservation, frameFromObservation, lastActs, positionNames } from "../src/table/frame";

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
});
