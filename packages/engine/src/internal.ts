// 引擎内部实现：状态转移、下注轮、边池与摊牌。只被 engine.ts / observe.ts 使用。
import * as ev from "@pp/evaluator";
import type { Card, EvaluateFn, Rng } from "@pp/evaluator";
import {
  IllegalActionError,
  type Action,
  type HandState,
  type LegalActions,
  type SeatIndex,
  type SeatState,
  type Street,
  type TableConfig,
  type TableState,
} from "./types";

export interface Draft {
  config: TableConfig;
  h: HandState;
  seats: (SeatState | null)[];
}

const NEXT_STREET: Record<Street, "flop" | "turn" | "river" | null> = {
  preflop: "flop",
  flop: "turn",
  turn: "river",
  river: null,
};

function defaultEvaluate(cards: readonly Card[]): number {
  const fn = (ev as unknown as { evaluate?: EvaluateFn }).evaluate;
  if (typeof fn !== "function") throw new Error("no evaluator");
  return fn(cards);
}

export function cloneHand(h: HandState): HandState {
  return {
    ...h,
    board: [...h.board],
    holeCards: [...h.holeCards],
    folded: [...h.folded],
    streetBet: [...h.streetBet],
    contrib: [...h.contrib],
    acted: [...h.acted],
    raiseLocked: [...h.raiseLocked],
    events: [...h.events],
    pendingUnsit: [...h.pendingUnsit],
    startStacks: { ...h.startStacks },
  };
}

export function cloneSeats(seats: (SeatState | null)[]): (SeatState | null)[] {
  return seats.map((s) => (s ? { ...s } : null));
}

/** 参与发牌的座位：有座、stack>0、不 sittingOut，按座位号升序（= 顺时针） */
export function participantsOf(seats: (SeatState | null)[]): SeatIndex[] {
  const out: SeatIndex[] = [];
  for (let i = 0; i < seats.length; i++) {
    const s = seats[i];
    if (s && s.stack > 0 && !s.sittingOut) out.push(i);
  }
  return out;
}

/** pos 顺时针方向的下一个参与座位 */
function nextParticipant(parts: SeatIndex[], pos: SeatIndex): SeatIndex {
  for (const p of parts) if (p > pos) return p;
  return parts[0]!;
}

/** 发牌顺序：从按钮左边第一个参与者起顺时针 */
function dealOrder(parts: SeatIndex[], button: SeatIndex): SeatIndex[] {
  const first = nextParticipant(parts, button);
  const idx = parts.indexOf(first);
  return [...parts.slice(idx), ...parts.slice(0, idx)];
}

function liveSeats(h: HandState): SeatIndex[] {
  const out: SeatIndex[] = [];
  for (let i = 0; i < h.holeCards.length; i++) {
    if (h.holeCards[i] && !h.folded[i]) out.push(i);
  }
  return out;
}

function canAct(h: HandState, seats: (SeatState | null)[], seat: SeatIndex): boolean {
  return (
    h.holeCards[seat] != null &&
    !h.folded[seat] &&
    seats[seat]!.stack > 0 &&
    !h.acted[seat]
  );
}

/** 从 after 座位顺时针找下一个需要行动的人 */
function findActor(h: HandState, seats: (SeatState | null)[], after: SeatIndex): SeatIndex | null {
  const n = seats.length;
  for (let k = 1; k <= n; k++) {
    const s = (after + k) % n;
    if (canAct(h, seats, s)) return s;
  }
  return null;
}

/** 按钮左边开始的顺时针顺序（用于摊牌亮牌与平分奇数筹码） */
function orderFromButton(list: SeatIndex[], button: SeatIndex, n: number): SeatIndex[] {
  return [...list].sort((a, b) => (a - button - 1 + n) % n - ((b - button - 1 + n) % n));
}

export function legalFor(h: HandState, seats: (SeatState | null)[], seat: SeatIndex): LegalActions {
  const sb = h.streetBet[seat] ?? 0;
  const mb = h.maxBet;
  const stack = seats[seat]?.stack ?? 0;
  const matched = sb === mb;
  const callAmount = matched ? 0 : Math.min(mb - sb, stack);
  let betRange: LegalActions["betRange"] = null;
  const maxTo = sb + stack;
  if (maxTo > mb && !h.raiseLocked[seat]) {
    const kind = mb === 0 ? "bet" : "raise";
    const minTo = mb + h.raiseInc;
    betRange = maxTo >= minTo ? { kind, min: minTo, max: maxTo } : { kind, min: maxTo, max: maxTo };
  }
  return { seat, canFold: true, canCheck: matched, callAmount, betRange };
}

function moveChips(d: Draft, seat: SeatIndex, amount: number): void {
  d.seats[seat]!.stack -= amount;
  d.h.streetBet[seat] = (d.h.streetBet[seat] ?? 0) + amount;
  d.h.contrib[seat] = (d.h.contrib[seat] ?? 0) + amount;
}

function postBlind(d: Draft, seat: SeatIndex, kind: "sb" | "bb", amount: number): void {
  const st = d.seats[seat]!;
  const pay = Math.min(amount, st.stack);
  moveChips(d, seat, pay);
  d.h.maxBet = Math.max(d.h.maxBet, d.h.streetBet[seat] ?? 0);
  d.h.events.push({ type: "post-blind", seat, kind, amount: pay });
}

function validateDeck(deck: readonly Card[]): void {
  if (deck.length !== ev.FULL_DECK.length) throw new Error("deck must contain 52 cards");
  const seen = new Set<string>();
  for (const c of deck) {
    if (!ev.isCard(c) || seen.has(c)) throw new Error(`bad deck card: ${c}`);
    seen.add(c);
  }
}

function freshHand(s: TableState, deck: readonly Card[], button: SeatIndex): HandState {
  const n = s.config.maxSeats;
  return {
    id: s.handId + 1,
    finished: false,
    street: "preflop",
    board: [],
    toAct: null,
    events: [],
    button,
    deck,
    deckPos: 0,
    holeCards: Array.from({ length: n }, () => null),
    folded: Array.from({ length: n }, () => false),
    streetBet: Array.from({ length: n }, () => 0),
    contrib: Array.from({ length: n }, () => 0),
    acted: Array.from({ length: n }, () => false),
    raiseLocked: Array.from({ length: n }, () => false),
    maxBet: 0,
    raiseInc: s.config.bigBlind,
    pot: 0,
    pendingUnsit: [],
    startStacks: {},
  };
}

/** 开一手新牌。返回草稿（含更新后的座位筹码）与按钮位。 */
export function beginHand(
  s: TableState,
  rng: Rng,
  deckOpt?: Card[],
): { draft: Draft; button: SeatIndex } {
  const parts = participantsOf(s.seats);
  if (parts.length < 2) throw new Error("need at least 2 players with chips who are not sitting out");
  const deck = deckOpt ?? ev.shuffle(rng, ev.FULL_DECK);
  validateDeck(deck);
  const button = s.button === null ? parts[0]! : nextParticipant(parts, s.button);
  const order = dealOrder(parts, button);
  const draft: Draft = {
    config: s.config,
    seats: cloneSeats(s.seats),
    h: freshHand(s, deck, button),
  };
  const { h } = draft;
  for (const seat of parts) h.startStacks[seat] = draft.seats[seat]!.stack;
  h.events.push({
    type: "hand-start",
    handId: h.id,
    button,
    seats: parts.map((seat) => ({
      seat,
      playerId: draft.seats[seat]!.playerId,
      stack: draft.seats[seat]!.stack,
    })),
  });
  const [sb, bb] =
    parts.length === 2 ? [order[1]!, order[0]!] : [order[0]!, order[1]!];
  postBlind(draft, sb, "sb", s.config.smallBlind);
  postBlind(draft, bb, "bb", s.config.bigBlind);
  const n = parts.length;
  for (let j = 0; j < n; j++) {
    const seat = order[j]!;
    h.holeCards[seat] = [deck[j]!, deck[n + j]!];
    h.deckPos += 2;
  }
  h.toAct = findActor(h, draft.seats, bb);
  if (h.toAct === null) closeStreet(draft);
  return { draft, button };
}

/** 未跟注下注退回：投入额分层后，只有一家的最高层退回给该家 */
function uncalledReturn(d: Draft): void {
  const { h, seats } = d;
  const contribs: { seat: SeatIndex; c: number }[] = [];
  for (let i = 0; i < h.contrib.length; i++) {
    const c = h.contrib[i] ?? 0;
    if (c > 0) contribs.push({ seat: i, c });
  }
  contribs.sort((a, b) => b.c - a.c);
  const top = contribs[0];
  const second = contribs[1]?.c ?? 0;
  if (top && top.c > second) {
    const amount = top.c - second;
    seats[top.seat]!.stack += amount;
    h.streetBet[top.seat] = (h.streetBet[top.seat] ?? 0) - amount;
    h.contrib[top.seat] = (h.contrib[top.seat] ?? 0) - amount;
    h.events.push({ type: "uncalled-return", seat: top.seat, amount });
  }
}

function settleStreet(d: Draft): void {
  const { h } = d;
  h.pot += h.streetBet.reduce((a, b) => a + b, 0);
  h.streetBet.fill(0);
}

function dealStreet(d: Draft): void {
  const { h } = d;
  const next = NEXT_STREET[h.street];
  if (next === null) return;
  const count = next === "flop" ? 3 : 1;
  const cards = h.deck.slice(h.deckPos, h.deckPos + count);
  h.deckPos += count;
  h.board.push(...cards);
  h.events.push({ type: "board", street: next, cards });
  h.street = next;
}

function advanceStreet(d: Draft): void {
  const { h, seats } = d;
  dealStreet(d);
  h.maxBet = 0;
  h.raiseInc = d.config.bigBlind;
  h.acted.fill(false);
  h.raiseLocked.fill(false);
  const next = findActor(h, seats, h.button);
  h.toAct = next;
  if (next === null) closeStreet(d);
}

function distributePots(d: Draft, live: SeatIndex[]): void {
  const { h, seats } = d;
  const evalFn = d.config.evaluate ?? defaultEvaluate;
  const values = new Map<SeatIndex, number>();
  for (const s of live) values.set(s, evalFn([...h.holeCards[s]!, ...h.board]));
  const contribs: { seat: SeatIndex; c: number }[] = [];
  for (let i = 0; i < h.contrib.length; i++) {
    const c = h.contrib[i] ?? 0;
    if (c > 0) contribs.push({ seat: i, c });
  }
  const levels = [...new Set(contribs.map((x) => x.c))].sort((a, b) => a - b);
  const n = seats.length;
  // 最高层可能整层只有弃牌者（死钱，无人可赢）；这部分筹码不能消失，
  // 向下并入最近的有赢家的池，保证筹码守恒。
  const pots = levels.map((top, li) => {
    const prev = li === 0 ? 0 : levels[li - 1]!;
    return {
      amount: (top - prev) * contribs.filter((x) => x.c >= top).length,
      eligible: live.filter((s) => (h.contrib[s] ?? 0) >= top),
    };
  });
  let carry = 0;
  for (let i = pots.length - 1; i >= 0; i--) {
    const p = pots[i]!;
    if (p.eligible.length === 0) {
      carry += p.amount;
      p.amount = 0;
    } else {
      p.amount += carry;
      carry = 0;
    }
  }
  pots.forEach((p, potIndex) => {
    if (p.amount === 0 || p.eligible.length === 0) return;
    const maxV = Math.max(...p.eligible.map((s) => values.get(s)!));
    const winners = orderFromButton(
      p.eligible.filter((s) => values.get(s) === maxV),
      h.button,
      n,
    );
    const base = Math.floor(p.amount / winners.length);
    const rem = p.amount % winners.length;
    winners.forEach((s, j) => {
      const award = base + (j < rem ? 1 : 0);
      seats[s]!.stack += award;
      h.events.push({ type: "award", seat: s, amount: award, potIndex });
    });
  });
}

function finishHand(d: Draft, showdown: boolean): void {
  const { h, seats } = d;
  uncalledReturn(d);
  settleStreet(d);
  const live = liveSeats(h);
  if (showdown) {
    for (const s of orderFromButton(live, h.button, seats.length)) {
      h.events.push({ type: "showdown", seat: s, cards: [...h.holeCards[s]!] as [Card, Card] });
    }
  }
  distributePots(d, live);
  h.events.push({ type: "hand-end", handId: h.id });
  h.finished = true;
  h.toAct = null;
  h.pot = 0;
  for (const s of h.pendingUnsit) {
    const st = seats[s];
    if (st) st.sittingOut = false;
  }
  h.pendingUnsit = [];
}

function closeStreet(d: Draft): void {
  const { h, seats } = d;
  uncalledReturn(d);
  settleStreet(d);
  const live = liveSeats(h);
  if (live.length <= 1) {
    finishHand(d, false);
    return;
  }
  const nonAllin = live.filter((s) => (seats[s]?.stack ?? 0) > 0);
  if (h.street === "river" || nonAllin.length <= 1) {
    while (h.street !== "river") dealStreet(d);
    finishHand(d, true);
  } else {
    advanceStreet(d);
  }
}

export function applyPlayerAction(d: Draft, seat: SeatIndex, a: Action): void {
  const { h, seats } = d;
  if (h.finished || h.toAct !== seat) {
    throw new IllegalActionError("not your action");
  }
  const la = legalFor(h, seats, seat);
  switch (a.type) {
    case "fold":
      break;
    case "check":
      if (!la.canCheck) throw new IllegalActionError("cannot check facing a bet");
      break;
    case "call":
      if (la.callAmount === 0) throw new IllegalActionError("nothing to call");
      break;
    case "bet":
    case "raise": {
      const br = la.betRange;
      if (!br || br.kind !== a.type) throw new IllegalActionError(`cannot ${a.type} here`);
      if (!Number.isInteger(a.to) || a.to < br.min || a.to > br.max) {
        throw new IllegalActionError(`bet amount out of range`);
      }
      break;
    }
    default:
      throw new IllegalActionError("unknown action");
  }

  if (a.type === "fold") {
    h.folded[seat] = true;
  } else if (a.type === "check") {
    h.acted[seat] = true;
  } else if (a.type === "call") {
    const amt = Math.min(h.maxBet - (h.streetBet[seat] ?? 0), seats[seat]!.stack);
    moveChips(d, seat, amt);
    h.acted[seat] = true;
  } else {
    const need = a.to - (h.streetBet[seat] ?? 0);
    moveChips(d, seat, need);
    const prevMax = h.maxBet;
    const inc = a.to - prevMax;
    const complete = inc >= h.raiseInc;
    if (!complete) {
      // 不完整全下：已行动过的人被锁住加注权（只能跟注或弃牌）
      for (const s2 of liveSeats(h)) {
        if (s2 !== seat && (seats[s2]?.stack ?? 0) > 0 && h.acted[s2]) {
          h.raiseLocked[s2] = true;
        }
      }
    } else {
      h.raiseInc = inc;
      h.raiseLocked.fill(false);
    }
    h.maxBet = a.to;
    h.acted.fill(false);
    h.acted[seat] = true;
  }
  h.events.push({
    type: "action",
    seat,
    street: h.street,
    action: a,
    committed: h.streetBet[seat] ?? 0,
    allIn: seats[seat]!.stack === 0,
  });

  if (a.type === "fold" && liveSeats(h).length <= 1) {
    finishHand(d, false);
    return;
  }
  const next = findActor(h, seats, seat);
  if (next !== null) h.toAct = next;
  else closeStreet(d);
}
