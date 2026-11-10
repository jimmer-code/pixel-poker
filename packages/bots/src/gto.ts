// GTO Bot（PLAN 6.4.1 / 9.3）：按 @pp/advisor 的逐手牌频率抽样动作。
// 公平性：只看 Observation（看不到别人底牌/牌堆）；随机只用注入的 rng；
// 下注/加注尺度用策略树给的具体「加到多少」，钳到合法区间。
//
// 同步 decide 与异步 advisor 的接缝：Bot.decide 是同步的（共享签名不能改），
// 而 advise() 是异步（解库 IO / L3 求解）。因此本 Bot 提供 decideAsync 作为
// 完整 GTO 路径（含 L2/L3）；同步 decide() 优先用缓存的 Advice（同一决策点
// decideAsync 已算过/即将算过时命中），未命中时翻前走同步 L1 表、翻后走
// 保守兜底（check>call>fold）。runHands 目前是同步的，真正接入 GTO Bot 需要
// 给 runner 加一条 async 分支（检测到 bot.decideAsync 就 await）——见 T-18 报告。
import type { Action, LegalActions, Observation, SeatIndex } from "@pp/engine";
import type { Rng } from "@pp/evaluator";
import type { Advice } from "@pp/advisor";
import type { ActionStat, SpotStrategy, StrategyActionView } from "@pp/coach";
import { classifyPreflopSpot } from "@pp/strategy";
import { spotFromPreflop } from "@pp/coach";
import { isLegalAction } from "./runner";
import type { Bot, BotDecision } from "./types";

/** createGtoBot 需要的 advisor 形状（与 @pp/advisor 的 Advisor 结构一致）。 */
export interface AdvisorLike {
  advise(obs: Observation, heroSeat?: SeatIndex): Promise<Advice>;
  /** 预热（可选）：一手牌开始就把会用到的解库/求解先跑起来。 */
  prewarm?(obs: Observation): void;
}

export interface GtoBotOptions {
  advisor: AdvisorLike;
  name?: string;
}

/** GTO Bot：Bot + 异步决策入口。 */
export interface GtoBot extends Bot {
  /** 完整 GTO 决策：await advisor.advise() 后按频率抽样。 */
  decideAsync(obs: Observation, rng: Rng): Promise<BotDecision>;
  /** 手牌开始即预热解库/求解（advisor.prewarm 转发）。 */
  onHandStart?(obs: Observation): void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 同一决策点的 Advice 缓存键：一手内事件数单调增，(handId, seat, events) 唯一。 */
function spotKey(obs: Observation): string {
  return `${obs.handId}|${obs.seat}|${obs.events.length}`;
}

/** 按频率抽样一个动作（rng 是唯一随机源）。 */
function sampleStat(spot: SpotStrategy, rng: Rng): ActionStat | null {
  let total = 0;
  for (const a of spot.actions) total += Math.max(0, a.freq);
  if (total <= 0) return null;
  let x = rng.next() * total;
  let last: ActionStat | null = null;
  for (const a of spot.actions) {
    if (a.freq <= 0) continue;
    last = a;
    x -= a.freq;
    if (x < 0) return a;
  }
  return last;
}

/** 策略视图 → 引擎动作：kind 对齐合法集；bet/raise 的「加到多少」钳到 betRange。 */
function viewToEngine(view: StrategyActionView, la: LegalActions): Action | null {
  switch (view.kind) {
    case "fold":
      return { type: "fold" };
    case "check":
      if (la.canCheck) return { type: "check" };
      return la.callAmount > 0 ? { type: "call" } : null;
    case "call":
      if (la.callAmount > 0) return { type: "call" };
      return la.canCheck ? { type: "check" } : null;
    case "bet":
    case "raise":
    case "allin": {
      if (la.betRange) {
        const to =
          view.kind === "allin"
            ? la.betRange.max
            : clamp(Math.round(view.to ?? la.betRange.min), la.betRange.min, la.betRange.max);
        return { type: la.betRange.kind, to };
      }
      if (la.callAmount > 0) return { type: "call" };
      return la.canCheck ? { type: "check" } : { type: "fold" };
    }
    default:
      return null;
  }
}

/** 兜底合法动作：check > call > fold。 */
function fallbackOf(la: LegalActions): Action {
  if (la.canCheck) return { type: "check" };
  if (la.callAmount > 0) return { type: "call" };
  return { type: "fold" };
}

const STREET_BONUS: Record<Observation["street"], number> = {
  preflop: 0,
  flop: 200,
  turn: 350,
  river: 450,
};

/**
 * 思考时长（PLAN 9.3）：0.5–4s，随「决策复杂度」走——分支数（freq≥2% 的动作数）、
 * 街深度、是否有近似（近似要多解释自己一手牌）；与牌力强弱无关。
 * rng 只用于抖动，同一次调用里 action 抽样先消费、这里后消费。
 */
function thinkMsOf(spot: SpotStrategy | null, obs: Observation, rng: Rng): number {
  const branches = Math.max(
    1,
    (spot?.actions ?? []).filter((a) => a.freq >= 0.02).length,
  );
  const ms =
    500 +
    350 * (branches - 1) +
    STREET_BONUS[obs.street] +
    (spot?.approximate ? 150 : 0) +
    rng.next() * 700;
  return Math.round(clamp(ms, 500, 4000));
}

function decideFromSpot(spot: SpotStrategy, obs: Observation, rng: Rng): BotDecision {
  const la = obs.legal!;
  const stat = sampleStat(spot, rng);
  let action = stat ? viewToEngine(stat.action, la) : null;
  if (!action || !isLegalAction(action, la)) action = fallbackOf(la);
  return { action, thinkMs: thinkMsOf(spot, obs, rng) };
}

/**
 * GTO Bot：createGtoBot({ advisor })。
 * decideAsync 是完整路径；同步 decide() 只在没有缓存时退化（翻前 L1 表仍可用）。
 */
export function createGtoBot(opts: GtoBotOptions): GtoBot {
  const { advisor } = opts;
  const cache = new Map<string, Advice>();

  const key = spotKey;

  const adviceFor = async (obs: Observation): Promise<Advice> => {
    const k = key(obs);
    const hit = cache.get(k);
    if (hit) return hit;
    const advice = await advisor.advise(obs, obs.seat);
    cache.set(k, advice);
    return advice;
  };

  return {
    kind: "gto",
    name: opts.name ?? "gto",

    decideAsync: async (obs, rng) => {
      const advice = await adviceFor(obs);
      return decideFromSpot(advice.spot, obs, rng);
    },

    decide(obs, rng) {
      const cached = cache.get(key(obs));
      if (cached) return decideFromSpot(cached.spot, obs, rng);
      // 同步路径：翻前范围表是内存数据，可以不 await 直接查。
      if (obs.street === "preflop" && obs.holeCards) {
        const ps = classifyPreflopSpot(obs);
        if (ps) {
          const sp = spotFromPreflop(ps, obs.holeCards, {
            pot: obs.pot,
            bigBlind: obs.bigBlind,
          });
          if (sp) return decideFromSpot(sp, obs, rng);
        }
      }
      return { action: fallbackOf(obs.legal!), thinkMs: thinkMsOf(null, obs, rng) };
    },

    onHandStart(obs) {
      advisor.prewarm?.(obs);
    },

    onHandEnd(obs) {
      for (const k of [...cache.keys()]) {
        if (k.startsWith(`${obs.handId}|`)) cache.delete(k);
      }
    },
  };
}
