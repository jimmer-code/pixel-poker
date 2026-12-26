// 把连接层的 OnlineView 映射成单机牌桌的 GameView，从而原样复用 Pixi 牌桌和操作栏。
// 只使用房间快照（公开信息）和自己的 Observation；别人的底牌只能来自公开的 showdown 事件。
import { describeHand, type Card } from "@pp/evaluator";
import type { Observation, PublicEvent, RoomSnapshot, SeatInfo } from "@pp/protocol";
import type { HandResult, GameView, SeatView, ShowdownView } from "../../game/controller";
import type { OnlineView } from "../net/types";
import { tr } from "../../i18n";

export interface OnlineGameView extends GameView {
  tableLabel?: string;
}

export interface AdapterOptions {
  now: number;
  /** 本地观察到每个座位掉线的起始时间（毫秒时间戳） */
  disconnectSince: ReadonlyMap<number, number>;
}

interface SeatRow {
  seat: number;
  playerId: string;
  name: string;
  stack: number;
  committedThisStreet: number;
  folded: boolean;
  allIn: boolean;
  inHand: boolean;
  connected: boolean;
  sittingOut: boolean;
  kind: "human" | "bot";
}

const EMPTY_VIEW: OnlineGameView = {
  phase: "idle",
  handId: 0,
  handsPlayed: 0,
  autoplayTarget: null,
  errors: [],
  heroSeat: 0,
  seats: [],
  board: [],
  pot: 0,
  street: "preflop",
  toAct: null,
  waitingForHero: false,
  legal: null,
  button: null,
  smallBlind: 1,
  bigBlind: 2,
  result: null,
  heroStack: 0,
  needsRebuy: false,
  done: false,
};

function rowsFromSnapshot(room: RoomSnapshot | null): SeatRow[] {
  if (!room) return [];
  const rows: SeatRow[] = [];
  room.seats.forEach((info: SeatInfo | null, seat) => {
    if (!info) return;
    rows.push({
      seat,
      playerId: info.playerId,
      name: info.name,
      stack: info.stack,
      committedThisStreet: info.committedThisStreet,
      folded: info.folded,
      allIn: info.allIn,
      inHand: info.inHand,
      connected: info.connected,
      sittingOut: info.sittingOut,
      kind: info.kind,
    });
  });
  return rows;
}

function rowsFromObservation(obs: Observation, room: RoomSnapshot | null): SeatRow[] {
  return obs.seats.map((s) => {
    const pub = room?.seats[s.seat] ?? null;
    return {
      seat: s.seat,
      playerId: s.playerId,
      name: s.name,
      stack: s.stack,
      committedThisStreet: s.committedThisStreet,
      folded: s.folded,
      allIn: s.allIn,
      inHand: s.inHand,
      connected: pub?.connected ?? true,
      sittingOut: pub?.sittingOut ?? false,
      kind: pub?.kind ?? "human",
    };
  });
}

function awardTotals(events: readonly PublicEvent[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const event of events) {
    if (event.type !== "award") continue;
    out.set(event.seat, (out.get(event.seat) ?? 0) + event.amount);
  }
  return out;
}

function buildResult(
  events: readonly PublicEvent[],
  board: readonly Card[],
  nameOf: (seat: number) => string,
): HandResult | null {
  if (!events.some((e) => e.type === "hand-end")) return null;
  const awards = awardTotals(events);
  const winners = [...awards.entries()]
    .map(([seat, amount]) => ({ seat, name: nameOf(seat), amount }))
    .sort((a, b) => b.amount - a.amount);
  const showdowns: ShowdownView[] = [];
  for (const event of events) {
    if (event.type !== "showdown") continue;
    showdowns.push({
      seat: event.seat,
      name: nameOf(event.seat),
      cards: event.cards,
      label: board.length >= 5 ? describeHand([...event.cards, ...board]).label : "",
    });
  }
  const pot = [...awards.values()].reduce((a, b) => a + b, 0);
  return {
    handId: 0,
    pot,
    winners,
    showdowns,
    byFold: showdowns.length === 0,
  };
}

/**
 * OnlineView → GameView。
 * - 行动倒计时来自服务器 turn 消息（deadlineMs 从收到时起算）；
 * - 掉线真人显示「重连中 xx 秒」，倒计时用房间快照里的 reconnectGraceMs；
 * - 没有任何 Observation 时（观众/刚坐下）用房间快照画出座位和筹码。
 */
export function buildOnlineGameView(
  view: OnlineView,
  opts: AdapterOptions,
): OnlineGameView {
  const room = view.room;
  if (!room) return EMPTY_VIEW;
  const obs = view.obs;
  const liveHand = room.hand;
  // obs 可能比房间快照慢半拍：只有 handId 对得上（或刚结束的那一手）才用它。
  const obsMatches =
    obs !== null &&
    obs.seat === view.seat &&
    (liveHand ? obs.handId === liveHand.handId : obs.handId > 0);
  const useObs = obsMatches && obs !== null;
  const activeObs = useObs ? obs : null;
  const events = activeObs?.events ?? [];
  const rows = activeObs
    ? rowsFromObservation(activeObs, room)
    : rowsFromSnapshot(room);
  const heroSeat = view.seat ?? 0;
  const awards = awardTotals(events);
  const revealed = new Map<number, [Card, Card]>();
  for (const event of events) {
    if (event.type === "showdown") revealed.set(event.seat, event.cards);
  }
  const blinds = new Map<number, "sb" | "bb">();
  for (const event of events) {
    if (event.type === "post-blind") blinds.set(event.seat, event.kind);
  }
  const board = activeObs?.board ?? [];
  const toAct = liveHand ? (liveHand.toAct ?? activeObs?.toAct ?? null) : null;
  const online = view.status === "online";
  const turn = view.turn;
  const grace = room.reconnectGraceMs;

  const nameOf = (seat: number): string =>
    rows.find((r) => r.seat === seat)?.name ?? tr(`Seat ${seat}`, `座位 ${seat}`);

  const seats: SeatView[] = rows.map((row) => {
    const isHero = row.seat === heroSeat;
    const hole = isHero ? (activeObs?.holeCards ?? null) : (revealed.get(row.seat) ?? null);
    const actorDeadline =
      turn && turn.seat === row.seat && turn.deadlineMs !== null
        ? turn.receivedAt + turn.deadlineMs
        : null;
    let note: string | null = null;
    if (row.kind === "human" && !row.connected && !row.sittingOut) {
      const since = opts.disconnectSince.get(row.seat);
      if (since !== undefined) {
        const left = Math.max(0, Math.ceil((since + grace - opts.now) / 1000));
        note = tr(`Reconnecting ${left}s`, `重连中 ${left}s`);
      } else {
        note = tr("Reconnecting", "重连中");
      }
    } else if (online && actorDeadline !== null && toAct === row.seat) {
      note = `${Math.max(0, Math.ceil((actorDeadline - opts.now) / 1000))}s`;
    }
    return {
      seat: row.seat,
      name: row.name,
      playerId: row.playerId,
      stack: row.stack,
      committedThisStreet: row.committedThisStreet,
      folded: row.folded,
      allIn: row.allIn,
      inHand: row.inHand,
      isHero,
      isButton: activeObs ? activeObs.button === row.seat : false,
      thinking: row.kind === "bot" && toAct === row.seat && note === null,
      holeCards: hole,
      hasHoleCards: isHero ? activeObs?.holeCards != null : row.inHand,
      winnerAmount: awards.get(row.seat) ?? 0,
      blind: blinds.get(row.seat) ?? null,
      note,
    } as SeatView;
  });

  const hero = seats.find((s) => s.seat === heroSeat);
  const waitingForHero =
    online &&
    liveHand !== null &&
    activeObs !== null &&
    activeObs.toAct === heroSeat &&
    activeObs.legal !== null;
  const handId = activeObs?.handId ?? liveHand?.handId ?? 0;
  const result = buildResult(events, board, nameOf);
  const needsRebuy =
    room.config.allowRebuy &&
    view.status === "online" &&
    hero !== undefined &&
    hero.stack === 0 &&
    room.status !== "lobby" &&
    liveHand === null;

  return {
    phase: waitingForHero ? "hero" : liveHand ? "running" : "idle",
    handId,
    handsPlayed: handId,
    autoplayTarget: null,
    errors: [],
    heroSeat,
    seats,
    board,
    pot: liveHand ? (activeObs?.pot ?? liveHand.pot) : 0,
    street: activeObs?.street ?? liveHand?.street ?? "preflop",
    toAct,
    waitingForHero,
    legal: waitingForHero ? activeObs.legal : null,
    button: activeObs?.button ?? null,
    smallBlind: room.config.smallBlind,
    bigBlind: room.config.bigBlind,
    result,
    heroStack: hero?.stack ?? 0,
    needsRebuy,
    done: false,
    events,
    tableLabel: tr("Online table", "联机桌"),
  };
}

/** 座位掉线起始时间：只记录「曾经在线 → 掉线」的真人座位。 */
export function updateDisconnectSince(
  prev: ReadonlyMap<number, number>,
  room: RoomSnapshot | null,
  now: number,
): Map<number, number> {
  const next = new Map<number, number>();
  room?.seats.forEach((info, seat) => {
    if (!info) return;
    if (info.kind === "human" && !info.connected) {
      next.set(seat, prev.get(seat) ?? now);
    }
  });
  return next;
}
