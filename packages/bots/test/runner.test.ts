// 运行器测试：筹码守恒、可复现、非法动作兜底、rebuy 模式。
import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import type { Observation, TableConfig } from "@pp/engine";
import {
  createNoviceBot,
  createRandomBot,
  runHands,
  type Bot,
  type RunResult,
  type SeatSpec,
} from "../src/index";

const CFG: TableConfig = { maxSeats: 6, smallBlind: 5, bigBlind: 10 };

function sixNovices(stack = 1000): SeatSpec[] {
  return [0, 1, 2, 3, 4, 5].map((seat) => ({
    seat,
    bot: createNoviceBot({ name: `n${seat}` }),
    stack,
  }));
}

describe("runHands", () => {
  it("同一种子两次运行结果完全一致（可复现）", () => {
    const run = () =>
      runHands({ config: CFG, seats: sixNovices(), hands: 300, rng: seededRng(7) });
    const a = run();
    const b = run();
    expect(b).toEqual(a);
  });

  it("筹码守恒：每手净输赢总和为 0，补码不改变守恒", () => {
    for (const rebuy of ["reset-each-hand", "top-up-when-busted", "none"] as const) {
      let bad = 0;
      const res = runHands({
        config: CFG,
        seats: sixNovices(200), // 短码：容易出现破产，覆盖补码
        hands: 400,
        rng: seededRng(11),
        rebuy,
        onHand: (h) => {
          const net = Object.keys(h.startingStacks).reduce(
            (acc, k) => acc + h.finalStacks[Number(k)]! - h.startingStacks[Number(k)]!,
            0,
          );
          if (net !== 0) bad++;
        },
      });
      expect(bad).toBe(0);
      const total = Object.values(res.netChips).reduce((a, b) => a + b, 0);
      expect(total).toBe(0);
      if (rebuy !== "none") expect(res.handsPlayed).toBe(400);
      expect(res.handsPlayed).toBeGreaterThan(0);
    }
  });

  it("rebuy=none：人打光后提前结束", () => {
    const res = runHands({
      config: CFG,
      seats: sixNovices(50), // 5bb，很快破产
      hands: 5000,
      rng: seededRng(3),
      rebuy: "none",
    });
    expect(res.handsPlayed).toBeLessThan(5000);
    expect(res.handsPlayed).toBeGreaterThan(0);
    const total = Object.values(res.netChips).reduce((a, b) => a + b, 0);
    expect(total).toBe(0);
  });

  it("非法动作不崩溃：计入 illegalActions，按能过牌就过牌、否则弃牌兜底", () => {
    const evil: Bot = {
      kind: "evil",
      name: "捣蛋",
      decide: (obs: Observation) => ({
        action: { type: "raise", to: -7 }, // 永远非法
        thinkMs: 0,
      }),
    };
    const seats = sixNovices();
    seats[0] = { seat: 0, bot: evil, stack: 1000 };
    const res = runHands({ config: CFG, seats, hands: 200, rng: seededRng(5) });
    expect(res.handsPlayed).toBe(200);
    expect(res.illegalActions).toBeGreaterThan(0);
    const total = Object.values(res.netChips).reduce((a, b) => a + b, 0);
    expect(total).toBe(0);
  });

  it("Bot 抛错也按非法动作处理", () => {
    const throwing: Bot = {
      kind: "throwing",
      name: "崩溃",
      decide: () => {
        throw new Error("boom");
      },
    };
    const seats = sixNovices();
    seats[1] = { seat: 1, bot: throwing, stack: 1000 };
    const res: RunResult = runHands({ config: CFG, seats, hands: 100, rng: seededRng(9) });
    expect(res.handsPlayed).toBe(100);
    expect(res.illegalActions).toBeGreaterThan(0);
  });

  it("混合 Bot 桌子能跑完且统计齐全", () => {
    const seats: SeatSpec[] = [
      { seat: 0, bot: createRandomBot(), stack: 1000 },
      { seat: 1, bot: createNoviceBot(), stack: 1000 },
      { seat: 2, bot: createRandomBot(), stack: 1000 },
      { seat: 3, bot: createNoviceBot(), stack: 1000 },
      { seat: 4, bot: createRandomBot(), stack: 1000 },
      { seat: 5, bot: createNoviceBot(), stack: 1000 },
    ];
    const res = runHands({ config: CFG, seats, hands: 500, rng: seededRng(21) });
    expect(res.handsPlayed).toBe(500);
    for (const seat of [0, 1, 2, 3, 4, 5]) {
      expect(res.stats[seat]!.hands).toBe(500);
      expect(res.stats[seat]!.vpip.den).toBe(500);
    }
  });
});
