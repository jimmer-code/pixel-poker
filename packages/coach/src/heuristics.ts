// L4 启发式引擎（PLAN 7.5）：多人底池 / 解库未覆盖局面下的建议。
// 输入：自己的手牌、公共牌、各家估计范围、筹码/底池（SPR）、位置、面对的下注。
// 输出：建议动作 + 简化频率 + 中文理由，固定带 L4/「启发式」标签（approximations）。
// 规则写成数据表 data/coach/heuristics.yaml：命中条件 → 频率/阈值调整 + reasonKey。
// 权益用 @pp/evaluator 的 equityVsRanges（hero 对全部对手范围）。
import type { Observation } from "@pp/engine";
import {
  equityVsRanges,
  handClassOf,
  parseRange,
  type Card,
  type HandClass,
  type Rng,
  type WeightedCombo,
} from "@pp/evaluator";
import type { StrategyAction } from "@pp/solver";
import { getPreflopTable, positionOf, type Position6, type PreflopSpot } from "@pp/strategy";
import { renderReason, type ReasonTable } from "./reasons";
import { spotFromActions } from "./spot";
import { classifyTexture } from "./texture";
import type { ActionStat, SpotStrategy, StrategyActionView } from "./types";

// ── 规则数据表结构（data/coach/heuristics.yaml）─────────────────

/** 规则命中条件（全部给定字段都要满足）。 */
export interface HeuristicCondition {
  /** 面对下注（"bet"）还是无人下注（"none"）；省略/any 不限。 */
  facing?: "bet" | "none" | "any";
  street?: "preflop" | "flop" | "turn" | "river" | "any";
  villainsAtLeast?: number;
  villainsAtMost?: number;
  sprBelow?: number;
  sprAtLeast?: number;
  equityBelow?: number;
  equityAtLeast?: number;
  position?: "ip" | "oop" | "any";
  /** 牌面纹理标签（"dry" | "wet" | "paired" | "monotone" | "connected" | "ace-high"…）。 */
  texture?: string;
  /** hero 权益 ≥ 底池赔率所需胜率（仅 facing bet 时有意义）。 */
  potOddsOK?: boolean;
  /** equity − neededEquity < 该余量（负数表示差得不够）。 */
  potOddsMarginBelow?: number;
  /** equity − neededEquity ≥ 该余量（配合 Below 圈定区间，如 [-0.05, 0)）。 */
  potOddsMarginAtLeast?: number;
  /** 翻前本街 bet/raise 事件数（开池=1、3bet=2、4bet=3、5bet=4…）。 */
  raisesAtLeast?: number;
  raisesAtMost?: number;
  /** hero 本街还没有主动行动过（盲注不算投入）。 */
  heroCold?: boolean;
  /** hero 类别在翻前继续集里（call 或 aggro 任一）。 */
  inContinue?: boolean;
  /** hero 类别在继续集的「跟注侧」。 */
  continueCall?: boolean;
  /** hero 类别在继续集的「加注/全下侧」。 */
  continueAggro?: boolean;
}

/** 规则效果：调阈值（先算）→ 调频率（后算）→ 建议 + 理由。 */
export interface HeuristicEffect {
  /** 价值下注权益阈值偏移（如多人底池 +0.08）。 */
  valueThresholdDelta?: number;
  /** 先清空全部频率（兜底/紧急规则用，避免之前规则设的频率残留）。 */
  reset?: boolean;
  /** 直接设置某动作频率，键为动作标签："fold"|"check"|"call"|"raise"|"allin"|"bet:0.33"。 */
  setFreq?: Record<string, number>;
  /** 频率加增量（可负）。 */
  addFreq?: Record<string, number>;
  /** 频率乘系数。 */
  multiplyFreq?: Record<string, number>;
  /** 显式建议动作（动作标签）。 */
  suggest?: string;
  /** reasons.zh.yaml 的模板键，命中即记入理由。 */
  reason?: string;
}

export interface HeuristicRule {
  id: string;
  /** 规则的中文注释（设计用，不进输出）。 */
  note?: string;
  when: HeuristicCondition;
  effect: HeuristicEffect;
}

/** heuristics.yaml 的 defaults 段：可调阈值初值。 */
export interface HeuristicDefaults {
  /** 无人下注时建议价值下注的最低权益。 */
  valueEquity: number;
  /** 面对下注时建议加注的最低权益。 */
  raiseEquity: number;
  /** 权益低于该值才允许诈唬下注。 */
  bluffEquityBelow: number;
  /** 跟注所需的安全余量：equity ≥ neededEquity + callMargin 才高频跟。 */
  callMargin: number;
  /** 低 SPR 阈值（sprBelow 用，规则里也写了具体值）。 */
  lowSpr: number;
  /** 无人下注时的建议尺度（干燥面 / 湿润面，底池比例）。 */
  betSizeDry: number;
  betSizeWet: number;
}

/** heuristics.yaml 的 preflop 段：翻前收紧参数（T-31）。 */
export interface PreflopHeuristics {
  /** 冷对 3bet 继续集：vs-3bet 表中 call ≥ 该频率的类别按「跟注继续」收（比单挑更紧）。 */
  cold3betCallFreqAtLeast?: number;
  /** 冷对 3bet：raise+allin ≥ 该频率的类别按「加注继续」收。 */
  cold3betAggroFreqAtLeast?: number;
  /** 面对 4bet+：同法但更紧。 */
  cold4betCallFreqAtLeast?: number;
  cold4betAggroFreqAtLeast?: number;
  /** 位置表缺失时的兜底继续集（类别表达式，全按跟注收）。 */
  fallbackVs3betCall?: string;
  fallbackVs3betAggro?: string;
  /** 面对 4bet 兜底继续集（全按全下收；不冷跟）。 */
  fallbackVs4betAggro?: string;
  /** 面对 5bet+ 唯一允许的继续集（按全下收）。 */
  vs5betClasses?: string;
}

export interface HeuristicsConfig {
  defaults: HeuristicDefaults;
  rules: HeuristicRule[];
  preflop?: PreflopHeuristics;
}

// ── 输入 / 输出 ───────────────────────────────────────────────

export interface HeuristicInput {
  /** hero 底牌。 */
  hero: [Card, Card];
  /** 公共牌 3–5 张。 */
  board: Card[];
  /** 各家对手的估计范围（WeightedCombo 列表，顺序即对手顺序）。 */
  villainRanges: WeightedCombo[][];
  /** 决策点底池（整数筹码）。 */
  pot: number;
  /** hero 剩余筹码；有效筹码 = min(hero, 对手最大筹码)。 */
  heroStack: number;
  /** 各对手剩余筹码（可选；缺省认为都盖得过 hero）。 */
  villainStacks?: number[];
  /** 需要跟注的下注额；0 = 无人下注。 */
  toCall: number;
  bigBlind: number;
  /** hero 是否有位置。 */
  position: "ip" | "oop";
  /** 权益计算的随机源（equityVsRanges 蒙特卡洛用；小空间会自动精确枚举）。 */
  rng: Rng;
  /** 蒙特卡洛迭代数（默认 8000）。 */
  iterations?: number;
  /** 翻前上下文（board=[] 时由 heuristicInputFromObservation 填；直接构造可省略）。 */
  preflop?: {
    /** 本街 bet/raise 事件数（开池=1、3bet=2、4bet=3、5bet=4…）。 */
    raises: number;
    /** hero 本街还没有主动行动过（无 action 事件；盲注不算投入）。 */
    heroCold: boolean;
    /** hero / 最后加注者的 6max 位置（人数不在 2..6 时缺省 → 走兜底继续集）。 */
    heroPos?: Position6;
    lastRaiserPos?: Position6;
  };
}

export interface HeuristicResult {
  source: "L4";
  /** 建议动作。 */
  suggested: StrategyActionView;
  /** 简化频率视图（ev 全为 null，近似本来就标 L4）。 */
  actions: ActionStat[];
  /** 归一化后的动作标签频率（"fold"/"check"/"call"/"raise"/"allin"/"bet:<pct>"）；校准/测试用。 */
  freqs: Record<string, number>;
  /** 命中规则的渲染理由 + 固定的启发式声明。 */
  reasons: string[];
  /** 命中的规则 id（按表内顺序）。 */
  firedRules: string[];
  /** hero 对各范围的权益 0..1。 */
  equity: number;
  spr: number;
}

// ── 引擎 ─────────────────────────────────────────────────────

interface Features {
  equity: number;
  neededEquity: number | null; // toCall/(pot+2·toCall)
  mdf: number | null;          // pot/(pot+toCall)
  spr: number;
  facing: "bet" | "none";
  street: "preflop" | "flop" | "turn" | "river";
  nVillains: number;
  position: "ip" | "oop";
  textureTags: Set<string>;
  effStack: number;
  /** 翻前：本街 bet/raise 事件数。 */
  raises: number;
  /** 翻前：hero 还没主动行动过。 */
  heroCold: boolean;
  /** 翻前继续集命中（call 侧 / aggro 侧）。 */
  continueCall: boolean;
  continueAggro: boolean;
}

function condMet(c: HeuristicCondition, f: Features): boolean {
  if (c.facing !== undefined && c.facing !== "any" && c.facing !== f.facing) return false;
  // 翻前是显式加入：不写 street:preflop 的规则永不命中翻前
  // （翻后规则的 potOdds/texture 条件在翻前没有意义，还会污染理由）。
  if (f.street === "preflop" && c.street !== "preflop") return false;
  if (c.street !== undefined && c.street !== "any" && c.street !== f.street) return false;
  if (c.villainsAtLeast !== undefined && f.nVillains < c.villainsAtLeast) return false;
  if (c.villainsAtMost !== undefined && f.nVillains > c.villainsAtMost) return false;
  if (c.sprBelow !== undefined && !(f.spr < c.sprBelow)) return false;
  if (c.sprAtLeast !== undefined && !(f.spr >= c.sprAtLeast)) return false;
  if (c.equityBelow !== undefined && !(f.equity < c.equityBelow)) return false;
  if (c.equityAtLeast !== undefined && !(f.equity >= c.equityAtLeast)) return false;
  if (c.position !== undefined && c.position !== "any" && c.position !== f.position) return false;
  if (c.texture !== undefined && !f.textureTags.has(c.texture)) return false;
  if (c.potOddsOK !== undefined) {
    const ok = f.neededEquity !== null && f.equity >= f.neededEquity;
    if (ok !== c.potOddsOK) return false;
  }
  if (c.potOddsMarginBelow !== undefined) {
    if (f.neededEquity === null) return false;
    if (!(f.equity - f.neededEquity < c.potOddsMarginBelow)) return false;
  }
  if (c.potOddsMarginAtLeast !== undefined) {
    if (f.neededEquity === null) return false;
    if (!(f.equity - f.neededEquity >= c.potOddsMarginAtLeast)) return false;
  }
  if (c.raisesAtLeast !== undefined && f.raises < c.raisesAtLeast) return false;
  if (c.raisesAtMost !== undefined && f.raises > c.raisesAtMost) return false;
  if (c.heroCold !== undefined && f.heroCold !== c.heroCold) return false;
  if (c.inContinue !== undefined && (f.continueCall || f.continueAggro) !== c.inContinue)
    return false;
  if (c.continueCall !== undefined && f.continueCall !== c.continueCall) return false;
  if (c.continueAggro !== undefined && f.continueAggro !== c.continueAggro) return false;
  return true;
}

/** 动作标签 → StrategyActionView。 */
function viewOf(key: string, pot: number, effStack: number, toCall: number): StrategyActionView {
  if (key.startsWith("bet:")) {
    const potPct = Number(key.slice(4));
    return { kind: "bet", potPct, to: Math.round(pot * potPct) };
  }
  if (key === "allin") {
    return { kind: "allin", to: effStack, potPct: pot > 0 ? effStack / pot : undefined };
  }
  if (key === "raise") {
    // 简化：加注到约 3 倍跟注额（不超过有效筹码）
    const to = Math.min(effStack, toCall > 0 ? toCall * 3 : Math.round(pot * 0.75));
    return { kind: "raise", to, potPct: pot > 0 ? to / pot : undefined };
  }
  return { kind: key as StrategyActionView["kind"] };
}

/** cfg.preflop 缺省值（yaml 可覆盖；冷跟比单挑更紧，参考 PLAN 7.1 的收紧口径）。 */
const PREFLOP_CFG_DEFAULTS: Required<PreflopHeuristics> = {
  cold3betCallFreqAtLeast: 0.75,
  cold3betAggroFreqAtLeast: 0.5,
  cold4betCallFreqAtLeast: 0.75,
  cold4betAggroFreqAtLeast: 0.5,
  fallbackVs3betCall: "TT,JJ,AQs,AKo",
  fallbackVs3betAggro: "QQ+,AKs",
  fallbackVs4betAggro: "QQ+,AKs",
  vs5betClasses: "AA,KK",
};

const classSetCache = new Map<string, Set<HandClass>>();
/** 类别表达式（"TT+,AKs"）→ HandClass 集合。 */
function classSetOf(expr: string): Set<HandClass> {
  let s = classSetCache.get(expr);
  if (!s) {
    s = new Set(parseRange(expr).map((wc) => handClassOf(wc.cards[0], wc.cards[1])));
    classSetCache.set(expr, s);
  }
  return s;
}

/**
 * 翻前「顶端继续集」（T-31）：参考 Leakproof vs-3bet / vs-4bet 表对应位置的
 * 加注/跟注范围，按「冷跟比单挑更紧」收紧：
 * - call ≥ callMin 且跟注主导的类别 → call 侧；
 * - raise+allin ≥ aggroMin 且加注主导的类别 → aggro 侧；
 * - 5bet+ 只允许 vs5betClasses（AA/KK，全下侧）；
 * - 位置表缺失（如 hero=BB 不可能是开池者）→ 兜底继续集。
 */
export function preflopContinueSets(
  pf: NonNullable<HeuristicInput["preflop"]>,
  config: HeuristicsConfig,
): { call: Set<HandClass>; aggro: Set<HandClass> } {
  const pc = { ...PREFLOP_CFG_DEFAULTS, ...(config.preflop ?? {}) };
  const call = new Set<HandClass>();
  const aggro = new Set<HandClass>();
  if (pf.raises >= 4) {
    for (const hc of classSetOf(pc.vs5betClasses)) aggro.add(hc);
    return { call, aggro };
  }
  if (pf.raises < 2) return { call, aggro };
  const is4 = pf.raises >= 3;
  const callMin = is4 ? pc.cold4betCallFreqAtLeast : pc.cold3betCallFreqAtLeast;
  const aggroMin = is4 ? pc.cold4betAggroFreqAtLeast : pc.cold3betAggroFreqAtLeast;
  let table = null;
  if (pf.heroPos && pf.lastRaiserPos) {
    const spot: PreflopSpot = is4
      ? { kind: "vs-4bet", hero: pf.heroPos, fourBettor: pf.lastRaiserPos }
      : { kind: "vs-3bet", hero: pf.heroPos, threeBettor: pf.lastRaiserPos };
    table = getPreflopTable(spot);
  }
  if (table) {
    for (const [hc, f] of Object.entries(table.strategy)) {
      const c = f.call ?? 0;
      const ag = (f.raise ?? 0) + (f.allin ?? 0);
      if (ag >= aggroMin && ag > c) aggro.add(hc as HandClass);
      else if (c >= callMin) call.add(hc as HandClass);
    }
  } else {
    const fb = is4
      ? { call: "", aggro: pc.fallbackVs4betAggro }
      : { call: pc.fallbackVs3betCall, aggro: pc.fallbackVs3betAggro };
    for (const hc of classSetOf(fb.call)) call.add(hc);
    for (const hc of classSetOf(fb.aggro)) aggro.add(hc);
  }
  return { call, aggro };
}

/**
 * L4 启发式建议（PLAN 7.5）。
 * 流程：算特征（equity/SPR/赔率）→ 依序命中规则 → 先应用阈值偏移 →
 * 按阈值生成基准频率 → 应用 setFreq/addFreq/multiplyFreq → 归一化 →
 * 建议 = 最后一个显式 suggest 或频率最高动作。理由 = 命中规则的 reason 渲染 +
 * 「启发式」声明。
 */
export function suggestActionL4(
  input: HeuristicInput,
  config: HeuristicsConfig,
  reasonTable: ReasonTable,
): HeuristicResult {
  const { hero, board, villainRanges, pot, heroStack, toCall, position, rng } = input;
  const street =
    board.length === 3 ? "flop" : board.length === 4 ? "turn" : board.length === 5 ? "river" : "preflop";
  const equity =
    villainRanges.length === 0
      ? 0.5 // 无对手范围数据（如翻前没记录到范围）：取中性权益，不中断
      : equityVsRanges(hero, villainRanges, board, {
          rng,
          iterations: input.iterations ?? 8000,
        }).equity[0]!;
  const maxVillainStack = (input.villainStacks ?? []).reduce((m, s) => Math.max(m, s), heroStack);
  const effStack = Math.min(heroStack, maxVillainStack);
  const spr = pot > 0 ? effStack / pot : effStack;
  const facing: "bet" | "none" = toCall > 0 ? "bet" : "none";
  const neededEquity = toCall > 0 ? toCall / (pot + 2 * toCall) : null;
  const mdf = toCall > 0 ? pot / (pot + toCall) : null;
  const tex = board.length >= 3 ? classifyTexture(board) : null;
  // 翻前继续集（仅 street=preflop 时有意义）
  let continueCall = false;
  let continueAggro = false;
  if (street === "preflop" && input.preflop) {
    const cls = handClassOf(hero[0], hero[1]);
    const sets = preflopContinueSets(input.preflop, config);
    continueCall = sets.call.has(cls);
    continueAggro = sets.aggro.has(cls);
  }
  const f: Features = {
    equity,
    neededEquity,
    mdf,
    spr,
    facing,
    street,
    nVillains: villainRanges.length,
    position,
    textureTags: new Set(tex?.tags ?? []),
    effStack,
    raises: input.preflop?.raises ?? 0,
    heroCold: input.preflop?.heroCold ?? false,
    continueCall,
    continueAggro,
  };

  // 1) 命中规则（按表内顺序）
  const fired = config.rules.filter((r) => condMet(r.when, f));

  // 2) 阈值偏移（在生成基准频率之前全部应用）
  const d = { ...config.defaults };
  let valueEquity = d.valueEquity;
  for (const r of fired) valueEquity += r.effect.valueThresholdDelta ?? 0;

  // 3) 基准频率
  const freqs = new Map<string, number>();
  if (street === "preflop") {
    // 翻前 L4（未覆盖局面）：默认保守——面对下注以弃牌为主，无人下注过牌。
    // 具体收紧线（冷对 3bet+ / 4bet+ / 5bet+ 的顶端继续集）由 yaml 翻前规则给。
    freqs.set(facing === "bet" ? "fold" : "check", 1);
  } else if (facing === "none") {
    const size = tex!.dry ? d.betSizeDry : d.betSizeWet;
    const betKey = `bet:${size}`;
    if (equity >= valueEquity) {
      freqs.set(betKey, 0.65);
      freqs.set("check", 0.35);
    } else if (equity <= d.bluffEquityBelow) {
      freqs.set(betKey, 0.15);
      freqs.set("check", 0.85);
    } else {
      freqs.set("check", 1);
    }
  } else {
    const margin = equity - neededEquity!;
    const callFreq = margin >= d.callMargin ? 0.85 : margin >= 0 ? 0.5 : 0;
    freqs.set("call", callFreq);
    freqs.set("raise", equity >= d.raiseEquity ? 0.25 : 0);
    freqs.set("fold", Math.max(0, 1 - callFreq - (freqs.get("raise") ?? 0)));
  }

  // 4) 频率调整（命中顺序）
  for (const r of fired) {
    const e = r.effect;
    if (e.reset) freqs.clear();
    for (const [k, v] of Object.entries(e.setFreq ?? {})) freqs.set(k, v);
    for (const [k, v] of Object.entries(e.addFreq ?? {})) freqs.set(k, (freqs.get(k) ?? 0) + v);
    for (const [k, v] of Object.entries(e.multiplyFreq ?? {})) {
      if (freqs.has(k)) freqs.set(k, freqs.get(k)! * v);
    }
  }
  // 合法性：面对下注不能过牌（并到跟注）；无人下注时没有跟注/弃牌（并到过牌）。
  const merge = (from: string, to: string): void => {
    const v = freqs.get(from);
    if (v === undefined) return;
    freqs.delete(from);
    freqs.set(to, (freqs.get(to) ?? 0) + v);
  };
  if (facing === "bet") merge("check", "call");
  else {
    merge("call", "check");
    merge("fold", "check");
  }
  // 归一化：清零负值、缩放和为 1
  for (const [k, v] of freqs) if (v <= 0) freqs.delete(k);
  let sum = 0;
  for (const v of freqs.values()) sum += v;
  if (sum <= 0) {
    freqs.set(facing === "bet" ? "fold" : "check", 1);
  } else {
    for (const [k, v] of freqs) freqs.set(k, v / sum);
  }

  // 5) 建议与理由
  let suggestKey: string | null = null;
  for (const r of fired) if (r.effect.suggest) suggestKey = r.effect.suggest;
  if (suggestKey === null || !freqs.has(suggestKey)) {
    suggestKey = null;
    let best = -1;
    for (const [k, v] of freqs) {
      if (v > best) {
        best = v;
        suggestKey = k;
      }
    }
  }
  const params: Record<string, string | number> = {
    equity: Math.round(equity * 100),
    spr: Math.round(spr * 10) / 10,
    call: toCall,
    pot,
    need: neededEquity !== null ? Math.round(neededEquity * 100) : 0,
    mdf: mdf !== null ? Math.round(mdf * 100) : 0,
  };
  const reasons: string[] = [];
  for (const r of fired) {
    if (r.effect.reason) reasons.push(renderReason(r.effect.reason, params, reasonTable));
  }
  reasons.push(renderReason("heuristic.l4", params, reasonTable));

  const actions: ActionStat[] = [...freqs.entries()].map(([k, fq]) => ({
    action: viewOf(k, pot, effStack, toCall),
    freq: fq,
    ev: null,
  }));
  return {
    source: "L4",
    suggested: viewOf(suggestKey!, pot, effStack, toCall),
    actions,
    freqs: Object.fromEntries(freqs),
    reasons,
    firedRules: fired.map((r) => r.id),
    equity,
    spr,
  };
}

/** HeuristicResult → SpotStrategy（source L4，approximations 含「启发式」）。 */
export function heuristicSpot(res: HeuristicResult, ctx: { pot: number; bigBlind: number }): SpotStrategy {
  return spotFromActions("L4", res.actions, ctx, { approximations: ["启发式"] });
}

// ── 解库校准辅助（scripts/bench/calibrate-heuristics.mts 用）─────

/** L4 动作标签 → 6 桶归类（对比/L1 距离用）；"bet:<pct>" 归 "bet"。 */
export function actionBucketOf(label: string): string {
  return label.startsWith("bet:") ? "bet" : label;
}

/**
 * L4 动作标签 → 解库节点动作下标。
 * - fold/check/call：同 kind 第一个；
 * - bet:<pct>：kind=bet 中 amount/pot 与 pct 最接近的；
 * - raise：kind=raise 中 amount 与 toCall*3 最接近的（未给 toCall 取第一个）；
 * - allin：kind=allin；缺省时退到「加到最多」的 raise/bet（近似全下）；
 * 找不到任何可映射动作返回 -1。
 */
export function solverActionIndexForLabel(
  label: string,
  actions: readonly StrategyAction[],
  pot: number,
  toCall = 0,
): number {
  const idxOf = (kind: string) => actions.findIndex((a) => a.kind === kind);
  if (label.startsWith("bet:")) {
    const pct = Number(label.slice(4));
    let best = -1;
    let bestD = Infinity;
    actions.forEach((a, i) => {
      if (a.kind !== "bet" || a.amount === undefined) return;
      const d = Math.abs(pot > 0 ? a.amount / pot - pct : a.amount - pct);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }
  if (label === "raise") {
    let best = -1;
    let bestD = Infinity;
    const target = toCall > 0 ? toCall * 3 : 0;
    actions.forEach((a, i) => {
      if (a.kind !== "raise" || a.amount === undefined) return;
      const d = Math.abs(a.amount - target);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best >= 0) return best;
    // 没有 raise 动作时按全下/最大下注近似
    return solverActionIndexForLabel("allin", actions, pot, toCall);
  }
  if (label === "allin") {
    const i = idxOf("allin");
    if (i >= 0) return i;
    let best = -1;
    let bestAmt = -1;
    actions.forEach((a, j) => {
      if ((a.kind === "bet" || a.kind === "raise") && (a.amount ?? -1) > bestAmt) {
        bestAmt = a.amount!;
        best = j;
      }
    });
    return best;
  }
  return idxOf(label);
}

/**
 * 「照 L4 频率打」在该解库决策节点的期望 EV（筹码）：
 * Σ L4freq[label] × solverEV[映射动作]；映射不到的频率按节点最差动作 EV 计
 * （保守，不会高估 L4）。全部频率都映射不到时返回 null。
 */
export function evUnderL4(
  freqs: ReadonlyMap<string, number>,
  actions: readonly StrategyAction[],
  evs: readonly number[],
  pot: number,
  toCall = 0,
): number | null {
  let minEv = Infinity;
  for (const e of evs) if (e < minEv) minEv = e;
  let ev = 0;
  let mass = 0;
  for (const [label, f] of freqs) {
    if (f <= 0) continue;
    mass += f;
    const i = solverActionIndexForLabel(label, actions, pot, toCall);
    ev += f * (i >= 0 && evs[i] !== undefined ? evs[i]! : minEv);
  }
  return mass > 0 && minEv !== Infinity ? ev : null;
}

/** 解库节点某组合的「照 L4 打」EV 损失（筹码）= solverMixedEV − evUnderL4。 */
export function evLossVsSolution(
  freqs: ReadonlyMap<string, number>,
  actions: readonly StrategyAction[],
  evs: readonly number[],
  solverMixedEv: number,
  pot: number,
  toCall = 0,
): number | null {
  const l4ev = evUnderL4(freqs, actions, evs, pot, toCall);
  return l4ev === null ? null : solverMixedEv - l4ev;
}

/**
 * 从 Observation 组装 HeuristicInput（各对手范围由调用方给出，顺序按座位号）。
 * toCall 取 obs.legal.callAmount；effStack 由引擎内部 min(hero, 对手最大筹码） 处理。
 */
export function heuristicInputFromObservation(
  obs: Observation,
  villainRanges: Map<number, WeightedCombo[]> | Record<number, WeightedCombo[]>,
  rng: Rng,
  opts: { iterations?: number } = {},
): HeuristicInput {
  if (!obs.holeCards) throw new Error("heuristicInputFromObservation: no hole cards");
  const heroSeat = obs.seats.find((s) => s.seat === obs.seat);
  if (!heroSeat) throw new Error("heuristicInputFromObservation: hero seat not found");
  const getRange = (seat: number): WeightedCombo[] | undefined =>
    villainRanges instanceof Map ? villainRanges.get(seat) : villainRanges[seat];
  const villains = obs.seats
    .filter((s) => s.inHand && !s.folded && s.seat !== obs.seat)
    .sort((a, b) => a.seat - b.seat);
  const ranges: WeightedCombo[][] = [];
  const stacks: number[] = [];
  for (const v of villains) {
    const r = getRange(v.seat);
    if (r) {
      ranges.push(r);
      stacks.push(v.stack);
    }
  }
  // 位置：翻后从按钮左侧第一家开始顺时针行动，按钮位（dist=0）最后行动
  const live = obs.seats.filter((s) => s.inHand && !s.folded).map((s) => s.seat);
  const modulus = Math.max(...live, obs.button) + 1;
  const order = (s: number): number => {
    const d = (s - obs.button + modulus) % modulus;
    return d === 0 ? modulus : d;
  };
  const lastToAct = live.reduce((a, b) => (order(b) > order(a) ? b : a));
  const out: HeuristicInput = {
    hero: obs.holeCards,
    board: obs.board,
    villainRanges: ranges,
    pot: obs.pot,
    heroStack: heroSeat.stack,
    villainStacks: stacks,
    toCall: obs.legal?.callAmount ?? 0,
    bigBlind: obs.bigBlind,
    position: obs.seat === lastToAct ? "ip" : "oop",
    rng,
    iterations: opts.iterations,
  };
  // 翻前上下文：加注次数、hero 是否冷跟、位置（供 pf 规则与继续集用）
  if (obs.street === "preflop") {
    const acts = obs.events.filter(
      (e): e is Extract<typeof e, { type: "action" }> =>
        e.type === "action" && e.street === "preflop",
    );
    const raiseActs = acts.filter((e) => e.action.type === "bet" || e.action.type === "raise");
    const lastRaiser = raiseActs.length ? raiseActs[raiseActs.length - 1]!.seat : null;
    let heroPos: Position6 | undefined;
    let lastRaiserPos: Position6 | undefined;
    const start = obs.events.find((e) => e.type === "hand-start");
    if (start && start.type === "hand-start") {
      const active = start.seats.map((s) => s.seat);
      try {
        heroPos = positionOf(obs.seat, obs.button, active);
        if (lastRaiser !== null) lastRaiserPos = positionOf(lastRaiser, obs.button, active);
      } catch {
        /* 人数不在 2..6：位置缺失，继续集走兜底范围 */
      }
    }
    out.preflop = {
      raises: raiseActs.length,
      heroCold: !acts.some((e) => e.seat === obs.seat),
      ...(heroPos !== undefined ? { heroPos } : {}),
      ...(lastRaiserPos !== undefined ? { lastRaiserPos } : {}),
    };
  }
  return out;
}
