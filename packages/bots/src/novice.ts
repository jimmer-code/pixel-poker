// 新手 Bot（PLAN 6.4「手牌强度 + 随机」）：分档的起手牌强度 + 翻后成牌/听牌粗分决定动作。
// 低水平特征（PLAN 6.4.1）：下注尺度跟牌力走（强大弱小）、思考时间泄露牌力（轻松弃牌快、
// 边缘决策慢）、几乎不做过牌加注、喜欢跟注。同一局面倾向一致，随机只用于相近选项间抖动。
// 只看 Observation：自己的底牌、公共牌、公开行动历史、各家下注与合法动作。
import {
  describeHand,
  handClassOf,
  rankIndex,
  type Card,
  type HandCategory,
  type Rng,
} from "@pp/evaluator";
import type { Action, LegalActions, Observation, Street } from "@pp/engine";
import { tr } from "@pp/i18n";
import type { Bot, BotDecision } from "./types";

// ---------- 配置 ----------

export type Tier = "premium" | "strong" | "playable" | "marginal" | "trash";
type Strength = "monster" | "strong" | "medium" | "weak" | "air";
/** tell 尺度的反尺度映射：强牌小注、诈唬大注（中等牌保持原尺度） */
const REVERSE_SIZING: Record<Strength, Strength> = {
  monster: "air",
  strong: "weak",
  medium: "medium",
  weak: "strong",
  air: "monster",
};

interface TierProbs {
  raise: number;
  call: number; // fold = 1 - raise - call；可过牌时 check 取代 fold
}

export interface NoviceConfig {
  preflop: {
    /** 无人加注（含有人溜入）时各档的 raise/call 概率 */
    open: Record<Tier, TierProbs>;
    /** 面对恰好一次加注时各档的 3bet/call 概率 */
    vsRaise: Record<Tier, TierProbs>;
    /** 面对两次及以上加注（3bet 底池）时各档的 4bet/call 概率 */
    vs3bet: Record<Tier, TierProbs>;
    /** 每个已入池 limper 给 call 概率的加成 */
    limpBonusPerLimp: number;
    /** 开池加注尺度（加到多少个 bb；premium 额外 +1bb；每个 limper 再 +1bb） */
    openSizeBb: number;
    /** 3bet/4bet 尺度 = 当前最高下注 × 倍数 */
    reraiseMult: number;
    /** callAmount 超过这么多 bb 算「大加注」，弱档 call 概率打折 */
    bigRaiseBb: number;
    bigRaiseCallFactor: number;
  };
  postflop: {
    /** 没人下注时各强度主动下注概率（否则过牌） */
    betProb: Record<Strength, number>;
    /**
     * 翻牌圈 c-bet 加成：自己是翻前最后加注者、前面没人下注时，各强度下注概率额外加这么多。
     * 被动角色照样会持续下注，只是比老手低（T-40：新手 c-bet 30–45%）。
     */
    cbetBoost: number;
    /** 面对下注时各强度的 raise/call 概率（fold 为剩余） */
    facingBet: Record<Strength, TierProbs>;
    /** 本街先过过牌、又面对下注时 raise 概率的上限：新手几乎不做过牌加注 */
    checkRaiseFactor: number;
    /** callAmount >= pot × 此值算大注：弱档 call 概率打折 */
    bigBetPot: number;
    bigBetCallFactor: number;
    /** 听牌加成：大同花/顺子听牌让 call 概率增加 */
    drawCallBonus: number;
    /** 下注尺度破绽：下注额 = 底池 × 倍率，强牌大注、弱牌小注 */
    sizing: Record<Strength, number>;
    /** 反尺度概率：约这么多比例的注故意反着打（强牌小注、诈唬大注），把破绽打散 */
    reverseSizingProb: number;
    /** 河牌纯空气跟注上限：新手再爱跟也不会拿空气抓大注（T-40：≤8%） */
    riverAirCallCap: number;
    /**
     * 河牌价值下注系数：新手怕被反超，河牌拿着强牌也经常过牌（错过价值）。
     * 这是「新手漏洞要付钱」的一部分：少拿价值就是输。
     */
    riverBetFactor: number;
    /** 加注尺度 = 当前最高下注 × 倍数 */
    raiseMult: number;
  };
  think: {
    /** 轻松决定（弃垃圾牌、推坚果） */
    fastMs: number;
    /** 普通决定 */
    baseMs: number;
    /** 边缘决定（泄露牌力的慢思考） */
    slowMs: number;
    jitterMs: number;
  };
}

export const DEFAULT_NOVICE_CONFIG: NoviceConfig = {
  preflop: {
    open: {
      premium: { raise: 0.95, call: 0.05 },
      strong: { raise: 0.72, call: 0.28 },
      // 2026-11-15 试玩：溜入过多（71% 的手有人溜入）让新手桌练不到开池/3bet 主线，开池多加注、少溜入
      playable: { raise: 0.45, call: 0.45 },
      marginal: { raise: 0.22, call: 0.26 },
      trash: { raise: 0.03, call: 0.06 },
    },
    vsRaise: {
      premium: { raise: 0.6, call: 0.4 },
      strong: { raise: 0.08, call: 0.72 },
      playable: { raise: 0.02, call: 0.62 },
      marginal: { raise: 0.01, call: 0.34 },
      trash: { raise: 0.0, call: 0.03 },
    },
    vs3bet: {
      premium: { raise: 0.55, call: 0.45 },
      // 新手漏洞：面对 3bet 舍不得弃，宽牌也跟（T-40 问题 1：让漏洞付钱）
      strong: { raise: 0.05, call: 0.5 },
      playable: { raise: 0.0, call: 0.25 },
      marginal: { raise: 0.0, call: 0.12 },
      trash: { raise: 0.0, call: 0.04 },
    },
    limpBonusPerLimp: 0.06,
    openSizeBb: 3,
    reraiseMult: 2.6,
    bigRaiseBb: 6,
    bigRaiseCallFactor: 0.45,
  },
  postflop: {
    betProb: { monster: 0.85, strong: 0.75, medium: 0.15, weak: 0.07, air: 0.04 },
    cbetBoost: 0.12, // 被动新手也做 c-bet，但目标只有 30–45%
    facingBet: {
      monster: { raise: 0.5, call: 0.5 },
      strong: { raise: 0.08, call: 0.85 },
      // 漏洞（T-40 问题 1）：中等/弱牌面对下注都舍不得弃，跟到底 → 支付对手的价值下注
      medium: { raise: 0.03, call: 0.9 },
      weak: { raise: 0.02, call: 0.85 },
      air: { raise: 0.03, call: 0.35 },
    },
    checkRaiseFactor: 0.03,
    bigBetPot: 0.9,
    // 新手的主要漏洞：中等牌面对大注也舍不得弃（试玩里新手盈利过高，这里让漏洞更真实）
    bigBetCallFactor: 0.62,
    drawCallBonus: 0.18,
    sizing: { monster: 0.95, strong: 0.65, medium: 0.45, weak: 0.3, air: 0.25 },
    reverseSizingProb: 0.2,
    riverAirCallCap: 0.03,
    // 漏洞（T-40 问题 1）：河牌怕被反超，错过大半价值下注
    riverBetFactor: 0.5,
    raiseMult: 2.5,
  },
  think: { fastMs: 400, baseMs: 1100, slowMs: 2300, jitterMs: 350 },
};

/** 逐档深合并：Partial 里只写要改的档位/字段，其余保留默认值。接口兼容：传整层对象也行 */
function deepMerge<T>(base: T, over: unknown): T {
  if (over === undefined) return base;
  if (
    typeof base === "object" &&
    base !== null &&
    !Array.isArray(base) &&
    typeof over === "object" &&
    over !== null &&
    !Array.isArray(over)
  ) {
    const out = { ...(base as Record<string, unknown>) };
    for (const k of Object.keys(over)) {
      out[k] = deepMerge((base as Record<string, unknown>)[k], (over as Record<string, unknown>)[k]);
    }
    return out as T;
  }
  return over as T;
}

function mergeConfig(base: NoviceConfig, over?: Partial<NoviceConfig>): NoviceConfig {
  if (!over) return base;
  return deepMerge(base, over);
}

// ---------- 起手牌分档 ----------

/** 起手牌 → 五档。规则型分类：新手对同花、连张、A 高牌都偏爱。 */
export function preflopTier(hole: [Card, Card]): Tier {
  const hc = handClassOf(hole[0], hole[1]); // "AA" | "AKs" | "AKo"
  if (hc.length === 2) {
    const r = hc[0]!;
    if ("AKQ".includes(r)) return "premium"; // AA KK QQ
    if ("JT9".includes(r)) return "strong"; // JJ TT 99
    return "playable"; // 88–22：新手不舍得好对子
  }
  const hi = hc[0]!;
  const lo = hc[1]!;
  const suited = hc[2] === "s";
  const hiI = rankIndex((hi + "c") as Card); // 0..12，越大越大
  const loI = rankIndex((lo + "c") as Card);
  if (hi === "A" && lo === "K") return "premium"; // AK
  if (suited) {
    if (hi === "A" && "QJT".includes(lo)) return "strong"; // AQs AJs ATs
    if (hi === "K" && lo === "Q") return "strong"; // KQs
    if (hi === "A") return "playable"; // 所有同花 A
    if (hiI >= 8 && loI >= 8) return "playable"; // 两张 broadway 同花（KTs+）
    if (hiI - loI === 1 && loI >= 3) return "playable"; // 同花连张 54s+
    return "marginal"; // 其余同花新手都愿意看看
  }
  if (hi === "A" && loI >= 8) return "playable"; // ATo+
  if (hiI >= 8 && loI >= 8) return "playable"; // 两张 broadway 不同花
  const gap = hiI - loI;
  if (hi === "A") return "marginal"; // 其余不同花 A
  if (gap <= 2 && loI >= 3) return "marginal"; // 不同花连张/隔一张 54o+
  if (hi === "K" && loI >= 6) return "marginal"; // K8o+
  if (hiI >= 8 && loI >= 6) return "marginal"; // Q8o+ J8o+ T8o+ 类
  return "trash";
}

// ---------- 翻后强度 ----------

interface Postflop {
  strength: Strength;
  /** 听牌等级：2=大听牌（同花听/两头顺/组合），1=小听牌（卡顺），0=无 */
  draw: 0 | 1 | 2;
}

/** 顺子听牌：在 hole+board 的点数集合里，某个 5 连窗口恰好缺 1 个点数 → 该点数是 outs */
function straightOuts(ranks: Set<number>): number {
  const windows: number[][] = [];
  for (let top = 4; top <= 12; top++) windows.push([top - 4, top - 3, top - 2, top - 1, top]);
  windows.push([12, 0, 1, 2, 3]); // 轮子 A-5
  const outs = new Set<number>();
  for (const w of windows) {
    const missing = w.filter((r) => !ranks.has(r));
    if (missing.length === 1) outs.add(missing[0]!);
  }
  return outs.size;
}

/** 出现次数 >= n 的最高点数（无则 null） */
function rankOfCount(cards: Card[], n: number): number | null {
  const hits = ranksOfCount(cards, n);
  return hits.length > 0 ? Math.max(...hits) : null;
}

/** 出现次数 >= n 的全部点数，降序 */
function ranksOfCount(cards: Card[], n: number): number[] {
  const cnt = new Map<number, number>();
  for (const c of cards) {
    const r = rankIndex(c);
    cnt.set(r, (cnt.get(r) ?? 0) + 1);
  }
  return [...cnt.entries()].filter(([, v]) => v >= n).map(([k]) => k).sort((a, b) => b - a);
}

function analyze(hole: [Card, Card], board: Card[]): Postflop {
  const all = [...hole, ...board];
  const ev = describeHand(all);
  const used = hole.filter((c) => ev.best5.includes(c)).length;
  const cat: HandCategory = ev.category;

  let strength: Strength;
  if (cat === "straight-flush" || cat === "quads") {
    strength = "monster"; // 坚果级：绝不弃牌
  } else if (cat === "full-house") {
    strength = used >= 1 ? "monster" : "medium"; // 牌面自成葫芦只能算中等
  } else if (cat === "flush" || cat === "straight") {
    strength = used >= 1 ? "monster" : "medium"; // 牌面成的顺/花，新手也当中等打
  } else if (cat === "trips") {
    // 手里有那张三条 = 真三条；牌面三条、自己只贡献踢脚 → 中等
    const tripsRank = rankOfCount(all, 3);
    strength = tripsRank !== null && hole.some((c) => rankIndex(c) === tripsRank) ? "strong" : "medium";
  } else if (cat === "two-pair") {
    // 有任意一个洞牌参与成对 → 强；两对都在牌面上 → 中等
    const pairRanks = ranksOfCount(all, 2);
    strength = hole.some((c) => pairRanks.includes(rankIndex(c))) ? "strong" : "medium";
  } else if (cat === "pair") {
    strength = pairStrength(hole, board, used);
  } else {
    strength = "air";
  }

  // 听牌（已成怪物牌也算听牌，但不影响结论）
  const suitCnt = [0, 0, 0, 0];
  for (const c of all) suitCnt["cdhs".indexOf(c[1]!)]!++;
  const holeSuits = new Set(hole.map((c) => "cdhs".indexOf(c[1]!)));
  const flushDraw = [...holeSuits].some((s) => suitCnt[s] === 4);
  const ranks = new Set(all.map(rankIndex));
  const sOuts = straightOuts(ranks);
  let draw: 0 | 1 | 2 = 0;
  // 河牌（5 张公共牌）没有后续牌，不算听牌：避免「幽灵听牌」把高牌升级去抓诈
  if (board.length < 5) {
    if (flushDraw || sOuts >= 7) draw = 2;
    else if (sOuts >= 4) draw = 1;
  }

  // 听牌升级：新手高估听牌
  if (strength === "air" && draw === 2) strength = "medium";
  else if (strength === "air" && draw === 1) strength = "weak";
  else if (strength === "weak" && draw === 2) strength = "medium";

  return { strength, draw };
}

function pairStrength(hole: [Card, Card], board: Card[], used: number): Strength {
  const boardRanks = board.map(rankIndex).sort((a, b) => b - a);
  const h0 = rankIndex(hole[0]);
  const h1 = rankIndex(hole[1]);
  if (h0 === h1) {
    // 口袋对：比顶张大 = 超对
    if (h0 > boardRanks[0]!) return "strong";
    if (h0 >= boardRanks[1]!) return "medium";
    return "weak";
  }
  if (used === 0) return "weak"; // 牌面上的对子，自己只是高牌
  const boardSet = new Set(boardRanks);
  const hit = [h0, h1].find((r) => boardSet.has(r));
  if (hit === undefined) return "weak"; // 对子在牌面上，洞牌只做踢脚
  const kick = h0 === hit ? h1 : h0;
  if (hit === boardRanks[0]) return kick >= 9 ? "strong" : "medium"; // 顶对，踢脚 J+ 算强
  if (hit >= (boardRanks[1] ?? 0)) return "medium"; // 中对
  return "weak"; // 底对
}

// ---------- 决策 ----------

function pick(rng: Rng, items: [string, number][]): string {
  let total = 0;
  for (const [, w] of items) total += w;
  let x = rng.next() * total;
  for (const [k, w] of items) {
    x -= w;
    if (x <= 0) return k;
  }
  return items[items.length - 1]![0];
}

function maxCommitted(obs: Observation): number {
  let m = 0;
  for (const s of obs.seats) m = Math.max(m, s.committedThisStreet);
  return m;
}

function toAmount(la: LegalActions, want: number): number {
  const br = la.betRange!;
  return Math.max(br.min, Math.min(br.max, Math.round(want)));
}

interface Ctx {
  street: Street;
  callAmount: number;
  facingBet: boolean;
  canCheck: boolean;
  preflopRaises: number;
  limpers: number;
  checkedEarlier: boolean;
  pot: number;
  bb: number;
  /** 自己是否是翻前最后加注者（c-bet 机会判断，纯公开信息） */
  isPfr: boolean;
}

function makeCtx(obs: Observation): Ctx {
  let preflopRaises = 0;
  let limpers = 0;
  let checkedEarlier = false;
  let preflopAggressor = -1;
  for (const e of obs.events) {
    if (e.type !== "action") continue;
    if (e.street === "preflop") {
      if (e.action.type === "raise" || e.action.type === "bet") {
        preflopRaises++;
        preflopAggressor = e.seat;
      } else if (e.action.type === "call" && e.seat !== obs.seat && preflopRaises === 0) limpers++;
    } else if (e.street === obs.street && e.seat === obs.seat && e.action.type === "check") {
      checkedEarlier = true;
    }
  }
  const la = obs.legal!;
  return {
    street: obs.street,
    callAmount: la.callAmount,
    facingBet: la.callAmount > 0,
    canCheck: la.canCheck,
    preflopRaises,
    limpers,
    checkedEarlier,
    pot: obs.pot,
    bb: obs.bigBlind,
    isPfr: preflopAggressor === obs.seat,
  };
}

/** 决定动作种类："fold"|"check"|"call"|"bet"|"raise"；同时给出难度（泄露思考时间） */
function chooseAction(
  obs: Observation,
  cfg: NoviceConfig,
  rng: Rng,
): { kind: string; strength: Strength | Tier; hard: boolean } {
  const ctx = makeCtx(obs);
  const hole = obs.holeCards!;
  if (obs.street === "preflop") {
    const tier = preflopTier(hole);
    const p = ctx.preflopRaises === 0 ? cfg.preflop.open[tier]
      : ctx.preflopRaises === 1 ? cfg.preflop.vsRaise[tier]
      : cfg.preflop.vs3bet[tier];
    const limpBonus = ctx.preflopRaises === 0 ? cfg.preflop.limpBonusPerLimp * ctx.limpers : 0;
    // 大加注折扣：弱档跟注概率打折
    const bigPenalty =
      ctx.facingBet && ctx.callAmount > cfg.preflop.bigRaiseBb * ctx.bb && tier !== "premium" && tier !== "strong"
        ? cfg.preflop.bigRaiseCallFactor
        : 1;
    const raise = p.raise;
    const call = Math.min(0.95, p.call * bigPenalty + limpBonus);
    const fold = Math.max(0, 1 - raise - call);
    const kind = !ctx.facingBet && ctx.canCheck
      ? pick(rng, [
          ["raise", raise],
          ["check", Math.min(1, call + fold)],
        ])
      : pick(rng, [
          ["raise", raise],
          ["call", call],
          ["fold", fold],
        ]);
    const hard =
      (tier === "playable" || tier === "marginal") && (ctx.facingBet || ctx.limpers > 0);
    return { kind, strength: tier, hard };
  }

  const pf = analyze(hole, obs.board);
  const { strength } = pf;
  const f = cfg.postflop.facingBet[strength];
  let raise = f.raise;
  let call = f.call;
  // 大注弃牌：弱的更不敢跟
  if (ctx.facingBet && ctx.callAmount >= cfg.postflop.bigBetPot * ctx.pot && strength !== "monster") {
    call *= cfg.postflop.bigBetCallFactor;
    raise *= cfg.postflop.bigBetCallFactor;
  }
  // 听牌加成：新手爱追听牌
  // 河牌没有后续牌，不再有听牌加成（否则高牌会因「幽灵听牌」大量抓诈）
  if (pf.draw > 0 && strength !== "monster" && obs.street !== "river") call = Math.min(0.95, call + cfg.postflop.drawCallBonus * pf.draw);
  // 河牌纯空气跟注上限：再爱跟也不能拿空气抓大注（T-40 问题 3）
  if (obs.street === "river" && strength === "air") call = Math.min(call, cfg.postflop.riverAirCallCap);
  // 过牌加注破绽：本街先过过牌再面对下注时几乎不加注
  if (ctx.checkedEarlier) raise *= cfg.postflop.checkRaiseFactor;

  if (!ctx.facingBet) {
    // 翻牌圈 c-bet：翻前最后加注者、前面没人下注时更愿意持续下注
    let betProb = cfg.postflop.betProb[strength];
    if (obs.street === "flop" && ctx.isPfr) betProb = Math.min(1, betProb + cfg.postflop.cbetBoost);
    // 河牌价值下注系数：新手河牌容易「怕被反超」而过牌
    if (obs.street === "river") betProb = Math.min(1, betProb * cfg.postflop.riverBetFactor);
    const kind = pick(rng, [
      ["bet", betProb],
      ["check", 1 - betProb],
    ]);
    return { kind, strength, hard: strength === "medium" };
  }
  const kind = pick(rng, [
    ["raise", raise],
    ["call", call],
    ["fold", Math.max(0, 1 - raise - call)],
  ]);
  const hard = strength === "medium" || (strength === "weak" && ctx.callAmount < ctx.pot * 0.5);
  return { kind, strength, hard };
}

function decide(obs: Observation, cfg: NoviceConfig, rng: Rng): BotDecision {
  const la = obs.legal;
  if (!la || !obs.holeCards) return { action: { type: "fold" }, thinkMs: cfg.think.fastMs };
  const { kind, strength, hard } = chooseAction(obs, cfg, rng);
  const ctx = makeCtx(obs);
  let action: Action;
  switch (kind) {
    case "raise": {
      if (la.betRange) {
        // 翻前无人加注时的开池 = bb 尺度 + 每个 limper 一个 bb；其余加注按当前最高注的倍数
        const want =
          obs.street === "preflop" && ctx.preflopRaises === 0
            ? ctx.bb * (cfg.preflop.openSizeBb + (strength === "premium" ? 1 : 0)) +
              ctx.limpers * ctx.bb
            : maxCommitted(obs) * (obs.street === "preflop" ? cfg.preflop.reraiseMult : cfg.postflop.raiseMult);
        action = { type: la.betRange.kind, to: toAmount(la, want) };
      } else {
        action = la.callAmount > 0 ? { type: "call" } : { type: "check" };
      }
      break;
    }
    case "bet": {
      if (la.betRange) {
        // 尺度破绽按牌力给；约 reverseSizingProb 的注反着打（强牌小注 / 诈唬大注）
        let sizeKey = strength as Strength;
        if (cfg.postflop.reverseSizingProb > 0 && rng.next() < cfg.postflop.reverseSizingProb) {
          sizeKey = REVERSE_SIZING[sizeKey];
        }
        const want = ctx.pot * cfg.postflop.sizing[sizeKey];
        action = { type: la.betRange.kind, to: toAmount(la, want) };
      } else {
        action = la.canCheck ? { type: "check" } : la.callAmount > 0 ? { type: "call" } : { type: "fold" };
      }
      break;
    }
    case "call":
      action = la.callAmount > 0 ? { type: "call" } : { type: "check" };
      break;
    case "check":
      action = la.canCheck ? { type: "check" } : la.callAmount > 0 ? { type: "call" } : { type: "fold" };
      break;
    default:
      action = la.canCheck ? { type: "check" } : { type: "fold" };
  }
  // 思考时间破绽：边缘决策慢、轻松决定快（PLAN 6.4.1）；保持在 0.5–4s 内
  const easy =
    action.type === "fold" || (strength === "monster" && action.type !== "check") ||
    (obs.street === "preflop" && (strength === "trash" || strength === "premium"));
  const thinkMs = hard
    ? cfg.think.slowMs
    : easy
      ? cfg.think.fastMs
      : cfg.think.baseMs;
  return {
    action,
    thinkMs: Math.round(Math.max(500, Math.min(4000, thinkMs + Math.floor(rng.next() * cfg.think.jitterMs)))),
  };
}

export function createNoviceBot(opts?: {
  name?: string;
  config?: Partial<NoviceConfig>;
}): Bot {
  const cfg = mergeConfig(DEFAULT_NOVICE_CONFIG, opts?.config);
  return {
    kind: "novice",
    name: opts?.name ?? tr("Novice", "新手"),
    decide: (obs, rng) => decide(obs, cfg, rng),
  };
}
