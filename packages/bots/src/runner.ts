// 对局运行器：驱动 Bot 打 N 手牌。
// 公平性是架构保证（PLAN 6.4.1）：Bot 只能拿到 observe() 后再深拷贝+深度冻结的 Observation，
// 拿不到 TableState、HandHistory、别人的底牌和牌堆，也改不动 obs 里的任何东西。
import {
  applyAction,
  createTable,
  handHistory,
  legalActions,
  observe,
  sitDown,
  startHand,
  standUp,
  type Action,
  type HandHistory,
  type LegalActions,
  type Observation,
  type SeatIndex,
  type TableState,
} from "@pp/engine";
import type { Rng } from "@pp/evaluator";
import { StatsTracker } from "./stats";
import type { Bot, PublicHandRecord, RunOptions, RunResult, SeatSpec } from "./types";

/**
 * 给 Bot 的视图：一趟递归同时完成深拷贝 + 深度冻结。
 * Bot 拿到的视图和内部状态没有任何共享引用，也改不了这份视图本身。
 * （比 structuredClone + 再跑一遍 deepFreeze 快，这是模拟器的热路径。）
 */
export function botView<T>(v: T): T {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    const a: unknown[] = new Array(v.length);
    for (let i = 0; i < v.length; i++) a[i] = botView(v[i]);
    return Object.freeze(a) as T;
  }
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(v)) o[k] = botView((v as Record<string, unknown>)[k]);
  return Object.freeze(o) as T;
}

/** 动作是否合法（运行器和 Bot 自测共用同一套判定） */
export function isLegalAction(a: Action, la: LegalActions): boolean {
  switch (a.type) {
    case "fold":
      return la.canFold;
    case "check":
      return la.canCheck;
    case "call":
      return la.callAmount > 0;
    case "bet":
    case "raise": {
      const br = la.betRange;
      return (
        br !== null &&
        br.kind === a.type &&
        Number.isInteger(a.to) &&
        a.to >= br.min &&
        a.to <= br.max
      );
    }
    default:
      return false;
  }
}

/** 非法动作的兜底：能过牌就过牌，否则弃牌 */
function fallbackAction(la: LegalActions): Action {
  return la.canCheck ? { type: "check" } : { type: "fold" };
}

/** 一手完整记录 → 公开记录（给统计和调用方；绝不给 Bot） */
export function publicRecord(h: HandHistory): PublicHandRecord {
  return { handId: h.id, button: h.button, bigBlind: h.config.bigBlind, events: h.events };
}

function reseat(s: TableState, spec: SeatSpec, stack: number): TableState {
  s = standUp(s, spec.seat);
  return sitDown(s, spec.seat, {
    playerId: spec.playerId ?? `bot${spec.seat}`,
    name: spec.name ?? spec.bot.name,
    stack,
  });
}

/**
 * 跑 opts.hands 手牌。默认 rebuy = "top-up-when-busted"。
 * Bot 返回非法动作或抛错都不崩溃：计入 illegalActions，按「能过牌就过牌，否则弃牌」处理。
 */
export function runHands(opts: RunOptions): RunResult {
  const { config, seats, rng } = opts;
  const rebuy = opts.rebuy ?? "top-up-when-busted";
  if (seats.length < 2) throw new Error("need at least 2 seats");
  if (!Number.isInteger(opts.hands) || opts.hands <= 0) throw new Error("hands must be > 0");
  const bySeat = new Map<SeatIndex, SeatSpec>();
  for (const spec of seats) {
    if (bySeat.has(spec.seat)) throw new Error(`duplicate seat ${spec.seat}`);
    if (spec.seat < 0 || spec.seat >= config.maxSeats) throw new Error(`bad seat ${spec.seat}`);
    bySeat.set(spec.seat, spec);
  }

  let s: TableState = createTable(config);
  for (const spec of seats) {
    s = sitDown(s, spec.seat, {
      playerId: spec.playerId ?? `bot${spec.seat}`,
      name: spec.name ?? spec.bot.name,
      stack: spec.stack,
    });
  }

  const trackers = new Map<SeatIndex, StatsTracker>();
  const netChips: Record<SeatIndex, number> = {};
  for (const spec of seats) {
    trackers.set(spec.seat, new StatsTracker(spec.seat));
    netChips[spec.seat] = 0;
  }

  let handsPlayed = 0;
  let illegalActions = 0;

  while (handsPlayed < opts.hands) {
    // —— 补码 ——
    if (rebuy === "reset-each-hand") {
      for (const spec of seats) {
        if ((s.seats[spec.seat]?.stack ?? 0) !== spec.stack) s = reseat(s, spec, spec.stack);
      }
    } else if (rebuy === "top-up-when-busted") {
      for (const spec of seats) {
        if ((s.seats[spec.seat]?.stack ?? 0) === 0) s = reseat(s, spec, spec.stack);
      }
    }
    const participants = seats.filter((x) => (s.seats[x.seat]?.stack ?? 0) > 0);
    if (participants.length < 2) break; // rebuy:"none" 下人打光了

    s = startHand(s, rng);
    let guard = 0;
    while (s.hand && !s.hand.finished) {
      if (++guard > 10_000) throw new Error("runner: hand did not terminate");
      const la = legalActions(s);
      if (!la) break;
      const spec = bySeat.get(la.seat);
      if (!spec) throw new Error("runner: no bot for acting seat");
      const obs: Observation = observe(s, la.seat);
      let action: Action;
      try {
        const decision = spec.bot.decide(botView(obs), rng);
        action = decision.action;
        if (!isLegalAction(action, la)) {
          illegalActions++;
          action = fallbackAction(la);
        }
      } catch {
        illegalActions++;
        action = fallbackAction(la);
      }
      s = applyAction(s, la.seat, action);
    }
    if (!s.hand?.finished) throw new Error("runner: hand aborted unfinished");

    const hist = handHistory(s);
    opts.onHand?.(hist);
    const rec = publicRecord(hist);
    for (const seat of Object.keys(hist.startingStacks).map(Number)) {
      trackers.get(seat)?.add(rec);
      netChips[seat] = (netChips[seat] ?? 0) + hist.finalStacks[seat]! - hist.startingStacks[seat]!;
      const spec = bySeat.get(seat);
      spec?.bot.onHandEnd?.(botView(observe(s, seat)));
    }
    handsPlayed++;
  }

  const stats: RunResult["stats"] = {};
  for (const spec of seats) stats[spec.seat] = trackers.get(spec.seat)!.stats();
  return { handsPlayed, netChips, stats, illegalActions };
}
