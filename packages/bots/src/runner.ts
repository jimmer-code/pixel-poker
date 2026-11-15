// 对局运行器：驱动 Bot 打 N 手牌。
// 公平性是架构保证（PLAN 6.4.1）：Bot 只能拿到 observe() 后再深拷贝+深度冻结的 Observation，
// 拿不到 TableState、HandHistory、别人的底牌和牌堆，也改不动 obs 里的任何东西。
// 随机性同样分流（T-41）：发牌走 dealRng，Bot 决策只拿到由 decideRng 按
// handId/seat/决策序号派生的只读子流——Bot 取多少次随机数都不会改变牌序。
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
import { deriveRng, splitRng, type Rng } from "@pp/evaluator";
import { StatsTracker } from "./stats";
import type { Bot, BotDecision, PublicHandRecord, RunOptions, RunResult, SeatSpec } from "./types";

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

/** 实现了可选异步决策入口的 Bot（GTO Bot 等）；普通 Bot 没有这两方法。 */
interface AsyncCapableBot extends Bot {
  decideAsync?(obs: Observation, rng: Rng): Promise<BotDecision>;
  onHandStart?(obs: Observation): void;
}

interface RunCtx {
  opts: RunOptions;
  /** 发牌流：只给 startHand；Bot 永远拿不到。 */
  dealRng: Rng;
  /** Bot 决策流：只用来派生每次决策的只读子流。 */
  decideRng: Rng;
  /** 全局决策序号，参与决策子流的派生 key。 */
  decideSeq: number;
  rebuy: NonNullable<RunOptions["rebuy"]>;
  seats: SeatSpec[];
  bySeat: Map<SeatIndex, SeatSpec>;
  trackers: Map<SeatIndex, StatsTracker>;
  netChips: Record<SeatIndex, number>;
  s: TableState;
  handsPlayed: number;
  illegalActions: number;
}

function setupRun(opts: RunOptions): RunCtx {
  const { config, seats, rng } = opts;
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
  const streams = splitRng(rng);
  return {
    opts,
    dealRng: streams.deal,
    decideRng: streams.decide,
    decideSeq: 0,
    rebuy: opts.rebuy ?? "top-up-when-busted",
    seats,
    bySeat,
    trackers,
    netChips,
    s,
    handsPlayed: 0,
    illegalActions: 0,
  };
}

/** 补码 + 开始一手；返回本手参与者（不足 2 人返回 null）。 */
function openHand(ctx: RunCtx): SeatSpec[] | null {
  if (ctx.rebuy === "reset-each-hand") {
    for (const spec of ctx.seats) {
      if ((ctx.s.seats[spec.seat]?.stack ?? 0) !== spec.stack) {
        ctx.s = reseat(ctx.s, spec, spec.stack);
      }
    }
  } else if (ctx.rebuy === "top-up-when-busted") {
    for (const spec of ctx.seats) {
      if ((ctx.s.seats[spec.seat]?.stack ?? 0) === 0) {
        ctx.s = reseat(ctx.s, spec, spec.stack);
      }
    }
  }
  const participants = ctx.seats.filter((x) => (ctx.s.seats[x.seat]?.stack ?? 0) > 0);
  if (participants.length < 2) return null; // rebuy:"none" 下人打光了
  ctx.s = startHand(ctx.s, ctx.dealRng);
  // hand-start 钩子：有 onHandStart 的 Bot（如 GTO Bot）在这里预热解库/求解。
  for (const spec of participants) {
    const bot = spec.bot as AsyncCapableBot;
    if (bot.onHandStart) {
      try {
        bot.onHandStart(botView(observe(ctx.s, spec.seat)));
      } catch {
        /* Bot 的手牌开始钩子失败不影响对局 */
      }
    }
  }
  return participants;
}

/** 每次 Bot 决策一条独立只读子流：按 handId/seat/决策序号派生，不碰发牌流。 */
function decisionRng(ctx: RunCtx, seat: SeatIndex): Rng {
  const handId = ctx.s.hand?.id ?? ctx.s.handId;
  return deriveRng(ctx.decideRng, "hand", handId, "seat", seat, "decision", ctx.decideSeq++);
}

/** 取一个合法动作：decision 非法或抛错 → 计 illegal + 兜底。 */
function actSync(ctx: RunCtx, spec: SeatSpec, obs: Observation, la: LegalActions): Action {
  try {
    const action = spec.bot.decide(obs, decisionRng(ctx, spec.seat)).action;
    if (isLegalAction(action, la)) return action;
  } catch {
    /* fallthrough */
  }
  ctx.illegalActions++;
  return fallbackAction(la);
}

/** 同 actSync 但优先可选的 decideAsync（GTO Bot 完整路径）。 */
async function actAsync(ctx: RunCtx, spec: SeatSpec, obs: Observation, la: LegalActions): Promise<Action> {
  try {
    const bot = spec.bot as AsyncCapableBot;
    const rng = decisionRng(ctx, spec.seat);
    const action = (
      bot.decideAsync ? await bot.decideAsync(obs, rng) : bot.decide(obs, rng)
    ).action;
    if (isLegalAction(action, la)) return action;
  } catch {
    /* fallthrough */
  }
  ctx.illegalActions++;
  return fallbackAction(la);
}

function driveHand(ctx: RunCtx): void {
  let guard = 0;
  while (ctx.s.hand && !ctx.s.hand.finished) {
    if (++guard > 10_000) throw new Error("runner: hand did not terminate");
    const la = legalActions(ctx.s);
    if (!la) break;
    const spec = ctx.bySeat.get(la.seat);
    if (!spec) throw new Error("runner: no bot for acting seat");
    const obs: Observation = observe(ctx.s, la.seat);
    ctx.s = applyAction(ctx.s, la.seat, actSync(ctx, spec, botView(obs), la));
  }
  if (!ctx.s.hand?.finished) throw new Error("runner: hand aborted unfinished");
}

async function driveHandAsync(ctx: RunCtx): Promise<void> {
  let guard = 0;
  while (ctx.s.hand && !ctx.s.hand.finished) {
    if (++guard > 10_000) throw new Error("runner: hand did not terminate");
    const la = legalActions(ctx.s);
    if (!la) break;
    const spec = ctx.bySeat.get(la.seat);
    if (!spec) throw new Error("runner: no bot for acting seat");
    const obs: Observation = observe(ctx.s, la.seat);
    ctx.s = applyAction(ctx.s, la.seat, await actAsync(ctx, spec, botView(obs), la));
  }
  if (!ctx.s.hand?.finished) throw new Error("runner: hand aborted unfinished");
}

/** 结算一手：历史、统计、净输赢、onHandEnd。 */
function settleHand(ctx: RunCtx): void {
  const hist = handHistory(ctx.s);
  ctx.opts.onHand?.(hist);
  const rec = publicRecord(hist);
  for (const seat of Object.keys(hist.startingStacks).map(Number)) {
    ctx.trackers.get(seat)?.add(rec);
    ctx.netChips[seat] = (ctx.netChips[seat] ?? 0) + hist.finalStacks[seat]! - hist.startingStacks[seat]!;
    const spec = ctx.bySeat.get(seat);
    spec?.bot.onHandEnd?.(botView(observe(ctx.s, seat)));
  }
}

function collectResult(ctx: RunCtx): RunResult {
  const stats: RunResult["stats"] = {};
  for (const spec of ctx.seats) stats[spec.seat] = ctx.trackers.get(spec.seat)!.stats();
  return {
    handsPlayed: ctx.handsPlayed,
    netChips: ctx.netChips,
    stats,
    illegalActions: ctx.illegalActions,
  };
}

/**
 * 跑 opts.hands 手牌。默认 rebuy = "top-up-when-busted"。
 * Bot 返回非法动作或抛错都不崩溃：计入 illegalActions，按「能过牌就过牌，否则弃牌」处理。
 */
export function runHands(opts: RunOptions): RunResult {
  const ctx = setupRun(opts);
  while (ctx.handsPlayed < opts.hands) {
    const participants = openHand(ctx);
    if (!participants) break;
    driveHand(ctx);
    settleHand(ctx);
    ctx.handsPlayed++;
  }
  return collectResult(ctx);
}

/**
 * runHands 的异步变体：检测到 bot.decideAsync 就 await（GTO Bot 完整 L1–L4 路径），
 * 没有该方法时退化为同步 decide。同步 Bot 混桌行为不变；async Bot 会真正跑求解。
 */
export async function runHandsAsync(opts: RunOptions): Promise<RunResult> {
  const ctx = setupRun(opts);
  while (ctx.handsPlayed < opts.hands) {
    const participants = openHand(ctx);
    if (!participants) break;
    await driveHandAsync(ctx);
    settleHand(ctx);
    ctx.handsPlayed++;
  }
  return collectResult(ctx);
}
