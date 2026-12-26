// 牌桌帧：从引擎的公开事件重建「某一步时牌桌上摆着什么」（PLAN 10.1 牌桌优先）。
// 纯函数，不依赖 React。实战、快练、复盘、错题本和首页缩略图都用它生成同一种 TableFrame，
// 再交给 <PokerTable> 画出来。只用公开信息：对手底牌只有摊牌事件亮出后才出现。
import type { Card } from "@pp/evaluator";
import type { Observation, PublicEvent, SeatIndex, Street } from "@pp/engine";
import type { GameView } from "../game/controller";
import type { SeatStyle } from "./seatStyle";
import { tr } from "../i18n";

/** 座位本街最后一个动作（牌桌上的小标签 + 颜色）。 */
export type SeatAct = "fold" | "check" | "call" | "bet" | "raise" | "allin";

export interface SeatFrame {
  seat: SeatIndex;
  name: string;
  /** 显式风格（自由桌座位）；联机座位和旧复盘记录没有，界面按名字兜底。 */
  style?: SeatStyle;
  /** 本手翻前就弃牌、之后再没有动作：快练 / 复盘 / 错题本里收成空位小点。 */
  foldedPreflop?: boolean;
  /** 桌上剩余筹码（不含面前的下注）。 */
  stack: number;
  /** 本街已推到面前、还没收进底池的筹码。 */
  bet: number;
  folded: boolean;
  allIn: boolean;
  /** 本手有没有发到牌（坐着但没参与本手 = false）。 */
  inHand: boolean;
  isHero: boolean;
  /** 能看到的牌面：hero 自己，或摊牌亮出的对手。 */
  cards: readonly [Card, Card] | null;
  lastAct: SeatAct | null;
  /** 这一手赢到的筹码（结算后）。 */
  won: number;
  thinking: boolean;
}

export interface TableFrame {
  seats: SeatFrame[];
  button: SeatIndex | null;
  heroSeat: SeatIndex;
  /** 本手发牌时冻结的座位位置名（BTN/SB/BB…）；hand-start 之前为空对象。 */
  positionBySeat: Readonly<Record<SeatIndex, string>>;
  board: Card[];
  /** 已收进中间的底池（不含各家本街面前的下注）。 */
  pot: number;
  bigBlind: number;
  street: Street;
  toAct: SeatIndex | null;
  /** 结算完成（亮牌 + 分池）。 */
  finished: boolean;
}

export interface SeatMeta {
  seat: SeatIndex;
  name: string;
  /** 可选的显式风格（选对手预览用；实战由 controller 的 seat view 带）。 */
  style?: SeatStyle;
}

export interface EventsInput {
  events: readonly PublicEvent[];
  heroSeat: SeatIndex;
  heroCards: readonly [Card, Card] | null;
  seats: readonly SeatMeta[];
  bigBlind: number;
  /** 没有 hand-start 事件时的起始筹码与按钮（老数据兜底）。 */
  startingStacks?: Readonly<Record<SeatIndex, number>>;
  button?: SeatIndex | null;
}

/** 6 人桌位置名：从按钮位起顺时针（按座位号递增）分配。 */
const POSITION_ORDER: Record<number, readonly string[]> = {
  2: ["BTN", "BB"],
  3: ["BTN", "SB", "BB"],
  4: ["BTN", "SB", "BB", "CO"],
  5: ["BTN", "SB", "BB", "HJ", "CO"],
  6: ["BTN", "SB", "BB", "UTG", "HJ", "CO"],
  7: ["BTN", "SB", "BB", "UTG", "LJ", "HJ", "CO"],
  8: ["BTN", "SB", "BB", "UTG", "UTG+1", "LJ", "HJ", "CO"],
  9: ["BTN", "SB", "BB", "UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO"],
};

/** 位置名（印在台呢上）。座位按号排序后从按钮开始轮。 */
export function positionNames(seats: readonly SeatIndex[], button: SeatIndex | null): Map<SeatIndex, string> {
  const out = new Map<SeatIndex, string>();
  const sorted = [...seats].sort((a, b) => a - b);
  const names = POSITION_ORDER[sorted.length];
  if (!names || button === null) return out;
  let start = sorted.indexOf(button);
  if (start < 0) start = sorted.findIndex((s) => s > button);
  if (start < 0) start = 0;
  sorted.forEach((_, i) => {
    const seat = sorted[(start + i) % sorted.length]!;
    out.set(seat, names[i]!);
  });
  return out;
}

/** 位置名记录（可序列化，存进 TableFrame）。 */
export function positionRecord(seats: readonly SeatIndex[], button: SeatIndex | null): Record<SeatIndex, string> {
  return Object.fromEntries(positionNames(seats, button));
}

/** 优先从最近的 hand-start 冻结位置；没有 hand-start 时按在局或已弃牌的发牌座位兜底。 */
function positionsFromEvents(
  events: readonly PublicEvent[],
  fallbackSeats: readonly { seat: SeatIndex; inHand: boolean; folded: boolean }[],
  fallbackButton: SeatIndex | null,
): Record<SeatIndex, string> {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!;
    if (event.type === "hand-start") {
      return positionRecord(event.seats.map((s) => s.seat), event.button);
    }
  }
  return positionRecord(
    fallbackSeats.filter((s) => s.inHand || s.folded).map((s) => s.seat),
    fallbackButton,
  );
}

function actOf(event: Extract<PublicEvent, { type: "action" }>): SeatAct {
  if (event.allIn && event.action.type !== "fold" && event.action.type !== "check") return "allin";
  return event.action.type;
}

/**
 * 逐事件重建：返回 events.length + 1 帧，frames[i] = 应用前 i 个事件后的牌桌。
 * frames[0] 是空桌（hand-start 之前）；最后一帧是当前状态。
 */
export function framesFromEvents(input: EventsInput): TableFrame[] {
  const { events, heroSeat, heroCards, bigBlind } = input;
  const metas = new Map(input.seats.map((s) => [s.seat, s] as const));
  let seats: SeatFrame[] = input.seats.map((s) => ({
    seat: s.seat,
    name: s.name,
    style: s.style,
    stack: input.startingStacks?.[s.seat] ?? 0,
    bet: 0,
    folded: false,
    foldedPreflop: false,
    allIn: false,
    inHand: false,
    isHero: s.seat === heroSeat,
    cards: null,
    lastAct: null,
    won: 0,
    thinking: false,
  }));
  let frame: TableFrame = {
    seats,
    button: input.button ?? null,
    heroSeat,
    positionBySeat: {},
    board: [],
    pot: 0,
    bigBlind,
    street: "preflop",
    toAct: null,
    finished: false,
  };
  const frames: TableFrame[] = [clone(frame)];
  const seatOf = (seat: SeatIndex): SeatFrame => {
    let found = frame.seats.find((s) => s.seat === seat);
    if (!found) {
      const meta = metas.get(seat);
      found = { seat, name: meta?.name ?? tr(`Seat ${seat + 1}`, `座位 ${seat + 1}`), style: meta?.style, stack: 0, bet: 0, folded: false, foldedPreflop: false, allIn: false, inHand: false, isHero: seat === heroSeat, cards: null, lastAct: null, won: 0, thinking: false };
      frame.seats.push(found);
      frame.seats.sort((a, b) => a.seat - b.seat);
    }
    return found;
  };
  const collect = (): void => {
    for (const s of frame.seats) {
      frame.pot += s.bet;
      s.bet = 0;
      if (s.lastAct !== "fold" && s.lastAct !== "allin") s.lastAct = null;
    }
  };

  for (const event of events) {
    frame = clone(frame);
    seats = frame.seats;
    switch (event.type) {
      case "hand-start": {
        frame.button = event.button;
        frame.positionBySeat = positionRecord(event.seats.map((s) => s.seat), event.button);
        frame.board = [];
        frame.pot = 0;
        frame.finished = false;
        frame.street = "preflop";
        for (const s of event.seats) {
          const seat = seatOf(s.seat);
          seat.stack = s.stack;
          seat.inHand = true;
          seat.folded = false;
          seat.foldedPreflop = false;
          seat.allIn = false;
          seat.bet = 0;
          seat.lastAct = null;
          seat.won = 0;
          seat.cards = s.seat === heroSeat ? heroCards : null;
        }
        break;
      }
      case "post-blind": {
        const seat = seatOf(event.seat);
        seat.stack -= event.amount;
        seat.bet += event.amount;
        break;
      }
      case "action": {
        const seat = seatOf(event.seat);
        if (event.action.type === "fold") {
          seat.folded = true;
          // 翻前就弃牌、之后没有动作的座位：快练/复盘里收成空位
          seat.foldedPreflop = event.street === "preflop";
        } else {
          const add = event.committed - seat.bet;
          seat.stack -= add;
          seat.bet = event.committed;
          if (event.allIn) seat.allIn = true;
          seat.foldedPreflop = false;
        }
        seat.lastAct = actOf(event);
        break;
      }
      case "board": {
        collect();
        frame.board = [...frame.board, ...event.cards];
        frame.street = event.street;
        break;
      }
      case "uncalled-return": {
        const seat = seatOf(event.seat);
        seat.bet -= event.amount;
        seat.stack += event.amount;
        break;
      }
      case "showdown": {
        collect();
        seatOf(event.seat).cards = event.cards;
        break;
      }
      case "award": {
        collect();
        const seat = seatOf(event.seat);
        seat.won += event.amount;
        seat.stack += event.amount;
        frame.pot = Math.max(0, frame.pot - event.amount);
        break;
      }
      case "hand-end": {
        frame.finished = true;
        break;
      }
    }
    frames.push(frame);
  }
  return frames;
}

function clone(frame: TableFrame): TableFrame {
  return {
    ...frame,
    positionBySeat: { ...frame.positionBySeat },
    board: [...frame.board],
    seats: frame.seats.map((s) => ({ ...s })),
  };
}

/** 行动前一刻（hero 视角）的观测 → 逐步回放的帧；最后一帧和观测完全一致并标出该谁行动。 */
export function framesFromObservation(obs: Observation): TableFrame[] {
  const startStacks: Record<SeatIndex, number> = {};
  for (const s of obs.seats) startStacks[s.seat] = s.stack + s.committedThisStreet;
  const frames = framesFromEvents({
    events: obs.events,
    heroSeat: obs.seat,
    heroCards: obs.holeCards,
    seats: obs.seats.map((s) => ({ seat: s.seat, name: s.name })),
    bigBlind: obs.bigBlind,
    startingStacks: startStacks,
    button: obs.button,
  });
  frames[frames.length - 1] = frameFromObservation(obs);
  return frames;
}

/** 观测 → 当前牌桌（不需要回放时用，结果以观测里的筹码为准）。 */
export function frameFromObservation(obs: Observation): TableFrame {
  const last = lastActs(obs.events);
  const foldedPreflop = foldedPreflopSeats(obs.events);
  const bets = obs.seats.reduce((sum, s) => sum + s.committedThisStreet, 0);
  return {
    seats: obs.seats.map((s) => ({
      seat: s.seat,
      name: s.name,
      stack: s.stack,
      bet: s.committedThisStreet,
      folded: s.folded,
      foldedPreflop: foldedPreflop.has(s.seat),
      allIn: s.allIn,
      inHand: s.inHand,
      isHero: s.seat === obs.seat,
      cards: s.seat === obs.seat ? obs.holeCards : shownCards(obs.events, s.seat),
      lastAct: last.get(s.seat) ?? null,
      won: 0,
      thinking: false,
    })),
    button: obs.button,
    heroSeat: obs.seat,
    positionBySeat: positionsFromEvents(obs.events, obs.seats, obs.button),
    board: [...obs.board],
    pot: Math.max(0, obs.pot - bets),
    bigBlind: obs.bigBlind,
    street: obs.street,
    toAct: obs.toAct,
    finished: false,
  };
}

/** 实战控制器的视图 → 当前牌桌。 */
export function frameFromGameView(view: GameView): TableFrame {
  const last = lastActs(view.events ?? []);
  const foldedPreflop = foldedPreflopSeats(view.events ?? []);
  const bets = view.seats.reduce((sum, s) => sum + s.committedThisStreet, 0);
  const finished = view.phase === "hand-end" && view.result !== null;
  return {
    seats: view.seats.map((s) => ({
      seat: s.seat,
      name: s.name,
      style: s.style,
      stack: s.stack,
      bet: s.committedThisStreet,
      folded: s.folded,
      foldedPreflop: foldedPreflop.has(s.seat),
      allIn: s.allIn,
      inHand: s.inHand && s.hasHoleCards,
      isHero: s.isHero,
      cards: s.holeCards,
      lastAct: last.get(s.seat) ?? null,
      won: finished ? s.winnerAmount : 0,
      thinking: s.thinking,
    })),
    button: view.button,
    heroSeat: view.heroSeat,
    positionBySeat: positionsFromEvents(view.events ?? [], view.seats, view.button),
    board: [...view.board],
    pot: Math.max(0, view.pot - bets),
    bigBlind: view.bigBlind,
    street: view.street,
    toAct: view.toAct,
    finished,
  };
}

/** 每个座位在「当前这条街」最后的动作；弃牌和全下一直保留。 */
export function lastActs(events: readonly PublicEvent[]): Map<SeatIndex, SeatAct> {
  const out = new Map<SeatIndex, SeatAct>();
  for (const event of events) {
    if (event.type === "board") {
      for (const [seat, act] of out) if (act !== "fold" && act !== "allin") out.delete(seat);
    } else if (event.type === "action") {
      out.set(event.seat, actOf(event));
    }
  }
  return out;
}

/** 本手翻前就弃牌、之后没有动作的座位（快练/复盘/错题本里收成空位小点）。 */
export function foldedPreflopSeats(events: readonly PublicEvent[]): Set<SeatIndex> {
  const out = new Set<SeatIndex>();
  for (const event of events) {
    if (event.type !== "action") continue;
    if (event.action.type === "fold") {
      if (event.street === "preflop") out.add(event.seat);
    } else {
      out.delete(event.seat);
    }
  }
  return out;
}

function shownCards(events: readonly PublicEvent[], seat: SeatIndex): [Card, Card] | null {
  for (const event of events) if (event.type === "showdown" && event.seat === seat) return event.cards;
  return null;
}

/** 回放节奏：发公共牌的那一步停得久一点。 */
export function stepDelayMs(events: readonly PublicEvent[], index: number): number {
  const event = events[index];
  if (!event) return 0;
  if (event.type === "board") return 520;
  if (event.type === "hand-start" || event.type === "post-blind") return 90;
  return 240;
}
