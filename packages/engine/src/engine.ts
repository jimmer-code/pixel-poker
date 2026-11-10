// 规则引擎公开 API：桌子管理与手牌推进。所有函数都是纯函数。
import type { Card, Rng } from "@pp/evaluator";
import {
  applyPlayerAction,
  beginHand,
  cloneHand,
  cloneSeats,
  legalFor,
  type Draft,
} from "./internal";
import {
  IllegalActionError,
  type Action,
  type HandHistory,
  type LegalActions,
  type Observation,
  type SeatIndex,
  type TableConfig,
  type TableState,
} from "./types";

function assertConfig(config: TableConfig): void {
  if (config.maxSeats !== 6 && config.maxSeats !== 9) throw new Error("maxSeats must be 6 or 9");
  if (!Number.isInteger(config.smallBlind) || config.smallBlind <= 0) throw new Error("bad smallBlind");
  if (!Number.isInteger(config.bigBlind) || config.bigBlind <= config.smallBlind) throw new Error("bad bigBlind");
}

export function createTable(config: TableConfig): TableState {
  assertConfig(config);
  return {
    config,
    seats: Array.from({ length: config.maxSeats }, () => null),
    button: null,
    handId: 0,
    hand: null,
  };
}

export function sitDown(
  s: TableState,
  seat: SeatIndex,
  p: { playerId: string; name: string; stack: number },
): TableState {
  if (!Number.isInteger(seat) || seat < 0 || seat >= s.config.maxSeats) throw new Error("bad seat");
  if (s.seats[seat]) throw new Error("seat occupied");
  if (!Number.isInteger(p.stack) || p.stack < 0) throw new Error("bad stack");
  const liveHand = s.hand !== null && !s.hand.finished;
  const seats = s.seats.slice();
  seats[seat] = {
    seat,
    playerId: p.playerId,
    name: p.name,
    stack: p.stack,
    sittingOut: liveHand, // 本手进行中坐下：本手坐出，下一手自动回到牌桌
  };
  const hand =
    liveHand && s.hand ? { ...s.hand, pendingUnsit: [...s.hand.pendingUnsit, seat] } : s.hand;
  return { ...s, seats, hand };
}

export function standUp(s: TableState, seat: SeatIndex): TableState {
  if (s.hand && !s.hand.finished) throw new Error("cannot stand up while a hand is in progress");
  if (!s.seats[seat]) throw new Error("seat not occupied");
  const seats = s.seats.slice();
  seats[seat] = null;
  return { ...s, seats };
}

export function setSittingOut(s: TableState, seat: SeatIndex, v: boolean): TableState {
  const st = s.seats[seat];
  if (!st) throw new Error("seat not occupied");
  const seats = s.seats.slice();
  seats[seat] = { ...st, sittingOut: v };
  return { ...s, seats };
}

export function startHand(s: TableState, rng: Rng, opts?: { deck?: Card[] }): TableState {
  if (s.hand && !s.hand.finished) throw new Error("a hand is already in progress");
  const { draft, button } = beginHand(s, rng, opts?.deck);
  return { ...s, seats: draft.seats, button, handId: draft.h.id, hand: draft.h };
}

export function legalActions(s: TableState): LegalActions | null {
  const h = s.hand;
  if (!h || h.finished || h.toAct === null) return null;
  return legalFor(h, s.seats, h.toAct);
}

export function applyAction(s: TableState, seat: SeatIndex, a: Action): TableState {
  const h = s.hand;
  if (!h || h.finished) throw new IllegalActionError("no hand in progress");
  const d: Draft = { config: s.config, h: cloneHand(h), seats: cloneSeats(s.seats) };
  applyPlayerAction(d, seat, a);
  return { ...s, seats: d.seats, hand: d.h };
}

export function observe(s: TableState, seat: SeatIndex): Observation {
  const st = s.seats[seat];
  if (!st) throw new Error("seat not occupied");
  const h = s.hand;
  if (!h) throw new Error("no hand in progress");
  const n = s.config.maxSeats;
  const dealt = (i: number) => h.holeCards[i] != null;
  const seatsView = [];
  for (let i = 0; i < n; i++) {
    const x = s.seats[i];
    if (!x) continue;
    const d = dealt(i);
    const f = d && h.folded[i] === true;
    seatsView.push({
      seat: i,
      playerId: x.playerId,
      name: x.name,
      stack: x.stack,
      committedThisStreet: h.streetBet[i] ?? 0,
      folded: f,
      allIn: d && !f && x.stack === 0,
      inHand: d && !f,
    });
  }
  const pot = h.finished ? 0 : h.pot + h.streetBet.reduce((a, b) => a + b, 0);
  return {
    handId: h.id,
    seat,
    holeCards: dealt(seat) ? ([...h.holeCards[seat]!] as [Card, Card]) : null,
    board: [...h.board],
    street: h.street,
    button: h.button,
    smallBlind: s.config.smallBlind,
    bigBlind: s.config.bigBlind,
    seats: seatsView,
    pot,
    toAct: h.toAct,
    legal: !h.finished && h.toAct === seat ? legalFor(h, s.seats, seat) : null,
    events: [...h.events],
  };
}

export function handHistory(s: TableState): HandHistory {
  const h = s.hand;
  if (!h) throw new Error("no hand in progress");
  const holeCards: Record<SeatIndex, [Card, Card]> = {};
  const finalStacks: Record<SeatIndex, number> = {};
  for (const key of Object.keys(h.startStacks)) {
    const seat = Number(key);
    holeCards[seat] = [...h.holeCards[seat]!] as [Card, Card];
    finalStacks[seat] = (s.seats[seat]?.stack ?? 0) + (h.streetBet[seat] ?? 0);
  }
  return {
    id: h.id,
    button: h.button,
    config: s.config,
    startingStacks: { ...h.startStacks },
    holeCards,
    board: [...h.board],
    events: [...h.events],
    finalStacks,
  };
}
