// 测试辅助：朴素牌力评估器（只给测试用，不进 src）、构造牌堆、自动打牌驱动。
import { FULL_DECK, RANKS, type Card, type Rng } from "@pp/evaluator";
import {
  applyAction,
  legalActions,
  sitDown,
  type Action,
  type LegalActions,
  type SeatIndex,
  type TableConfig,
  type TableState,
} from "../src/index";

function rankOf(c: Card): number {
  return RANKS.indexOf(c[0] as (typeof RANKS)[number]);
}

const CAT = { high: 0, pair: 1, two: 2, trips: 3, straight: 4, flush: 5, full: 6, quads: 7, sflush: 8 } as const;

/** 恰好 5 张的牌力值（数值越大越强） */
function eval5(cards: Card[]): number {
  const rs = cards.map(rankOf).sort((a, b) => b - a);
  const flush = cards.every((c) => c[1] === cards[0]![1]);
  const cnt = new Map<number, number>();
  for (const r of rs) cnt.set(r, (cnt.get(r) ?? 0) + 1);
  const groups = [...cnt.entries()]
    .map(([r, c]) => ({ r, c }))
    .sort((a, b) => b.c - a.c || b.r - a.r);
  const uniq = [...new Set(rs)].sort((a, b) => b - a);
  let straightHigh = -1;
  if (uniq.length === 5) {
    if (uniq[0]! - uniq[4]! === 4) straightHigh = uniq[0]!;
    else if (uniq[0] === 12 && uniq[1] === 3 && uniq[2] === 2 && uniq[3] === 1 && uniq[4] === 0) {
      straightHigh = 3; // A-5-4-3-2 轮子
    }
  }
  const isStraight = straightHigh >= 0;
  const g = groups;
  let cat: number;
  let tb: number[];
  if (isStraight && flush) {
    cat = CAT.sflush;
    tb = [straightHigh, 0, 0, 0, 0];
  } else if (g[0]!.c === 4) {
    cat = CAT.quads;
    tb = [g[0]!.r, g[1]!.r, 0, 0, 0];
  } else if (g[0]!.c === 3 && g[1]!.c === 2) {
    cat = CAT.full;
    tb = [g[0]!.r, g[1]!.r, 0, 0, 0];
  } else if (flush) {
    cat = CAT.flush;
    tb = [...rs];
  } else if (isStraight) {
    cat = CAT.straight;
    tb = [straightHigh, 0, 0, 0, 0];
  } else if (g[0]!.c === 3) {
    cat = CAT.trips;
    tb = [g[0]!.r, g[1]!.r, g[2]!.r, 0, 0];
  } else if (g[0]!.c === 2 && g[1]!.c === 2) {
    cat = CAT.two;
    tb = [g[0]!.r, g[1]!.r, g[2]!.r, 0, 0];
  } else if (g[0]!.c === 2) {
    cat = CAT.pair;
    tb = [g[0]!.r, g[1]!.r, g[2]!.r, g[3]!.r, 0];
  } else {
    cat = CAT.high;
    tb = [...rs];
  }
  while (tb.length < 5) tb.push(0);
  let v = cat;
  for (let i = 0; i < 5; i++) v = v * 13 + tb[i]!;
  return v;
}

/** 朴素 7 张（或 5~7 张）评估：枚举所有 5 张组合取最大值 */
export function testEvaluate(cards: readonly Card[]): number {
  const arr = [...cards];
  if (arr.length === 5) return eval5(arr);
  const n = arr.length;
  let best = -1;
  for (let a = 0; a < n - 4; a++)
    for (let b = a + 1; b < n - 3; b++)
      for (let c = b + 1; c < n - 2; c++)
        for (let d = c + 1; d < n - 1; d++)
          for (let e = d + 1; e < n; e++) {
            const v = eval5([arr[a]!, arr[b]!, arr[c]!, arr[d]!, arr[e]!]);
            if (v > best) best = v;
          }
  return best;
}

/** 前缀 + 其余牌补齐成 52 张的牌堆 */
export function deckWithPrefix(prefix: Card[]): Card[] {
  const seen = new Set<Card>(prefix);
  if (seen.size !== prefix.length) throw new Error("prefix has duplicate cards");
  const rest = FULL_DECK.filter((c) => !seen.has(c));
  return [...prefix, ...rest];
}

/** 发牌顺序：与引擎一致，从按钮左边第一个参与者起顺时针 */
export function dealOrderFor(seats: SeatIndex[], button: SeatIndex): SeatIndex[] {
  const parts = [...seats].sort((a, b) => a - b);
  const idx = parts.findIndex((p) => p > button);
  const start = idx < 0 ? 0 : idx;
  return [...parts.slice(start), ...parts.slice(0, start)];
}

/**
 * 构造指定底牌和公共牌的牌堆。
 * dealOrder：发牌顺序座位列表；holes：每座位 [第一张, 第二张]；board：公共牌（按发出顺序）。
 */
export function holeDeck(opts: {
  dealOrder: SeatIndex[];
  holes: Record<number, [Card, Card]>;
  board?: Card[];
}): Card[] {
  const seq: Card[] = [];
  for (const round of [0, 1] as const) {
    for (const seat of opts.dealOrder) seq.push(opts.holes[seat]![round]);
  }
  seq.push(...(opts.board ?? []));
  return deckWithPrefix(seq);
}

export function makeConfig(over?: Partial<TableConfig>): TableConfig {
  return { maxSeats: 6, smallBlind: 5, bigBlind: 10, evaluate: testEvaluate, ...over };
}

export function sit(s: TableState, seat: SeatIndex, stack = 1000, name = `p${seat}`): TableState {
  return sitDown(s, seat, { playerId: `pid${seat}`, name, stack });
}

/** 随机挑一个合法动作 */
export function randomAction(la: LegalActions, rng: Rng): Action {
  const opts: Action[] = [{ type: "fold" }];
  if (la.canCheck) opts.push({ type: "check" });
  if (la.callAmount > 0) opts.push({ type: "call" });
  if (la.betRange) {
    const { min, max } = la.betRange;
    const to = min + Math.floor(rng.next() * (max - min + 1));
    opts.push({ type: la.betRange.kind, to });
  }
  return opts[Math.floor(rng.next() * opts.length)]!;
}

/** 用给定策略把当前手打完，返回结束后的状态 */
export function autoPlay(
  s: TableState,
  rng: Rng,
  choose: (la: LegalActions, rng: Rng) => Action = randomAction,
): TableState {
  let guard = 0;
  while (s.hand && !s.hand.finished && guard++ < 2000) {
    const la = legalActions(s);
    if (!la) break;
    s = applyAction(s, la.seat, choose(la, rng));
  }
  return s;
}
