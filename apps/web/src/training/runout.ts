import {
  comboKey, comboMapOf, ensureCombo, narrowRange, rangeToCombosString, type Advice,
} from "@pp/advisor";
import type { Observation } from "@pp/engine";
import { FULL_DECK, removeBlocked, type Card, type WeightedCombo } from "@pp/evaluator";

export interface RunoutInput {
  board: Card[];
  hero: [Card, Card];
  position: "oop" | "ip";
  pot: number;
  bigBlind: number;
  effectiveStack: number;
  heroRange: string;
  villainRange: string;
  blocked: Card[];
}

export interface RunoutCell {
  card: Card;
  evBb: number;
  attack: number;
  actions: {
    kind: "check" | "bet" | "allin";
    amountBb: number;
    freq: number;
    evBb: number;
  }[];
  exploitabilityPct: number;
}

function makeInput(
  spot: Omit<RunoutInput, "blocked" | "villainRange">,
  opponents: WeightedCombo[],
): RunoutInput | null {
  const { board, hero, pot, effectiveStack } = spot;
  const known = [...board, ...hero];
  if (board.length < 3 || board.length > 4 || new Set(known).size !== known.length ||
      !Number.isSafeInteger(pot) || pot <= 0 || effectiveStack <= 0) return null;

  const live = removeBlocked(opponents, known).filter(({ weight }) => Number(weight.toFixed(6)) > 0);
  if (!live.length) return null;
  const forced = live[0]!.cards.filter((card) => live.every(({ cards }) => cards.includes(card)));
  return { ...spot, villainRange: rangeToCombosString(live), blocked: [...known, ...forced] };
}

export function drillRunout(obs: Observation, advice: Advice): RunoutInput | null {
  const { holeCards, legal, seat, button } = obs;
  const live = obs.seats.filter((s) => s.inHand && !s.folded);
  const hero = live.find((s) => s.seat === seat);
  const opponent = live.find((s) => s.seat !== seat);
  if (!holeCards || !legal || live.length !== 2 || !hero || !opponent) return null;

  const call = legal.callAmount;
  let range = comboMapOf(removeBlocked(advice.ranges[seat] ?? [], obs.board));
  const strategy = advice.rangeStrategy;
  const action = strategy?.actions.findIndex((a) => a.kind === (call ? "call" : "check")) ?? -1;
  if (strategy && action >= 0) {
    const frequencies = new Map(strategy.hands.map(({ combo, freqs }) => [
      comboKey(combo.slice(0, 2) as Card, combo.slice(2) as Card), freqs[action],
    ]));
    const narrowed = new Map(range);
    narrowRange(narrowed, (key) => frequencies.get(key));
    if (narrowed.size) range = narrowed;
  }
  ensureCombo(range, holeCards, 0.02);
  const modulus = Math.max(seat, opponent.seat, button) + 1;
  const order = (index: number) => index > button ? index : index + modulus;
  return makeInput({
    hero: holeCards,
    board: obs.board,
    pot: obs.pot + call,
    bigBlind: obs.bigBlind,
    effectiveStack: Math.min(hero.stack - call, opponent.stack),
    position: order(seat) < order(opponent.seat) ? "oop" : "ip",
    heroRange: rangeToCombosString([...range.values()]),
  }, advice.ranges[opponent.seat] ?? []);
}

export function calculatorRunout(
  hero: [Card, Card],
  board: Card[],
  villain: [Card, Card] | null,
  range: WeightedCombo[] | null,
  potBb: number,
): RunoutInput | null {
  const bigBlind = 100;
  return makeInput({
    board, hero, position: "oop", bigBlind,
    pot: Math.round(potBb * bigBlind),
    effectiveStack: 100 * bigBlind,
    heroRange: rangeToCombosString([{ cards: hero, weight: 1 }]),
  }, villain ? [{ cards: villain, weight: 1 }] : range ?? []);
}

export function runoutCards(input: RunoutInput): Card[] {
  return FULL_DECK.filter((card) => !input.blocked.includes(card));
}

const cache = new Map<string, Map<Card, RunoutCell>>();
const MAX_MATRICES = 8;

export function startRunouts(
  input: RunoutInput,
  onCell: (cell: RunoutCell) => void,
  onError: (card: Card) => void,
) {
  const key = JSON.stringify(input);
  const cells = cache.get(key) ?? new Map<Card, RunoutCell>();
  cache.delete(key);
  cache.set(key, cells);
  if (cache.size > MAX_MATRICES) cache.delete(cache.keys().next().value!);

  const pending = runoutCards(input).filter((card) => !cells.has(card));
  const cached = [...cells.values()];
  let worker: Worker | undefined;
  let disposed = false;

  function dispose() {
    disposed = true;
    worker?.terminate();
    worker = undefined;
  }

  function next(): void {
    if (disposed) return;
    const card = pending.shift();
    if (!card) return dispose();
    const hit = cells.get(card);
    if (hit) {
      onCell(hit);
      return next();
    }

    try {
      worker ??= new Worker(new URL("./runoutWorker.ts", import.meta.url), { type: "module" });
    } catch {
      onError(card);
      for (const failed of pending) {
        if (disposed) return;
        onError(failed);
      }
      return dispose();
    }
    const active = worker;
    active.onmessage = ({ data }: MessageEvent<RunoutCell | null>) => {
      if (disposed || worker !== active) return;
      if (data?.card === card) {
        cells.set(card, data);
        onCell(data);
      } else {
        onError(card);
      }
      next();
    };
    const fail = () => {
      if (disposed || worker !== active) return;
      active.terminate();
      worker = undefined;
      onError(card);
      next();
    };
    active.onerror = active.onmessageerror = fail;
    try {
      active.postMessage({ input, card });
    } catch {
      fail();
    }
  }

  queueMicrotask(() => {
    for (const cell of cached) {
      if (disposed) return;
      onCell(cell);
    }
    next();
  });
  return {
    prioritize(card: Card) {
      const index = pending.indexOf(card);
      if (index > 0) {
        pending.splice(index, 1);
        pending.unshift(card);
      }
    },
    dispose,
  };
}
