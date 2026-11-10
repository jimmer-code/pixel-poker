import { describe, expect, it } from "vitest";
import { createNoviceBot, type Bot, type BotDecision } from "@pp/bots";
import type { Observation } from "@pp/engine";
import { seededRng, type Rng } from "@pp/evaluator";
import { createSeatBot, GameController } from "../src/game/controller";

/** 记录传给 Bot 的 Observation，并断言是 botView 深拷贝 + 冻结后的视图。 */
class ProbeBot implements Bot {
  readonly kind = "probe";
  readonly name: string;
  calls = 0;
  handEnds = 0;

  constructor(name: string) {
    this.name = name;
  }

  decide(obs: Observation, rng: Rng): BotDecision {
    this.calls++;
    expect(Object.isFrozen(obs)).toBe(true);
    expect(Object.isFrozen(obs.seats)).toBe(true);
    expect(Object.isFrozen(obs.events)).toBe(true);
    if (obs.holeCards) expect(Object.isFrozen(obs.holeCards)).toBe(true);
    return createNoviceBot({ name: "内部新手" }).decide(obs, rng);
  }

  onHandEnd(obs: Observation): void {
    this.handEnds++;
    expect(Object.isFrozen(obs)).toBe(true);
    expect(Object.isFrozen(obs.seats)).toBe(true);
  }
}

describe("正式 Bot 接入", () => {
  it("createSeatBot 返回 NoviceBot", () => {
    const bot = createSeatBot(1);
    expect(bot.kind).toBe("novice");
    expect(bot.name.length).toBeGreaterThan(0);
  });

  it("decide 和 onHandEnd 收到的都是冻结后的 botView", async () => {
    const probes = [1, 2, 3, 4, 5].map((seat) => new ProbeBot(`探测${seat}`));
    const controller = new GameController({
      rng: seededRng(77),
      speed: "max",
      sleep: () => Promise.resolve(),
      bots: probes,
      autoplay: { hands: 5 },
    });
    controller.start();
    const start = Date.now();
    while (!controller.getSnapshot().done) {
      if (Date.now() - start > 20_000) throw new Error("等待自动对局超时");
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const view = controller.getSnapshot();
    expect(view.handsPlayed).toBe(5);
    expect(view.errors).toEqual([]);
    expect(probes.every((probe) => probe.calls > 0)).toBe(true);
    expect(probes.every((probe) => probe.handEnds === 5)).toBe(true);
    controller.stop();
  });
});
