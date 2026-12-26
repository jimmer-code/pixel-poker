// 复盘时间轴：把一手记录拆成可以逐步看的「步」。每步对应牌桌的一帧；
// hero 的决策步停在行动之前（按钮上画 GTO 频率、标出你点了哪个），其余步停在事件之后。
import type { PublicEvent, SeatIndex, Street } from "@pp/engine";
import { describeHand } from "@pp/evaluator";
import { framesFromEvents, positionRecord, type TableFrame } from "../table/frame";
import type { HandRecord } from "./record";
import { tr } from "../i18n";

export interface ReplayStep {
  /** 对应的事件下标；最后的「结果」步为 -1。 */
  event: number;
  kind: "action" | "board" | "end";
  street: Street;
  seat: SeatIndex | null;
  /** hero 决策步：record.decisions 的下标。 */
  decision: number | null;
  frame: TableFrame;
}

export interface HandSteps {
  frames: TableFrame[];
  steps: ReplayStep[];
  /** 摊牌时每个亮牌座位的牌型。 */
  handLabels: Map<SeatIndex, string>;
}

/** hero 的第 k 个决策 → 事件下标（优先按 obs 里的事件数对齐，对不上就按顺序）。 */
export function decisionEvents(record: HandRecord): number[] {
  const events = record.history.events;
  const heroActs: number[] = [];
  events.forEach((e, i) => {
    if (e.type === "action" && e.seat === record.heroSeat) heroActs.push(i);
  });
  return record.decisions.map((d, k) => {
    const at = d.obs.events.length;
    const e = events[at];
    if (e && e.type === "action" && e.seat === record.heroSeat) return at;
    return heroActs[k] ?? -1;
  });
}

export function handSteps(record: HandRecord): HandSteps {
  const h = record.history;
  const names = record.decisions[0]?.obs.seats.map((s) => ({ seat: s.seat, name: s.name }));
  const start = h.events.find((e): e is Extract<PublicEvent, { type: "hand-start" }> => e.type === "hand-start");
  const seats = names ?? start?.seats.map((s) => ({ seat: s.seat, name: s.playerId })) ?? Object.keys(h.startingStacks).map((k) => ({ seat: Number(k), name: tr(`Seat ${Number(k) + 1}`, `座位 ${Number(k) + 1}`) }));
  const rawFrames = framesFromEvents({
    events: h.events,
    heroSeat: record.heroSeat,
    heroCards: h.holeCards[record.heroSeat] ?? null,
    seats,
    bigBlind: h.config.bigBlind,
    startingStacks: h.startingStacks,
    button: h.button,
  });
  const fallbackPositions = start ? null : positionRecord(seats.map((s) => s.seat), h.button);
  const frames = fallbackPositions
    ? rawFrames.map((f) => ({ ...f, positionBySeat: fallbackPositions }))
    : rawFrames;
  const byEvent = new Map<number, number>();
  decisionEvents(record).forEach((e, k) => {
    if (e >= 0 && !byEvent.has(e)) byEvent.set(e, k);
  });

  const steps: ReplayStep[] = [];
  let street: Street = "preflop";
  h.events.forEach((e, i) => {
    if (e.type === "board") {
      street = e.street;
      steps.push({ event: i, kind: "board", street, seat: null, decision: null, frame: frames[i + 1]! });
    } else if (e.type === "action") {
      street = e.street;
      const decision = byEvent.get(i) ?? null;
      // 决策步停在行动之前：桌上还没出现你的动作，按钮上标你选了什么。
      steps.push({ event: i, kind: "action", street, seat: e.seat, decision, frame: decision !== null ? frames[i]! : frames[i + 1]! });
    }
  });
  steps.push({ event: -1, kind: "end", street, seat: null, decision: null, frame: frames[frames.length - 1]! });

  const handLabels = new Map<SeatIndex, string>();
  for (const e of h.events) {
    if (e.type === "showdown" && h.board.length >= 3) {
      try {
        handLabels.set(e.seat, describeHand([...e.cards, ...h.board]).label);
      } catch {
        /* 牌不全时不标 */
      }
    }
  }
  if (handLabels.size > 0) {
    const hero = h.holeCards[record.heroSeat];
    const last = frames[frames.length - 1]?.seats.find((x) => x.seat === record.heroSeat);
    if (hero && last && !last.folded && !handLabels.has(record.heroSeat)) {
      try {
        handLabels.set(record.heroSeat, describeHand([...hero, ...h.board]).label);
      } catch {
        /* ignore */
      }
    }
  }
  return { frames, steps, handLabels };
}

/** hero 净输赢（筹码）。 */
export function heroNet(record: HandRecord): number {
  const h = record.history;
  return (h.finalStacks[record.heroSeat] ?? 0) - (h.startingStacks[record.heroSeat] ?? 0);
}
