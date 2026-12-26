// 随机 Bot：在合法动作里均匀随机选，加注额在合法区间内随机。用于测试和垫底基线。
import type { Action, Observation } from "@pp/engine";
import { randInt, type Rng } from "@pp/evaluator";
import { tr } from "@pp/i18n";
import type { Bot, BotDecision } from "./types";

function randomAction(obs: Observation, rng: Rng): Action {
  const la = obs.legal;
  if (!la) return { type: "fold" };
  const opts: Action[] = [{ type: "fold" }];
  if (la.canCheck) opts.push({ type: "check" });
  if (la.callAmount > 0) opts.push({ type: "call" });
  if (la.betRange) {
    const { kind, min, max } = la.betRange;
    opts.push({ type: kind, to: min + randInt(rng, max - min + 1) });
  }
  return opts[randInt(rng, opts.length)]!;
}

export function createRandomBot(opts?: { name?: string }): Bot {
  return {
    kind: "random",
    name: opts?.name ?? tr("Random", "随机"),
    decide(obs: Observation, rng: Rng): BotDecision {
      return { action: randomAction(obs, rng), thinkMs: 0 };
    },
  };
}
