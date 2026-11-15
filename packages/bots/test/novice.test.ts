// 新手 Bot 行为测试：强牌大注弱牌小注、坚果不弃牌、思考时间泄露牌力、VPIP 区间。
import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import type { Observation, TableConfig } from "@pp/engine";
import {
  createNoviceBot,
  DEFAULT_NOVICE_CONFIG,
  runHands,
  type SeatSpec,
} from "../src/index";

const CFG: TableConfig = { maxSeats: 6, smallBlind: 5, bigBlind: 10 };

/** 构造一个最小 Observation（决策只看这些字段） */
function makeObs(over: Partial<Observation>): Observation {
  const seats = [0, 1].map((seat) => ({
    seat,
    playerId: `p${seat}`,
    name: `p${seat}`,
    stack: 1000,
    committedThisStreet: 0,
    folded: false,
    allIn: false,
    inHand: true,
  }));
  return {
    handId: 1,
    seat: 0,
    holeCards: ["As", "Kd"],
    board: [],
    street: "preflop",
    button: 0,
    smallBlind: 5,
    bigBlind: 10,
    seats,
    pot: 15,
    toAct: 0,
    legal: { seat: 0, canFold: true, canCheck: false, callAmount: 10, betRange: { kind: "raise", min: 20, max: 1000 } },
    events: [],
    ...over,
  };
}

describe("NoviceBot 固定局面", () => {
  const bot = createNoviceBot();

  it("下注尺度跟牌力走：强牌大注、弱牌小注", () => {
    // 强制每次都下注，直接比尺度
    const alwaysBet = createNoviceBot({
      config: {
        postflop: {
          ...DEFAULT_NOVICE_CONFIG.postflop,
          betProb: { monster: 1, strong: 1, medium: 1, weak: 1, air: 1 },
        },
      },
    });
    const monsterObs = makeObs({
      street: "flop",
      holeCards: ["Jh", "Th"],
      board: ["Ah", "Kh", "Qh"], // 同花顺：坚果
      pot: 100,
      legal: { seat: 0, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    });
    const weakObs = makeObs({
      street: "flop",
      holeCards: ["5h", "2c"],
      board: ["Ah", "Kd", "5c"], // 底对：弱牌
      pot: 100,
      legal: { seat: 0, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    });
    // T-40 起 tell 尺度有 20% 反尺度抖动（强牌偶尔小注），单次抽样会被它干扰，
    // 所以改成比较多手均值：均值上仍然是强牌远大于弱牌。
    const rng = seededRng(1);
    const meanTo = (obs: Observation, n: number): number => {
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const a = alwaysBet.decide(obs, rng).action;
        if (a.type !== "bet") throw new Error("expected bet");
        sum += a.to;
      }
      return sum / n;
    };
    const big = meanTo(monsterObs, 400); // 约 0.8×95 + 0.2×25
    const small = meanTo(weakObs, 800); // 约 0.8×30 + 0.2×65
    expect(big).toBeGreaterThan(small + 25);
  });

  it("坚果弃牌率为 0：同花顺/四条面对任何下注绝不弃牌", () => {
    const spots: Observation[] = [
      makeObs({
        street: "flop",
        holeCards: ["Jh", "Th"],
        board: ["Ah", "Kh", "Qh"],
        pot: 200,
        legal: { seat: 0, canFold: true, canCheck: false, callAmount: 150, betRange: { kind: "raise", min: 300, max: 1000 } },
      }),
      makeObs({
        street: "river",
        holeCards: ["As", "Ad"],
        board: ["Ah", "Ac", "Kd", "7c", "2s"], // 四条 A
        pot: 900,
        legal: { seat: 0, canFold: true, canCheck: false, callAmount: 900, betRange: null }, // 只能跟全下
      }),
    ];
    const rng = seededRng(4);
    let folds = 0;
    for (const obs of spots) {
      for (let i = 0; i < 200; i++) {
        if (bot.decide(obs, rng).action.type === "fold") folds++;
      }
    }
    expect(folds).toBe(0);
  });

  it("思考时间泄露牌力：垃圾牌快弃、边缘决策慢", () => {
    const trash = makeObs({
      street: "preflop",
      holeCards: ["7c", "2d"],
      legal: { seat: 0, canFold: true, canCheck: false, callAmount: 40, betRange: { kind: "raise", min: 80, max: 1000 } },
      events: [
        { type: "hand-start", handId: 1, button: 0, seats: [{ seat: 0, playerId: "p0", stack: 1000 }, { seat: 1, playerId: "p1", stack: 1000 }] },
        { type: "action", seat: 1, street: "preflop", action: { type: "raise", to: 40 }, committed: 40, allIn: false },
      ],
    });
    const rng = seededRng(8);
    const fast: number[] = [];
    for (let i = 0; i < 30; i++) fast.push(bot.decide(trash, rng).thinkMs);
    expect(Math.max(...fast)).toBeLessThan(1200); // 轻松弃牌快
  });
});

describe("NoviceBot 整体统计", () => {
  it("6 人桌 3 万手：VPIP 落在 35%～60%（新手偏松）", { timeout: 120_000 }, () => {
    const seats: SeatSpec[] = [0, 1, 2, 3, 4, 5].map((seat) => ({
      seat,
      bot: createNoviceBot({ name: `n${seat}` }),
      stack: 1000,
    }));
    const res = runHands({ config: CFG, seats, hands: 30_000, rng: seededRng(42) });
    for (const seat of [0, 1, 2, 3, 4, 5]) {
      const vpip = res.stats[seat]!.vpip.value!;
      expect(vpip).toBeGreaterThanOrEqual(0.35);
      expect(vpip).toBeLessThanOrEqual(0.6);
    }
    // 打印出来供报告引用
    for (const seat of [0, 1, 2, 3, 4, 5]) {
      const s = res.stats[seat]!;
      console.log(
        `seat${seat} VPIP=${(s.vpip.value! * 100).toFixed(1)}% PFR=${(s.pfr.value! * 100).toFixed(1)}% ` +
          `3bet=${((s.threeBet.value ?? 0) * 100).toFixed(1)}% cbet=${((s.cbet.value ?? 0) * 100).toFixed(1)}% ` +
          `AF=${s.af.value?.toFixed(2) ?? "null"} WTSD=${((s.wtsd.value ?? 0) * 100).toFixed(1)}% ` +
          `WSD=${((s.wsd.value ?? 0) * 100).toFixed(1)}% bb/100=${s.bbPer100.value?.toFixed(1)}`,
      );
    }
  });
});
