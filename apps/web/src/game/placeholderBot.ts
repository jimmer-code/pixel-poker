// 占位 Bot：只依赖 Bot 接口和 Observation，绝不接触 TableState。
// T-3 的 NoviceBot 合并后，把 GameController 里的 new PlaceholderBot 换成新实现即可。
import type { Bot, BotDecision } from "@pp/bots";
import type { Action, Observation } from "@pp/engine";
import { describeHand, rankIndex, type Card, type Rng } from "@pp/evaluator";

type Strength = number; // 0（垃圾牌）～ 1（坚果）

const CATEGORY_STRENGTH: Record<string, number> = {
  "high-card": 0.16,
  pair: 0.44,
  "two-pair": 0.66,
  trips: 0.8,
  straight: 0.88,
  flush: 0.93,
  "full-house": 0.97,
  quads: 0.99,
  "straight-flush": 1,
};

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

function preflopStrength([a, b]: [Card, Card]): Strength {
  const hi = Math.max(rankIndex(a), rankIndex(b));
  const lo = Math.min(rankIndex(a), rankIndex(b));
  const pair = a[0] === b[0];
  const suited = a[1] === b[1];
  const gap = hi - lo;
  let s = 0.12 + hi / 34 + lo / 70;
  if (pair) s = 0.46 + hi / 26;
  if (suited) s += 0.05;
  if (gap === 1) s += 0.04;
  if (hi === 12) s += 0.12;
  if (hi === 12 && lo === 11) s += 0.12;
  if (hi >= 9 && lo >= 9 && !pair) s += 0.07;
  return clamp(s, 0.05, 0.96);
}

/** 粗略的听牌加成：同花四张 +0.08，顺子四连 +0.06。只是让占位 Bot 不至于太死板。 */
function drawBonus(cards: readonly Card[], board: readonly Card[]): number {
  const all = [...cards, ...board];
  const suitCount = new Map<string, number>();
  const ranks = new Set<number>();
  for (const c of all) {
    const suit = c.slice(1);
    suitCount.set(suit, (suitCount.get(suit) ?? 0) + 1);
    ranks.add(rankIndex(c));
  }
  let bonus = 0;
  if ([...suitCount.values()].some((n) => n === 4)) bonus += 0.08;
  const sorted = [...ranks].sort((a, b) => a - b);
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    run = sorted[i]! - sorted[i - 1]! === 1 ? run + 1 : 1;
    if (run >= 4) {
      bonus += 0.06;
      break;
    }
  }
  return bonus;
}

function strengthOf(obs: Observation): Strength {
  const hole = obs.holeCards;
  if (!hole) return 0;
  if (obs.board.length === 0) return preflopStrength(hole);
  const { category } = describeHand([...hole, ...obs.board]);
  return clamp((CATEGORY_STRENGTH[category] ?? 0.2) + drawBonus(hole, obs.board), 0, 1);
}

function legalRaise(
  obs: Observation,
  fraction: number,
  rng: Rng,
  allIn = false,
): Action | null {
  const legal = obs.legal;
  const range = legal?.betRange;
  if (!legal || !range) return null;
  if (allIn) return { type: range.kind, to: range.max };
  const me = obs.seats.find((s) => s.seat === obs.seat);
  const potAfterCall = Math.max(1, obs.pot + legal.callAmount);
  const target =
    (me?.committedThisStreet ?? 0) +
    legal.callAmount +
    Math.round(potAfterCall * fraction * (0.9 + rng.next() * 0.2));
  return { type: range.kind, to: clamp(target, range.min, range.max) };
}

export interface PlaceholderBotOptions {
  /** 1 = 正常，>1 更爱加注，<1 更被动 */
  aggression?: number;
}

export class PlaceholderBot implements Bot {
  readonly kind = "placeholder";
  readonly name: string;
  private readonly aggression: number;

  constructor(name: string, opts: PlaceholderBotOptions = {}) {
    this.name = name;
    this.aggression = opts.aggression ?? 1;
  }

  decide(obs: Observation, rng: Rng): BotDecision {
    const legal = obs.legal;
    if (!legal) throw new Error("PlaceholderBot.decide called with no legal actions");
    const strength = strengthOf(obs);
    const roll = rng.next();
    const pressure = legal.callAmount > 0;
    let action: Action;

    if (!pressure) {
      const bet = legalRaise(obs, 0.55, rng);
      if (bet && strength > 0.86 && roll < 0.35 * this.aggression) {
        action = legalRaise(obs, 1, rng, true) ?? bet;
      } else if (bet && strength > 0.62 && roll < 0.7 * this.aggression) {
        action = bet;
      } else if (bet && strength < 0.34 && roll < 0.14 * this.aggression) {
        action = legalRaise(obs, 1 / 3, rng) ?? { type: "check" };
      } else {
        action = { type: "check" };
      }
    } else {
      const potOdds = legal.callAmount / Math.max(1, obs.pot + legal.callAmount);
      const raise = legalRaise(obs, 0.65, rng);
      if (raise && strength > 0.82 && roll < 0.4 * this.aggression) {
        action = roll < 0.12 * this.aggression ? (legalRaise(obs, 1, rng, true) ?? raise) : raise;
      } else if (strength >= potOdds * 1.2 + 0.2) {
        action = { type: "call" };
      } else if (roll < 0.1 * this.aggression) {
        action = { type: "call" }; // 偶尔飘一下，别让对手读死
      } else {
        action = { type: "fold" };
      }
    }

    const thinkMs = this.thinkTime(strength, action, rng);
    return { action, thinkMs };
  }

  private thinkTime(strength: Strength, action: Action, rng: Rng): number {
    let ms = 360 + rng.next() * 520;
    if (Math.abs(strength - 0.55) < 0.1) ms += 340; // 边缘决定慢一点，像人在想
    if (action.type === "fold") ms -= 180;
    if (action.type === "bet" || action.type === "raise") ms += 120;
    return Math.round(clamp(ms, 160, 1800));
  }
}
