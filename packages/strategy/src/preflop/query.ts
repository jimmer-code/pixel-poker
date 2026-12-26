// 翻前范围表查询：局面识别、频率查询、加权范围。所有函数都是纯函数，不修改输入。
import { combosOf, type HandClass, type WeightedCombo } from "@pp/evaluator";
import type { Observation, SeatIndex } from "@pp/engine";
import { PREFLOP_TABLES, PREFLOP_TABLES_ALL } from "./tables";
import suspectData from "../../../../data/preflop/crosscheck/suspect.json";
import type {
  ActionFrequencies,
  Position6,
  PreflopActionName,
  PreflopSpot,
  PreflopTable,
} from "./types";

// ── 局面 → 表 ──────────────────────────────────────────────────

function spotKey(s: PreflopSpot): string {
  switch (s.kind) {
    case "rfi":
      return `rfi|${s.hero}`;
    case "vs-rfi":
      return `vs-rfi|${s.hero}|${s.opener}`;
    case "vs-3bet":
      return `vs-3bet|${s.hero}|${s.threeBettor}`;
    case "vs-4bet":
      return `vs-4bet|${s.hero}|${s.fourBettor}|${s.facing ?? "sized"}`;
    case "vs-5bet":
      return `vs-5bet|${s.hero}|${s.fiveBettor}`;
  }
}

const TABLE_INDEX = new Map<string, PreflopTable>(
  PREFLOP_TABLES_ALL.map((t) => [spotKey(t.spot), t]),
);

/**
 * 上游缺 vs-4bet 全下线的位置对（BTN 被 UTG / CO 4bet 全下）用定尺表合成兜底：
 * call = 原 call + 原 allin（以及原 raise 若有），fold = 原 fold；reach 沿用。
 * 合成表只进查询索引——不写数据文件、不进 PREFLOP_TABLES_ALL；
 * 标 synthetic:true、id 加 "-synth" 后缀，界面/调用方可据此标「近似」。
 */
const SYNTH_VS4BET_ALLIN = new Map<string, PreflopTable>();
for (const t of PREFLOP_TABLES) {
  if (t.spot.kind !== "vs-4bet") continue;
  const key = spotKey({ ...t.spot, facing: "allin" as const });
  if (TABLE_INDEX.has(key)) continue; // 上游有真表的位置对不合成
  const strategy = {} as PreflopTable["strategy"];
  for (const [hc, f] of Object.entries(t.strategy)) {
    const freqs: ActionFrequencies = {};
    const call = (f.call ?? 0) + (f.allin ?? 0) + (f.raise ?? 0);
    if (f.fold !== undefined && f.fold > 0) freqs.fold = f.fold;
    if (call > 0) freqs.call = call;
    strategy[hc as HandClass] = freqs;
  }
  SYNTH_VS4BET_ALLIN.set(key, {
    ...t,
    id: `${t.id}-synth`,
    spot: { ...t.spot, facing: "allin" as const },
    raiseSizeBb: undefined, // 面对全下没有可加注尺度
    synthetic: true,
    strategy,
  });
}
for (const [key, t] of SYNTH_VS4BET_ALLIN) TABLE_INDEX.set(key, t);

/** 该表是否是查询层合成的兜底表（上游没有这条 line，用近似规则生成）。 */
export function isSyntheticPreflopTable(t: PreflopTable): boolean {
  return t.synthetic === true;
}

const SUSPECT_CELLS = new Map<string, ReadonlySet<string>>(
  Object.entries(suspectData as Record<string, string[]>).map(([stem, hands]) => [
    stem,
    new Set(hands),
  ]),
);

/** PreflopSpot 对应的 data/preflop/6max-100bb/<stem>.json 文件名主干。 */
export function preflopTableStem(spot: PreflopSpot): string {
  switch (spot.kind) {
    case "rfi":
      return `rfi-${spot.hero}`;
    case "vs-rfi":
      return `vs-rfi-${spot.hero}-vs-${spot.opener}`;
    case "vs-3bet":
      return `vs-3bet-${spot.hero}-vs-${spot.threeBettor}`;
    case "vs-4bet":
      return `${spot.facing === "allin" ? "vs-4bet-allin" : "vs-4bet"}-${spot.hero}-vs-${spot.fourBettor}`;
    case "vs-5bet":
      return `vs-5bet-${spot.hero}-vs-${spot.fiveBettor}`;
  }
}

/** 该局面下某手牌是否被交叉校验标为争议格（data/preflop/crosscheck/suspect.json）。 */
export function isPreflopCellSuspect(spot: PreflopSpot, hc: HandClass): boolean {
  return SUSPECT_CELLS.get(preflopTableStem(spot))?.has(hc) ?? false;
}

/**
 * T-4 的范围表集合（65 张，返回副本，外部修改不影响内部索引）。
 * 不含 vs-4bet 全下表（PREFLOP_TABLES_VS4BET_ALLIN）——它们仍能通过
 * getPreflopTable / preflopFrequencies / rangeOf 按 facing:"allin" 查询。
 */
export function loadPreflopTables(): PreflopTable[] {
  return PREFLOP_TABLES.slice();
}

/** 按结构匹配局面；没有数据时返回 null */
export function getPreflopTable(spot: PreflopSpot): PreflopTable | null {
  return TABLE_INDEX.get(spotKey(spot)) ?? null;
}

/** 该类别在该局面下各动作的频率；没覆盖到的类别视为 100% fold */
export function preflopFrequencies(
  spot: PreflopSpot,
  hc: HandClass,
): ActionFrequencies {
  return getPreflopTable(spot)?.strategy[hc] ?? { fold: 1 };
}

/**
 * 该局面下执行某个动作的加权范围。
 * 权重 = 类别到达本局面的概率 reach（缺省 1）× 该动作频率。
 */
export function rangeOf(
  spot: PreflopSpot,
  action: PreflopActionName,
): WeightedCombo[] {
  const table = getPreflopTable(spot);
  if (!table) return [];
  const out: WeightedCombo[] = [];
  for (const [hc, freqs] of Object.entries(table.strategy)) {
    const w = (table.reach?.[hc as HandClass] ?? 1) * (freqs[action] ?? 0);
    if (w <= 0) continue;
    for (const cards of combosOf(hc as HandClass)) {
      out.push({ cards, weight: w });
    }
  }
  return out;
}

// ── 位置 ───────────────────────────────────────────────────────

// 从 button 开始顺时针的位置名：6 人桌是 BTN,SB,BB,UTG,HJ,CO；
// 人数不足时从最早的 UTG 端去掉（5 人没有 UTG，4 人没有 UTG/HJ）；
// 两人桌 button 就是 SB。
const EARLY: Position6[] = ["UTG", "HJ", "CO"];

function positionNames(n: number): Position6[] {
  if (n === 2) return ["SB", "BB"];
  return ["BTN", "SB", "BB", ...EARLY.slice(6 - n)];
}

/**
 * 座位 → 位置。activeSeats 是本手在局中的座位（从 hand-start 事件或
 * TableState 里取），button 是按钮位座位号。
 */
export function positionOf(
  seat: SeatIndex,
  button: SeatIndex,
  activeSeats: SeatIndex[],
): Position6 {
  const n = activeSeats.length;
  if (n < 2 || n > 6) {
    throw new Error(`positionOf: need 2..6 active seats, got ${n}`);
  }
  if (!activeSeats.includes(seat) || !activeSeats.includes(button)) {
    throw new Error("positionOf: seat and button must be in activeSeats");
  }
  const modulus = Math.max(...activeSeats) + 1;
  const ring = activeSeats
    .slice()
    .sort((a, b) => (a - button + modulus) % modulus - ((b - button + modulus) % modulus));
  return positionNames(n)[ring.indexOf(seat)]!;
}

// ── 局面识别 ───────────────────────────────────────────────────

/**
 * 4bet 视作全下的阈值：4bet「加到」的数额 ≥ 有效筹码（hero 与 4bet 方
 * 开局筹码的较小者）× 本比例。取 90% 而非 100%：留零头的接近全下
 * （如 100bb 里加到 95bb）在策略结构上等价于全下——剩余筹码不够再
 * 做任何有意义的动作；Leakproof 的全下 4bet 是整堆推（100bb），
 * 定尺 4bet 最大约 29.5bb/100bb，两类离阈值都很远。
 */
export const VS_4BET_ALLIN_MIN_EFFECTIVE_RATIO = 0.9;

/**
 * 从 Observation 判断当前翻前局面。只用公开事件（hand-start 名单 +
 * preflop action 序列），不依赖任何隐藏信息。
 * vs-4bet 局面会额外区分 4bet 形态：全下（事件 allIn 或加到 ≥ 有效筹码
 * ×VS_4BET_ALLIN_MIN_EFFECTIVE_RATIO）→ spot.facing="allin"；否则缺省
 * （=面对定尺 4bet，行为与旧版一致）。
 * 以下情况返回 null：
 * - 不在翻前 / 数据是 6 人桌以外的人数 / 该座位不在本手
 * - 出现过 call（溜入、冷跟、跟注 3bet 等多人入池路径都不在主线）
 * - hero 已经弃牌，或还没轮到他做任何决策（如 hero 自己开池后行动没回来）
 * - 加注序列不符合单挑主线（冷对 raise+3bet 等），或超过 5bet
 */
export function classifyPreflopSpot(obs: Observation): PreflopSpot | null {
  if (obs.street !== "preflop") return null;
  const start = obs.events.find((e) => e.type === "hand-start");
  if (!start || start.type !== "hand-start") return null;
  const activeSeats = start.seats.map((s) => s.seat);
  if (activeSeats.length < 2 || activeSeats.length > 6) return null;
  if (!activeSeats.includes(obs.seat)) return null;
  const stackOf = (seat: SeatIndex): number =>
    start.seats.find((s) => s.seat === seat)?.stack ?? 0;

  const acts = obs.events.filter(
    (e): e is Extract<typeof e, { type: "action" }> =>
      e.type === "action" && e.street === "preflop",
  );
  if (acts.some((e) => e.seat === obs.seat && e.action.type === "fold")) {
    return null;
  }
  if (acts.some((e) => e.action.type === "call")) return null;

  const raiseEvents = acts.filter(
    (e) => e.action.type === "raise" || e.action.type === "bet",
  );
  const raisers = raiseEvents.map((e) => e.seat);
  const pos = (s: SeatIndex): Position6 => positionOf(s, obs.button, activeSeats);

  switch (raisers.length) {
    case 0:
      return { kind: "rfi", hero: pos(obs.seat) };
    case 1:
      return raisers[0] === obs.seat
        ? null
        : { kind: "vs-rfi", hero: pos(obs.seat), opener: pos(raisers[0]!) };
    case 2:
      return raisers[0] === obs.seat
        ? { kind: "vs-3bet", hero: pos(obs.seat), threeBettor: pos(raisers[1]!) }
        : null;
    case 3: {
      if (raisers[1] !== obs.seat) return null;
      const fourBet = raiseEvents[2]!.action;
      const effective = Math.min(stackOf(obs.seat), stackOf(raisers[2]!));
      const allin =
        raiseEvents[2]!.allIn ||
        ((fourBet.type === "raise" || fourBet.type === "bet") &&
          fourBet.to >= effective * VS_4BET_ALLIN_MIN_EFFECTIVE_RATIO);
      return {
        kind: "vs-4bet",
        hero: pos(obs.seat),
        fourBettor: pos(raisers[2]!),
        ...(allin ? { facing: "allin" as const } : {}),
      };
    }
    case 4:
      return raisers[2] === obs.seat
        ? { kind: "vs-5bet", hero: pos(obs.seat), fiveBettor: pos(raisers[3]!) }
        : null;
    default:
      return null;
  }
}
