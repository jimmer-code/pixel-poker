// 复盘用的手牌记录（2026-11-14 共享约定：T-29 写入，T-30 读取并做复盘界面）。
// 每手结束时保存一条：引擎的手牌历史 + hero 每个决策点行动前的 Advice 和实际动作。
// 存 localStorage（只保留最近 MAX_RECORDS 手）；读写都可能失败（隐私模式等），失败时静默降级为只在内存里。
//
// ── 体积（T-30 返工 1）────────────────────────────────────────────────────
// 一手真实记录的原始 JSON 约 190–370KB：每个决策点都带 rangeStrategy（L1 是 1326 个
// 组合）和 6 个座位的组合级范围，localStorage 5MB 配额十几手就满，之后 saveHandRecord
// 会静默退回只存内存。所以落盘前压缩、读盘后还原（类型与导出函数名不变）：
//   - 频率 / EV / 权重四舍五入到 3 位小数（往返误差 ≤ 0.001）；
//   - ranges 存成「169 类 × 各自组合」规范顺序上的权重数组（组合名可由 @pp/evaluator
//     的 HAND_CLASSES + combosOf 推出，不必重复存 "AcKd"）；
//   - rangeStrategy 的组合名拼成一个 4 字符一段的字符串，频率 / EV 摊平成数字数组；
//   - 只保留仍在牌局里座位的范围（弃牌座位后面再也用不到）。
import type { Advice, RangeStrategy } from "@pp/advisor";
import type { Action, HandHistory, Observation } from "@pp/engine";
import { HAND_CLASSES, combosOf, type Card, type WeightedCombo } from "@pp/evaluator";

export interface DecisionRecord {
  /** hero 行动前那一刻的观测（hero 视角）。 */
  obs: Observation;
  /** 同一时刻的 advisor 建议；advisor 失败或未启用时为 null。 */
  advice: Advice | null;
  /** hero 实际动作。 */
  action: Action;
}

export interface HandRecord {
  /** 记录格式版本。 */
  v: 1;
  /** 保存时间（ms since epoch）。 */
  savedAt: number;
  heroSeat: number;
  history: HandHistory;
  decisions: DecisionRecord[];
}

const KEY = "pp.handRecords.v1";
export const MAX_RECORDS = 50;

/** 落盘精度：频率 / 权重 / EV 保留 3 位小数。 */
const PRECISION = 1000;

function round3(x: number): number {
  return Number.isFinite(x) ? Math.round(x * PRECISION) / PRECISION : 0;
}

// ───────────────────────── 组合规范顺序（ranges 的隐式索引）─────────────────────────

/** 1326 个具体组合的规范顺序：HAND_CLASSES 行优先 × combosOf。 */
const COMBO_LIST: readonly (readonly [Card, Card])[] = HAND_CLASSES.flatMap((hc) => combosOf(hc));
const COMBO_INDEX = new Map<string, number>(
  COMBO_LIST.map((c, i) => [`${c[0]}${c[1]}`, i] as const),
);

/** 组合名 → 规范下标（正反两种写法都认）。 */
function comboIndexOf(combo: string): number {
  return COMBO_INDEX.get(combo) ?? COMBO_INDEX.get(combo.slice(2, 4) + combo.slice(0, 2)) ?? -1;
}

// ───────────────────────── 落盘格式 ─────────────────────────

/** 落盘标记：带 `f: 2` 的是压缩格式，缺省视为旧的原始 HandRecord（兼容）。 */
const STORED_FORMAT = 2;

interface StoredRangeStrategy {
  actions: RangeStrategy["actions"];
  /** 每个组合 4 个字符按顺序拼接（"AcKdAhKh…"）。 */
  c: string;
  /** 每个组合的权重。 */
  w: number[];
  /** 摊平的动作频率：hands[i].freqs[j] → f[i * actions.length + j]。 */
  f: number[];
  /** 摊平的 EV；全为 null（L1 翻前表）时是 null。 */
  e: number[] | null;
}

/**
 * 范围编码：组合的规范下标（见 COMBO_LIST）→ 权重。
 * - 稠密：`number[]`，下标即规范下标（尾部 0 已裁掉），适合接近满的范围；
 * - 稀疏：`{ i, w }` 显式列下标，适合只剩几十个组合的窄范围（避免 1300 个 0）。
 */
type StoredWeights = number[] | { i: number[]; w: number[] };

interface StoredAdvice extends Omit<Advice, "ranges" | "rangeStrategy"> {
  /** 座位 → 该座位的范围编码。 */
  ranges: Record<string, StoredWeights>;
  rs?: StoredRangeStrategy;
}

interface StoredDecision {
  obs: Observation;
  advice: StoredAdvice | null;
  action: Action;
}

interface StoredHandRecord extends Omit<HandRecord, "decisions"> {
  f: typeof STORED_FORMAT;
  decisions: StoredDecision[];
}

function storeRange(range: readonly WeightedCombo[]): StoredWeights {
  const weights = new Array<number>(COMBO_LIST.length).fill(0);
  for (const wc of range) {
    if (!(wc.weight > 0)) continue;
    const i = comboIndexOf(`${wc.cards[0]}${wc.cards[1]}`);
    if (i < 0) continue;
    weights[i] = round3(wc.weight);
  }
  // 裁掉尾部 0（规范顺序里范围的尾部通常空着）。
  let n = weights.length;
  while (n > 0 && weights[n - 1] === 0) n--;
  // 稀疏范围（不到 1/3 有值）用显式下标，比 1300 个 0 小一个量级。
  const filled = weights.reduce((s, x) => s + (x > 0 ? 1 : 0), 0);
  if (filled * 3 < n) {
    const i: number[] = [];
    const w: number[] = [];
    for (let k = 0; k < n; k++) {
      if ((weights[k] ?? 0) > 0) {
        i.push(k);
        w.push(weights[k]!);
      }
    }
    return { i, w };
  }
  return weights.slice(0, n);
}

function expandRange(stored: StoredWeights): WeightedCombo[] {
  const pairs: [number, number][] = Array.isArray(stored)
    ? stored.map((w, i) => [i, w] as [number, number])
    : stored.i.map((idx, k) => [idx, stored.w[k] ?? 0] as [number, number]);
  const out: WeightedCombo[] = [];
  for (const [i, w] of pairs) {
    if (!(w > 0)) continue;
    const combo = COMBO_LIST[i];
    if (!combo) continue;
    out.push({ cards: [combo[0], combo[1]], weight: w });
  }
  return out;
}

function storeRangeStrategy(rs: RangeStrategy): StoredRangeStrategy {
  const n = rs.actions.length;
  const hands = rs.hands.filter((h) => h.weight > 0);
  const allEvNull = hands.every((h) => h.evs === null);
  const c: string[] = [];
  const w: number[] = [];
  const f: number[] = [];
  const e: number[] = [];
  for (const h of hands) {
    c.push(h.combo);
    w.push(round3(h.weight));
    for (let j = 0; j < n; j++) f.push(round3(h.freqs[j] ?? 0));
    if (!allEvNull) for (let j = 0; j < n; j++) e.push(round3(h.evs?.[j] ?? 0));
  }
  return { actions: rs.actions, c: c.join(""), w, f, e: allEvNull ? null : e };
}

function expandRangeStrategy(rs: StoredRangeStrategy): RangeStrategy {
  const n = rs.actions.length;
  const count = Math.floor(rs.c.length / 4);
  const hands: RangeStrategy["hands"] = [];
  for (let i = 0; i < count; i++) {
    const combo = rs.c.slice(i * 4, i * 4 + 4);
    hands.push({
      combo,
      weight: rs.w[i] ?? 1,
      freqs: Array.from({ length: n }, (_, j) => rs.f[i * n + j] ?? 0),
      evs: rs.e ? Array.from({ length: n }, (_, j) => rs.e![i * n + j] ?? 0) : null,
    });
  }
  return { actions: rs.actions, hands };
}

/** 一条记录 → 落盘格式。输入不被修改。 */
export function compressRecord(rec: HandRecord): StoredHandRecord {
  return {
    ...rec,
    f: STORED_FORMAT,
    decisions: rec.decisions.map((d): StoredDecision => {
      if (!d.advice) return { obs: d.obs, advice: null, action: d.action };
      const keep = new Set<number>(d.obs.seats.filter((s) => s.inHand).map((s) => s.seat));
      const ranges: Record<string, StoredWeights> = {};
      for (const [seat, range] of Object.entries(d.advice.ranges)) {
        if (!keep.has(Number(seat))) continue;
        ranges[seat] = storeRange(range);
      }
      const { ranges: _drop, rangeStrategy, ...rest } = d.advice;
      void _drop;
      const advice: StoredAdvice = {
        ...rest,
        ranges,
        ...(rangeStrategy ? { rs: storeRangeStrategy(rangeStrategy) } : {}),
      };
      return { obs: d.obs, advice, action: d.action };
    }),
  };
}

/** 落盘格式（或旧的原始记录）→ HandRecord。 */
export function expandRecord(stored: StoredHandRecord | HandRecord): HandRecord {
  if ((stored as StoredHandRecord).f !== STORED_FORMAT) {
    // 旧格式：本来就没压缩，原样返回（字段形状一致）。
    return stored as HandRecord;
  }
  const s = stored as StoredHandRecord;
  return {
    v: s.v,
    savedAt: s.savedAt,
    heroSeat: s.heroSeat,
    history: s.history,
    decisions: s.decisions.map((d): DecisionRecord => {
      if (!d.advice) return { obs: d.obs, advice: null, action: d.action };
      const { rs, ranges, ...rest } = d.advice;
      const expanded: Advice["ranges"] = {};
      for (const [seat, weights] of Object.entries(ranges)) {
        expanded[Number(seat)] = expandRange(weights);
      }
      const advice: Advice = {
        ...rest,
        ranges: expanded,
        ...(rs ? { rangeStrategy: expandRangeStrategy(rs) } : {}),
      };
      return { obs: d.obs, advice, action: d.action };
    }),
  };
}

let memory: HandRecord[] | null = null;

function load(): HandRecord[] {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as (StoredHandRecord | HandRecord)[]) : [];
    memory = parsed.map(expandRecord);
  } catch {
    memory = [];
  }
  return memory;
}

/** 追加一手记录（最新在最后），超过上限丢弃最旧的。 */
export function saveHandRecord(rec: HandRecord): void {
  const list = load();
  list.push(rec);
  if (list.length > MAX_RECORDS) list.splice(0, list.length - MAX_RECORDS);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(list.map(compressRecord)));
  } catch {
    // 配额满或被禁用：只保留内存里的
  }
}

/** 最近的记录，最新在前。 */
export function listHandRecords(): HandRecord[] {
  return [...load()].reverse();
}

/** 测试用：清空内存缓存与存储。 */
export function clearHandRecords(): void {
  // null = 缓存作废，下次从 storage 重新读（storage 已被清空 → []）。
  memory = null;
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // 忽略
  }
}
