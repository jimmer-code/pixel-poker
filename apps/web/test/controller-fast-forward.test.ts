import { describe, expect, it } from "vitest";
import { seededRng, type Rng } from "@pp/evaluator";
import type { Bot, BotDecision } from "@pp/bots";
import type { Action, Observation } from "@pp/engine";
import { FAST_FORWARD_FACTOR, GameController, SPEED_FACTOR, type Speed } from "../src/game/controller";

const BOT_THINK_MS = 1000;

async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("测试等待超时");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** 固定行为 Bot：记录每次行动和用到的 rng 输出，方便比对同种子下的快进一致性。 */
function recordingBot(name: string, log: string[], rngSamples: number[]): Bot {
  return {
    kind: "recorder",
    name,
    decide(obs: Observation, rng: Rng): BotDecision {
      const sample = rng.next();
      rngSamples.push(sample);
      const la = obs.legal!;
      let action: Action;
      if (la.canCheck) action = { type: "check" };
      else if (sample < 0.85) action = { type: "call" };
      else action = { type: "fold" };
      log.push(`${obs.handId}:${obs.street}:${obs.seat}:${action.type}`);
      return { action, thinkMs: BOT_THINK_MS };
    },
  };
}

function makeBots(log: string[], rngSamples: number[]): Bot[] {
  return [1, 2, 3, 4, 5].map((seat) => recordingBot(`Bot${seat}`, log, rngSamples));
}

describe("GameController fold fast-forward and skipHand", () => {
  it("hero 弃牌后将剩余 Bot 思考延迟缩放到 FAST_FORWARD_FACTOR 以下，且 heroOut 状态准确", async () => {
    const delaysAfterFold: number[] = [];
    let heroHasFolded = false;
    const log: string[] = [];
    const samples: number[] = [];
    const heroOutSeen: boolean[] = [];

    const controller = new GameController({
      rng: seededRng(42),
      speed: "normal",
      bots: makeBots(log, samples),
      sleep: (ms) => {
        if (heroHasFolded) delaysAfterFold.push(ms);
        // 停在 hand-end，防止测试在微任务里跳过 hand-end 直接发下一手
        if (ms >= 6000) return new Promise<void>(() => {});
        return Promise.resolve();
      },
    });
    const unsubscribe = controller.subscribe(() => {
      heroOutSeen.push(Boolean(controller.getSnapshot().heroOut));
    });

    controller.start();
    await waitFor(() => controller.getSnapshot().waitingForHero);
    expect(controller.getSnapshot().heroOut).toBe(false);

    // 弃牌前不应触发 skipHand
    controller.skipHand();
    expect(controller.getSnapshot().waitingForHero).toBe(true);

    heroHasFolded = true;
    expect(controller.act({ type: "fold" })).toBe(true);

    await waitFor(() => controller.getSnapshot().phase === "hand-end");
    unsubscribe();
    // hand-end 时 heroOut 复位为 false，且尚未自动进入下一手
    expect(controller.getSnapshot().heroOut).toBe(false);
    expect(controller.getSnapshot().handId).toBe(1);
    expect(heroOutSeen).toContain(true);

    // 排除末尾 HAND_END_MS（6000ms）后，其余均为 Bot 思考延迟
    const botDelaysAfterFold = delaysAfterFold.filter((ms) => ms < 6000);
    expect(botDelaysAfterFold.length).toBeGreaterThan(0);
    const expectedFfDelay = Math.round(BOT_THINK_MS * FAST_FORWARD_FACTOR);
    expect(expectedFfDelay).toBeLessThan(Math.round(BOT_THINK_MS * SPEED_FACTOR.fast));
    for (const ms of botDelaysAfterFold) {
      expect(ms).toBe(expectedFfDelay);
    }
    const totalAfterFold = botDelaysAfterFold.reduce((sum, ms) => sum + ms, 0);
    const normalEquivalent = botDelaysAfterFold.length * BOT_THINK_MS;
    expect(totalAfterFold).toBeLessThan(normalEquivalent * 0.2);

    controller.stop();
  });

  it("speed=max 时 hero 弃牌后延迟仍为 0", async () => {
    const delays: number[] = [];
    const controller = new GameController({
      rng: seededRng(42),
      speed: "max",
      bots: makeBots([], []),
      sleep: (ms) => {
        delays.push(ms);
        return Promise.resolve();
      },
    });
    let reachedHandEnd = false;
    const unsubscribe = controller.subscribe(() => {
      if (controller.getSnapshot().phase === "hand-end") reachedHandEnd = true;
    });
    controller.start();
    await waitFor(() => controller.getSnapshot().waitingForHero);
    controller.act({ type: "fold" });
    await waitFor(() => reachedHandEnd);
    unsubscribe();
    expect(delays).toEqual([]);
    controller.stop();
  });

  it("skipHand() 在 hero 弃牌后立即结束当前手并停在 hand-end，不自动发下一手", async () => {
    const log: string[] = [];
    const delaysAfterSkip: number[] = [];
    let skipped = false;
    let releaseBlockedSleep: (() => void) | null = null;
    const controller = new GameController({
      rng: seededRng(42),
      speed: "normal",
      bots: makeBots(log, []),
      sleep: (ms) => {
        if (skipped && ms < 6000) delaysAfterSkip.push(ms);
        // 让第一个弃牌后的 Bot 延迟卡住，验证 skipHand() 能立刻唤醒并完成本手
        if (ms === Math.round(BOT_THINK_MS * FAST_FORWARD_FACTOR)) {
          return new Promise<void>((resolve) => {
            releaseBlockedSleep = resolve;
          });
        }
        // hand-end 等待也保持挂起，确保不会自动开始下一手
        if (ms >= 6000) return new Promise<void>(() => {});
        return Promise.resolve();
      },
    });

    controller.start();
    await waitFor(() => controller.getSnapshot().waitingForHero);
    const handId = controller.getSnapshot().handId;
    expect(controller.act({ type: "fold" })).toBe(true);
    await waitFor(() => controller.getSnapshot().heroOut === true && releaseBlockedSleep !== null);

    // 挂起的 sleep 尚未释放，调用 skipHand() 后应立刻完成本手进入 hand-end，不再调度任何思考延迟
    skipped = true;
    controller.skipHand();
    await waitFor(() => controller.getSnapshot().phase === "hand-end");
    expect(delaysAfterSkip).toEqual([]);
    const endSnap = controller.getSnapshot();
    expect(endSnap.handId).toBe(handId);
    expect(endSnap.handsPlayed).toBe(1);
    expect(endSnap.heroOut).toBe(false);
    expect(endSnap.result).not.toBeNull();
    // 不自动开始下一手
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(controller.getSnapshot().phase).toBe("hand-end");
    expect(controller.getSnapshot().handId).toBe(handId);

    // 释放被跳过的旧 sleep 也不应产生副作用
    releaseBlockedSleep!();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(controller.getSnapshot().phase).toBe("hand-end");

    controller.stop();
  });

  it("同种子下 normal 快进、max、以及 skipHand() 的动作序列和决策 RNG 完全一致", async () => {
    async function runHand(speed: Speed, useSkip: boolean): Promise<{ log: string[]; samples: number[]; pot: number; board: string[] }> {
      const log: string[] = [];
      const samples: number[] = [];
      let endSnap: { log: string[]; samples: number[]; pot: number; board: string[] } | null = null;
      const controller = new GameController({
        rng: seededRng(1337),
        speed,
        bots: makeBots(log, samples),
        sleep: (ms) => {
          if (ms >= 6000) return new Promise<void>(() => {});
          return Promise.resolve();
        },
      });
      const unsubscribe = controller.subscribe(() => {
        const snap = controller.getSnapshot();
        if (snap.phase === "hand-end" && endSnap === null) {
          endSnap = {
            log: [...log],
            samples: [...samples],
            pot: snap.result?.pot ?? 0,
            board: [...snap.board],
          };
        }
      });
      controller.start();
      await waitFor(() => controller.getSnapshot().waitingForHero);
      controller.act({ type: "fold" });
      if (useSkip) {
        await waitFor(() => controller.getSnapshot().heroOut === true || endSnap !== null);
        controller.skipHand();
      }
      await waitFor(() => endSnap !== null);
      unsubscribe();
      controller.stop();
      return endSnap!;
    }

    const normalFf = await runHand("normal", false);
    const instant = await runHand("max", false);
    const skipped = await runHand("normal", true);

    expect(normalFf.log.length).toBeGreaterThan(2);
    expect(normalFf).toEqual(instant);
    expect(skipped).toEqual(instant);
  });
});
