// 计算器的纯逻辑：底池赔率 / 跟注 EV / 诈唬所需弃牌率 / outs 估算 / 精确胜率。
// 数字全部来自 @pp/evaluator 与 @pp/strategy（PLAN 附录 A 的公式实现），不自行评估牌力。
// p = 对手下注前的底池，b = 对手下注额（bb，可为小数）。胜率一律是 [0,1] 分数。
import {
  equityExact,
  equityVsRanges,
  evaluate,
  parseRange,
  type Card,
  type Rng,
  type WeightedCombo,
} from "@pp/evaluator";
import {
  alpha,
  evCall,
  outsEquityOne,
  outsEquityTwo,
  potOdds,
} from "@pp/strategy";
import { enumerateOuts } from "@pp/drills";
import { tr } from "../i18n";

function checkNonNeg(x: number, name: string): void {
  if (!Number.isFinite(x) || x < 0) {
    throw new Error(`compute: ${name} must be a non-negative finite number, got ${String(x)}`);
  }
}

/** 需要的胜率（底池赔率）：跟注 b 去争 p + 2b。b=0 时不需要胜率。 */
export function requiredEquity(p: number, b: number): number {
  checkNonNeg(p, "p");
  checkNonNeg(b, "b");
  if (b === 0) return 0;
  if (p === 0) return 0.5; // 底池为 0 时 b/(p+2b) 恒为 1/2
  return potOdds(p, b);
}

/**
 * 跟注 EV（bb）：胜率 e 赢当前底池（p + b，含对手下注），输则亏跟注额 b。
 * 弃牌 EV 恒为 0，EV > 0 的跟注单看价格就能跟。
 */
export function callEv(equity: number, p: number, b: number): number {
  checkNonNeg(p, "p");
  checkNonNeg(b, "b");
  return evCall(equity, p + b, b);
}

/** 我下注 b 是纯诈唬时，对手至少要弃牌多少才不亏：b / (p + b)。b=0 → 0。 */
export function bluffFoldNeeded(p: number, b: number): number {
  checkNonNeg(p, "p");
  checkNonNeg(b, "b");
  if (b === 0 || p === 0) return b === 0 ? 0 : 1;
  return alpha(p, b);
}

/** 蒙特卡洛胜率的 95% 置信半宽（百分点）。 */
export function mcMarginPct(equity: number, samples: number): number {
  if (samples <= 0) return 0;
  return 196 * Math.sqrt((equity * (1 - equity)) / samples);
}

export interface EquityInfo {
  /** hero 胜率 [0,1] */
  equity: number;
  /** true = 精确枚举；false = 蒙特卡洛抽样 */
  exact: boolean;
  /** 精确枚举的组合数或抽样次数 */
  samples: number;
  /** 抽样误差 ±x 个百分点（95% 置信）；精确时为 0 */
  marginPct: number;
}

/** 手牌 vs 手牌：穷举剩余公共牌，恒精确。 */
export function equityVsHand(
  hero: readonly [Card, Card],
  villain: readonly [Card, Card],
  board: readonly Card[],
): EquityInfo {
  const r = equityExact([hero as [Card, Card], villain as [Card, Card]], board);
  return { equity: r.equity[0]!, exact: true, samples: r.samples, marginPct: 0 };
}

/**
 * 手牌 vs 范围：组合空间小时精确枚举，大时按权重蒙特卡洛（默认 20000 次）。
 * range 是 parseRange 的结果；与 hero/board 冲突的组合由 equityVsRanges 内部过滤。
 */
export function equityVsRange(
  hero: readonly [Card, Card],
  range: readonly WeightedCombo[],
  board: readonly Card[],
  rng: Rng,
): EquityInfo {
  const r = equityVsRanges(hero as [Card, Card], [range], board, { rng });
  const equity = r.equity[0]!;
  return {
    equity,
    exact: r.exact,
    samples: r.samples,
    marginPct: r.exact ? 0 : mcMarginPct(equity, r.samples),
  };
}

export interface OutsInfo {
  /** hero 当前是否落后（落后才有"反超 outs"的说法） */
  behind: boolean;
  /** 干净 outs：发出来后 hero 严格领先的牌 */
  outs: Card[];
  /** 脏 outs：能让 hero 成牌、但对手仍然更大的牌 */
  dirty: Card[];
  /** 没见过的剩余牌数 */
  live: number;
}

/**
 * 枚举 outs（转用 @pp/drills 的 enumerateOuts，内部走 evaluate）。
 * 公共牌 <3 张无法评估 → null；河牌（5 张）没有下一张 → outs 为空。
 */
export function outsInfo(
  hero: readonly [Card, Card],
  villain: readonly [Card, Card],
  board: readonly Card[],
): OutsInfo | null {
  if (board.length < 3) return null;
  const behind = evaluate([...hero, ...board]) < evaluate([...villain, ...board]);
  if (board.length >= 5) return { behind, outs: [], dirty: [], live: 0 };
  const r = enumerateOuts(hero as [Card, Card], villain as [Card, Card], board);
  return { behind, outs: r.outs, dirty: r.dirty, live: r.live };
}

/** 下一张牌 / 看到河牌 的 outs 胜率：心算估法 vs 精确值并排。 */
export interface OutsEstimate {
  /** 心算估法结果 [0,1]：下一张 outs×2；看到河牌 outs×4，outs>8 时 ×4−(outs−8) */
  estimate: number;
  /** 精确值 [0,1]：下一张 = outs/unseen；两张 = 1 − C(unseen−outs,2)/C(unseen,2) */
  exact: number;
  /** 心算公式文字，如 "9×4 = 36%" 或 "15×4−7 = 53%" */
  estimateText: string;
  /** 精确算式文字 */
  exactText: string;
}

/** street: "one" = 只看下一张牌；"two" = 翻牌圈看到河牌（两张）。unseen = 没见过的牌数。 */
export function outsEstimate(outs: number, unseen: number, street: "one" | "two"): OutsEstimate {
  if (street === "one") {
    const exact = outsEquityOne(outs, unseen);
    return {
      estimate: (outs * 2) / 100,
      exact,
      estimateText: `${outs} × 2 = ${outs * 2}%`,
      exactText: `${outs} ÷ ${unseen} = ${(exact * 100).toFixed(1)}%`,
    };
  }
  const estPct = outs > 8 ? outs * 4 - (outs - 8) : outs * 4;
  const exact = outsEquityTwo(outs, unseen);
  return {
    estimate: estPct / 100,
    exact,
    estimateText:
      outs > 8
        ? tr(
            `${outs} × 4 − (${outs} − 8) = ${estPct}% (×4 overshoots with many outs, discount it)`,
            `${outs} × 4 − (${outs} − 8) = ${estPct}%（outs 多 ×4 会高估，要打折）`,
          )
        : `${outs} × 4 = ${estPct}%`,
    exactText: `1 − C(${unseen}−${outs},2) ÷ C(${unseen},2) = ${(exact * 100).toFixed(1)}%`,
  };
}

// ---------- 范围预设 ----------
//
// 预设怎么定：按组合数占全部 1326 个起手牌组合的比例来标，用 parseRange 实测：
//   紧 130 组 = 9.8%、中 258 组 = 19.5%、松 466 组 = 35.1%、跟注站 662 组 = 49.9%。
// 形态参考常见的"按位置松紧"范围：越松加越多同花/连张和弱 A、K 杂花。
export interface RangePreset {
  id: string;
  label: string;
  /** parseRange 语法文本 */
  text: string;
}

export const RANGE_PRESETS: readonly RangePreset[] = [
  {
    id: "tight",
    get label() { return tr("Tight ~10%", "紧 ~10%"); },
    text: "88+,A9s+,KTs+,QTs+,J9s+,T9s,AQo+,KQo",
  },
  {
    id: "mid",
    get label() { return tr("Medium ~20%", "中 ~20%"); },
    text: "66+,A2s+,K9s+,Q9s+,J9s+,T8s+,98s,A8o+,KJo+,QJo",
  },
  {
    id: "loose",
    get label() { return tr("Loose ~35%", "松 ~35%"); },
    text: "22+,A2s+,K4s+,Q7s+,J8s+,T8s+,98s,87s,76s,A2o+,K9o+,Q9o+,J9o+",
  },
  {
    id: "station",
    get label() { return tr("Calling station ~50%", "跟注站 ~50%"); },
    text: "22+,A2s+,K2s+,Q2s+,J6s+,T7s+,97s+,87s,76s,65s,54s,A2o+,K5o+,Q7o+,J8o+,T8o+,98o,87o,76o",
  },
];

/** 解析范围文本，返回组合；空文本返回 []，非法语法抛错。 */
export function parseVillainRange(text: string): WeightedCombo[] {
  return parseRange(text);
}

// ---------- 速查卡数据（全部由公式/评估器现算，不手写死） ----------

export interface SizingRow {
  label: string;
  /** b/p */
  ratio: number;
  /** 跟注需要的胜率 */
  need: number;
  /** 诈唬需要对手的弃牌率 */
  foldNeed: number;
}

export function sizingRows(): SizingRow[] {
  const ratios: { label: string; ratio: number }[] = [
    { label: tr("1/4 pot", "1/4 池"), ratio: 0.25 },
    { label: tr("1/3 pot", "1/3 池"), ratio: 1 / 3 },
    { label: tr("Half pot", "半池"), ratio: 0.5 },
    { label: tr("2/3 pot", "2/3 池"), ratio: 2 / 3 },
    { label: tr("3/4 pot", "3/4 池"), ratio: 0.75 },
    { label: tr("Full pot", "满池"), ratio: 1 },
    { label: tr("1.5x pot", "1.5 倍池"), ratio: 1.5 },
    { label: tr("2x pot", "2 倍池"), ratio: 2 },
  ];
  return ratios.map(({ label, ratio }) => ({
    label,
    ratio,
    need: requiredEquity(1, ratio),
    foldNeed: bluffFoldNeeded(1, ratio),
  }));
}

export interface DrawRow {
  label: string;
  outs: number;
  /** 下一张：估 / 精确（unseen 按翻牌圈 47 张） */
  estOne: number;
  exactOne: number;
  /** 翻牌圈看到河牌：估 / 精确 */
  estTwo: number;
  exactTwo: number;
}

export function drawRows(): DrawRow[] {
  const draws: { label: string; outs: number }[] = [
    { label: tr("Gutshot", "卡顺"), outs: 4 },
    { label: tr("Two overcards", "两高张对子听牌"), outs: 6 },
    { label: tr("Open-ended straight draw", "两头顺"), outs: 8 },
    { label: tr("Flush draw", "同花"), outs: 9 },
    { label: tr("Flush draw + gutshot", "同花 + 卡顺"), outs: 12 },
    { label: tr("Flush draw + OESD", "同花 + 两头顺"), outs: 15 },
  ];
  return draws.map(({ label, outs }) => ({
    label,
    outs,
    estOne: outsEstimate(outs, 47, "one").estimate,
    exactOne: outsEstimate(outs, 47, "one").exact,
    estTwo: outsEstimate(outs, 47, "two").estimate,
    exactTwo: outsEstimate(outs, 47, "two").exact,
  }));
}

export interface PreflopRow {
  label: string;
  hero: [Card, Card];
  villain: [Card, Card];
  equity: number;
}

/** 翻前常见对抗的固定示例牌（胜率由 equityExact 现算）。 */
export const PREFLOP_MATCHUPS: readonly { label: string; hero: [Card, Card]; villain: [Card, Card] }[] = [
  { get label() { return tr("Overpair vs underpair (AA vs KK)", "高对 vs 低对（AA vs KK）"); }, hero: ["Ah", "As"], villain: ["Kd", "Kc"] },
  { get label() { return tr("Pair vs overcards (QQ vs AK)", "对子 vs 两高张（QQ vs AK）"); }, hero: ["Qh", "Qs"], villain: ["Ah", "Kd"] },
  { get label() { return tr("Two overs vs two unders (AK vs 76)", "两高 vs 两低（AK vs 76）"); }, hero: ["Ah", "Kd"], villain: ["7d", "6c"] },
  { get label() { return tr("Domination (AK vs AQ)", "压制（AK vs AQ）"); }, hero: ["Ah", "Kd"], villain: ["Ad", "Qc"] },
  { get label() { return tr("Underpair vs overcards (88 vs AK)", "小对 vs 两高（88 vs AK）"); }, hero: ["8h", "8c"], villain: ["Ah", "Kd"] },
  { get label() { return tr("Suited connectors vs overcards (JTs vs AK)", "同花连张 vs 两高（JTs vs AK）"); }, hero: ["Jh", "Th"], villain: ["Ac", "Kd"] },
];

/** 翻前表每行都跑精确枚举（约 1.7M 组合/行），调用方按需异步构建。 */
export function preflopRows(): PreflopRow[] {
  return PREFLOP_MATCHUPS.map((m) => ({
    ...m,
    equity: equityExact([m.hero, m.villain]).equity[0]!,
  }));
}

/** 跟注 EV 公式的例题（速查卡"公式"区）：e × (p + b) − (1 − e) × b。 */
export function evExample(): { p: number; b: number; equity: number; ev: number } {
  const p = 10;
  const b = 5;
  const equity = outsEstimate(9, 47, "two").exact; // 同花听牌 9 outs 翻牌看到河牌
  return { p, b, equity, ev: callEv(equity, p, b) };
}
