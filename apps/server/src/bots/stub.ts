// 占位 Bot：T-3 的正式 Bot 合并前，联机测试用它补位。
// 换正式实现时只需改 createBot 工厂（或 server.ts 里的 createBotFn 注入点），Room 代码不动。
// 约束（PLAN 6.4.1 / 9.3）：只能看 Observation，不跑求解器，动作必须合法。
import type { Bot, BotDecision } from "@pp/bots";
import type { Action, Observation } from "@pp/engine";
import type { Rng } from "@pp/evaluator";

export interface StubBotOptions {
  /** 固定思考时间（毫秒）；不传则按难度取 PLAN 0.5–4s 区间内的随机值 */
  thinkMs?: number;
}

const NAMES: Record<string, string> = {
  novice: "新手",
  rock: "岩石",
  maniac: "疯子",
  fish: "鱼",
  reg: "老手",
};

const THINK_RANGE: Record<string, [number, number]> = {
  easy: [300, 800],
  normal: [500, 1500],
  hard: [800, 2500],
};

class StubBot implements Bot {
  readonly kind: string;
  readonly name: string;

  constructor(
    private readonly style: string,
    private readonly difficulty: string,
    private readonly opts: StubBotOptions | undefined,
  ) {
    this.kind = `stub:${style}`;
    this.name = NAMES[style] ?? NAMES["novice"]!;
  }

  decide(obs: Observation, rng: Rng): BotDecision {
    const la = obs.legal;
    if (!la) return { action: { type: "fold" }, thinkMs: 0 }; // 不该发生；兜底
    const r = rng.next();
    // 占位策略：能过牌大多过牌；面对注额小就跟、大就弃；偶尔按风格加注/下注。
    let action: Action;
    if (la.canCheck && la.callAmount === 0) {
      const betP = this.style === "maniac" ? 0.35 : this.style === "reg" ? 0.2 : 0.08;
      action =
        la.betRange && r < betP ? { type: la.betRange.kind, to: la.betRange.min } : { type: "check" };
    } else {
      const callRatio = la.callAmount / Math.max(1, obs.pot + la.callAmount);
      const tolerance =
        this.style === "fish" ? 0.8 : this.style === "maniac" ? 0.6 : this.style === "rock" ? 0.15 : 0.35;
      if (la.betRange && r < (this.style === "maniac" ? 0.2 : 0.05)) {
        action = { type: la.betRange.kind, to: la.betRange.min };
      } else if (callRatio <= tolerance || la.callAmount <= obs.bigBlind) {
        action = { type: "call" };
      } else {
        action = { type: "fold" };
      }
    }
    let thinkMs = this.opts?.thinkMs;
    if (thinkMs === undefined) {
      const [lo, hi] = THINK_RANGE[this.difficulty] ?? THINK_RANGE["normal"]!;
      thinkMs = Math.floor(lo + rng.next() * (hi - lo));
    }
    return { action, thinkMs };
  }
}

/** AI 补位工厂。以后接 T-3 的正式 Bot 时只改这里（签名保持不变）。 */
export function createBot(style: string, difficulty: string, opts?: StubBotOptions): Bot {
  return new StubBot(style, difficulty, opts);
}
