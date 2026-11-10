// L4 启发式引擎（PLAN 7.5）：多人底池 / 解库未覆盖局面下的建议。
// 输入：自己的手牌、公共牌、各家估计范围、筹码/底池（SPR）、位置、面对的下注。
// 输出：建议动作 + 简化频率 + 中文理由，固定带 L4/「启发式」标签（approximations）。
// 规则写成数据表 data/coach/heuristics.yaml：命中条件 → 频率/阈值调整 + reasonKey。
// 权益用 @pp/evaluator 的 equityVsRanges（hero 对全部对手范围）。
import type { Observation } from "@pp/engine";
import { equityVsRanges, type Card, type Rng, type WeightedCombo } from "@pp/evaluator";
import { renderReason, type ReasonTable } from "./reasons";
import { spotFromActions } from "./spot";
import { classifyTexture } from "./texture";
import type { ActionStat, SpotStrategy, StrategyActionView } from "./types";

// ── 规则数据表结构（data/coach/heuristics.yaml）─────────────────

/** 规则命中条件（全部给定字段都要满足）。 */
export interface HeuristicCondition {
  /** 面对下注（"bet"）还是无人下注（"none"）；省略/any 不限。 */
  facing?: "bet" | "none" | "any";
  street?: "flop" | "turn" | "river" | "any";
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

export interface HeuristicsConfig {
  defaults: HeuristicDefaults;
  rules: HeuristicRule[];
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
}

export interface HeuristicResult {
  source: "L4";
  /** 建议动作。 */
  suggested: StrategyActionView;
  /** 简化频率视图（ev 全为 null，近似本来就标 L4）。 */
  actions: ActionStat[];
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
  street: "flop" | "turn" | "river";
  nVillains: number;
  position: "ip" | "oop";
  textureTags: Set<string>;
  effStack: number;
}

function condMet(c: HeuristicCondition, f: Features): boolean {
  if (c.facing !== undefined && c.facing !== "any" && c.facing !== f.facing) return false;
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
  const street = board.length === 3 ? "flop" : board.length === 4 ? "turn" : "river";
  const eq = equityVsRanges(hero, villainRanges, board, {
    rng,
    iterations: input.iterations ?? 8000,
  });
  const equity = eq.equity[0]!;
  const maxVillainStack = (input.villainStacks ?? []).reduce((m, s) => Math.max(m, s), heroStack);
  const effStack = Math.min(heroStack, maxVillainStack);
  const spr = pot > 0 ? effStack / pot : effStack;
  const facing: "bet" | "none" = toCall > 0 ? "bet" : "none";
  const neededEquity = toCall > 0 ? toCall / (pot + 2 * toCall) : null;
  const mdf = toCall > 0 ? pot / (pot + toCall) : null;
  const tex = classifyTexture(board);
  const f: Features = {
    equity,
    neededEquity,
    mdf,
    spr,
    facing,
    street,
    nVillains: villainRanges.length,
    position,
    textureTags: new Set(tex.tags),
    effStack,
  };

  // 1) 命中规则（按表内顺序）
  const fired = config.rules.filter((r) => condMet(r.when, f));

  // 2) 阈值偏移（在生成基准频率之前全部应用）
  const d = { ...config.defaults };
  let valueEquity = d.valueEquity;
  for (const r of fired) valueEquity += r.effect.valueThresholdDelta ?? 0;

  // 3) 基准频率
  const freqs = new Map<string, number>();
  if (facing === "none") {
    const size = tex.dry ? d.betSizeDry : d.betSizeWet;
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
  return {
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
}
