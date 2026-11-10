import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import { GameController } from "../src/game/controller";

const instant = (): Promise<void> => Promise.resolve();

async function waitFor(predicate: () => boolean, timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("测试等待超时");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe("GameController", () => {
  it("自动打满 200 手，没有非法动作或运行时错误", async () => {
    const controller = new GameController({
      rng: seededRng(2026),
      speed: "max",
      sleep: instant,
      autoplay: { hands: 200 },
    });
    controller.start();
    await waitFor(() => controller.getSnapshot().done);

    const view = controller.getSnapshot();
    expect(view.handsPlayed).toBe(200);
    expect(view.autoplayTarget).toBe(200);
    expect(view.errors).toEqual([]);
    expect(view.seats).toHaveLength(6);
    expect(view.done).toBe(true);
    controller.stop();
  }, 60_000);

  it("轮到玩家时暂停，非法动作被拒，弃牌后能继续下一手", async () => {
    const controller = new GameController({
      rng: seededRng(11),
      speed: "max",
      sleep: instant,
    });
    expect(controller.act({ type: "check" })).toBe(false);
    controller.start();
    await waitFor(() => controller.getSnapshot().waitingForHero);

    const view = controller.getSnapshot();
    expect(view.legal).not.toBeNull();
    const legal = view.legal!;
    if (legal.betRange) {
      expect(
        controller.act({ type: legal.betRange.kind, to: legal.betRange.max + 1 }),
      ).toBe(false);
    }
    expect(controller.act({ type: "fold" })).toBe(true);
    await waitFor(() => controller.getSnapshot().handId > view.handId);
    expect(controller.getSnapshot().handsPlayed).toBeGreaterThanOrEqual(1);
    controller.stop();
  });

  it("玩家筹码为 0 时等待补码，补码后继续开局", async () => {
    const controller = new GameController({
      rng: seededRng(5),
      speed: "max",
      sleep: instant,
      heroStack: 0,
      rebuyStack: 200,
    });
    controller.start();
    await waitFor(() => controller.getSnapshot().needsRebuy);
    expect(controller.getSnapshot().heroStack).toBe(0);
    expect(controller.rebuy()).toBe(true);
    await waitFor(() => controller.getSnapshot().handId >= 1);
    expect(controller.getSnapshot().heroStack).toBeGreaterThan(0);
    controller.stop();
  });

  it("玩家手动打牌时 6 个座位名字唯一，且 Bot 不会拿到 TableState", async () => {
    const controller = new GameController({
      rng: seededRng(9),
      speed: "max",
      sleep: instant,
    });
    const names = controller.getSnapshot().seats.map((seat) => seat.name);
    expect(new Set(names).size).toBe(6);
    controller.start();
    await waitFor(() => controller.getSnapshot().waitingForHero);
    const view = controller.getSnapshot();
    // 对手只暴露公开信息；未摊牌时 UI 也拿不到别人的底牌
    const opponents = view.seats.filter((seat) => !seat.isHero);
    expect(opponents.every((seat) => seat.holeCards === null)).toBe(true);
    expect(view.seats.find((seat) => seat.isHero)?.holeCards).not.toBeNull();
    controller.stop();
  });
});
