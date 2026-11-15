// T-40（AI 对手真实性第二轮）行为锁：
// 1) 坚果河牌跟注 ≈1（所有角色）；
// 2) 跟注站不再过火：鱼/新手河牌纯空气面对大注跟注上限 ≤8%，鱼面对大注的跟注明显低于小注；
// 3) c-bet 区间（混桌 8 千手，按 T-40 目标 ±3 个百分点锁定）；
// 4) tell 尺度的 20% 反尺度（强牌小注 / 诈唬大注）；
// 5) 思考时间顶到 4 秒上限的决策 ≤2%。
// 都是固定局面 + 概率统计 / 确定性种子，和实际校准脚本口径一致。
import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import type { Action, Observation, TableConfig } from "@pp/engine";
import {
  createNoviceBot,
  createStyleBot,
  runHands,
  type Bot,
  type SeatSpec,
} from "../src/index";

const CFG: TableConfig = { maxSeats: 6, smallBlind: 5, bigBlind: 10 };

/** 6 人桌最小 Observation（决策只看这些字段）；不传的部分用默认 */
function makeObs(over: Partial<Observation>): Observation {
  const seats = [0, 1, 2, 3, 4, 5].map((seat) => ({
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
    seat: 5,
    holeCards: ["As", "Kd"],
    board: [],
    street: "preflop",
    button: 3,
    smallBlind: 5,
    bigBlind: 10,
    seats,
    pot: 15,
    toAct: 5,
    legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "raise", min: 20, max: 1000 } },
    events: [],
    ...over,
  };
}

const PERSONAS = ["rock", "maniac", "fish", "reg"] as const;

function bgBot(persona: "rock" | "maniac" | "fish" | "reg", difficulty: "normal" | "hard" = "normal"): Bot {
  return createStyleBot({ persona, difficulty });
}

function rate(bot: Bot, obs: Observation, n: number, match: (a: Action) => boolean): number {
  const rng = seededRng(12345);
  let hit = 0;
  for (let i = 0; i < n; i++) if (match(bot.decide(obs, rng).action)) hit++;
  return hit / n;
}

// ---------- 固定局面 ----------

/** 河牌四条 A（坚果）：面对 1/3 底池下注，所有角色都不该弃牌 */
const RIVER_MONSTER = makeObs({
  street: "river",
  holeCards: ["As", "Ad"],
  board: ["Ah", "Ac", "Kd", "7c", "2s"],
  pot: 400,
  legal: { seat: 5, canFold: true, canCheck: false, callAmount: 100, betRange: null },
});

/** 河牌高牌、无听牌（纯空气）：面对 1 倍底池下注 */
const RIVER_AIR = makeObs({
  street: "river",
  holeCards: ["Qc", "Jd"],
  board: ["Ah", "Kd", "9c", "5s", "2d"],
  pot: 300,
  legal: { seat: 5, canFold: true, canCheck: false, callAmount: 150, betRange: { kind: "raise", min: 300, max: 1000 } },
});

/** 河牌第二对（medium，且不是顶对，避免鱼把顶对高估成 strong）：
 *  9h 8c 在 As 9d 7h 3c 2s 上是第二对 → medium。用于对比小注 vs 大注的跟注率 */
const RIVER_MEDIUM = makeObs({
  street: "river",
  holeCards: ["9h", "8c"],
  board: ["As", "9d", "7h", "3c", "2s"],
  pot: 300,
  legal: { seat: 5, canFold: true, canCheck: false, callAmount: 150, betRange: { kind: "raise", min: 300, max: 1000 } },
});

/** 同一 medium 局面，但对手只下小注（1/8 底池） */
const RIVER_MEDIUM_SMALL = makeObs({
  ...RIVER_MEDIUM,
  pot: 200,
  legal: { seat: 5, canFold: true, canCheck: false, callAmount: 25, betRange: { kind: "raise", min: 300, max: 1000 } },
});

/** flop 四条 5（monster），没人下注：用于测反尺度比例 */
const FLOP_MONSTER = makeObs({
  street: "flop",
  holeCards: ["5s", "5h"],
  board: ["5d", "5c", "9h"],
  pot: 100,
  legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
});

/** flop 纯空气 72o（air），没人下注 */
const FLOP_AIR = makeObs({
  street: "flop",
  holeCards: ["7c", "2d"],
  board: ["Ah", "Kd", "9c"],
  pot: 100,
  legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
});

// ---------- 1) 坚果河牌跟注 ----------

describe("T-40 坚果河牌跟注", () => {
  it("所有风格角色 + 新手：河牌坚果面对下注永不弃牌（跟注或加注）", () => {
    for (const p of PERSONAS) {
      const bot = bgBot(p);
      const foldRate = rate(bot, RIVER_MONSTER, 300, (a) => a.type === "fold");
      expect(foldRate, `${p} 不该弃坚果`).toBe(0);
    }
    const novice = createNoviceBot();
    expect(rate(novice, RIVER_MONSTER, 300, (a) => a.type === "fold")).toBe(0);
  });
});

// ---------- 2) 跟注站收敛 ----------

describe("T-40 河牌纯空气大注", () => {
  it("鱼/新手：河牌纯空气面对 >=1 倍底池下注，跟注率 <=8%", () => {
    const fish = bgBot("fish");
    const novice = createNoviceBot();
    expect(rate(fish, RIVER_AIR, 500, (a) => a.type === "call")).toBeLessThanOrEqual(0.08);
    expect(rate(novice, RIVER_AIR, 500, (a) => a.type === "call")).toBeLessThanOrEqual(0.08);
  });

  it("鱼：河牌中等牌面对大注的跟注率明显低于小注（大注按尺度衰减）", () => {
    const fish = bgBot("fish");
    const small = rate(fish, RIVER_MEDIUM_SMALL, 500, (a) => a.type === "call");
    const big = rate(fish, RIVER_MEDIUM, 500, (a) => a.type === "call");
    expect(small).toBeGreaterThan(0.6);
    expect(big).toBeLessThan(0.5);
    expect(small - big).toBeGreaterThan(0.2);
  });
});

// ---------- 3) c-bet 区间（混桌，确定性种子） ----------

describe("T-40 c-bet 区间", () => {
  it("混桌 8 千手：各角色 c-bet 落在目标带（T-40 目标 ±3 个百分点）", { timeout: 30_000 }, () => {
    const seats: SeatSpec[] = [
      { seat: 0, bot: bgBot("reg"), stack: 1000 },
      { seat: 1, bot: bgBot("rock"), stack: 1000 },
      { seat: 2, bot: bgBot("maniac"), stack: 1000 },
      { seat: 3, bot: bgBot("fish"), stack: 1000 },
      { seat: 4, bot: bgBot("reg"), stack: 1000 },
      { seat: 5, bot: createNoviceBot(), stack: 1000 },
    ];
    const res = runHands({ config: CFG, seats, hands: 8000, rng: seededRng(2026) });
    expect(res.illegalActions).toBe(0);
    const cbet = (seat: number): number => res.stats[seat]!.cbet.value! * 100;
    // 目标：岩石 45–60、老手 55–65、疯子 65–80、鱼/新手 30–45（±3pp 容差）
    expect(cbet(1)).toBeGreaterThanOrEqual(42);
    expect(cbet(1)).toBeLessThanOrEqual(63);
    expect(cbet(0)).toBeGreaterThanOrEqual(52);
    expect(cbet(0)).toBeLessThanOrEqual(68);
    expect(cbet(4)).toBeGreaterThanOrEqual(52);
    expect(cbet(4)).toBeLessThanOrEqual(68);
    expect(cbet(2)).toBeGreaterThanOrEqual(62);
    expect(cbet(2)).toBeLessThanOrEqual(83);
    expect(cbet(3)).toBeGreaterThanOrEqual(27);
    expect(cbet(3)).toBeLessThanOrEqual(48);
    expect(cbet(5)).toBeGreaterThanOrEqual(27);
    expect(cbet(5)).toBeLessThanOrEqual(48);
    // 画像区分度：松凶 > 老手 > 紧弱/鱼/新手
    expect(cbet(2)).toBeGreaterThan(cbet(0));
    expect(cbet(0)).toBeGreaterThan(cbet(3));
  });
});

// ---------- 4) 反尺度比例 ----------

describe("T-40 反尺度下注", () => {
  function betSizes(bot: Bot, obs: Observation, n: number): number[] {
    const rng = seededRng(777);
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = bot.decide(obs, rng).action;
      if (a.type === "bet") out.push(a.to);
    }
    return out;
  }

  it("鱼：monster 下注里约 20% 用反尺度（强牌小注），约 80% 保持正常大注", () => {
    const sized = betSizes(bgBot("fish"), FLOP_MONSTER, 1200);
    expect(sized.length).toBeGreaterThan(700); // 鱼 monster betProb=0.75
    const small = sized.filter((to) => to <= 40).length / sized.length; // 正常 ~85，反尺度 ~25
    expect(small).toBeGreaterThanOrEqual(0.13);
    expect(small).toBeLessThanOrEqual(0.27);
  });

  it("新手：monster 下注里约 20% 用反尺度（强牌小注）", () => {
    const sized = betSizes(createNoviceBot(), FLOP_MONSTER, 1200);
    expect(sized.length).toBeGreaterThan(700); // 新手 monster betProb=0.85
    const small = sized.filter((to) => to <= 40).length / sized.length; // 正常 ~95，反尺度 ~25
    expect(small).toBeGreaterThanOrEqual(0.13);
    expect(small).toBeLessThanOrEqual(0.27);
  });

  it("tell 角色：空气下注的分布也保留正常小注（反尺度大注只占约 20%）", () => {
    const sized = betSizes(bgBot("fish"), FLOP_AIR, 4000);
    expect(sized.length).toBeGreaterThan(150); // 鱼 air betProb=0.06
    const big = sized.filter((to) => to >= 55).length / sized.length; // 正常 ~25，反尺度 ~85
    expect(big).toBeGreaterThanOrEqual(0.08);
    expect(big).toBeLessThanOrEqual(0.35);
  });

  it("老手/疯子：clean 尺度不受反尺度机制影响（配置值为 0）", () => {
    // clean 角色尺度在固定档位里随机选，不会因为牌力分档而系统性反转；
    // 这里只锁「反尺度概率字段为 0」的行为：同一局面的下注额方差明显大于 tell 角色的单档位。
    const reg = betSizes(bgBot("reg"), FLOP_MONSTER, 800);
    const fish = betSizes(bgBot("fish"), FLOP_MONSTER, 1200);
    const uniq = (xs: number[]) => new Set(xs).size;
    expect(uniq(reg)).toBeGreaterThanOrEqual(3); // 0.5/0.66/0.85/1.1 四档
    expect(uniq(fish)).toBeLessThanOrEqual(3); // 85 / 25（+ 极少 overbet 不适用）
  });
});

// ---------- 5) 思考时间上限 ----------

describe("T-40 思考时间", () => {
  /** 五个强度档的 flop 局面（与 style.test.ts 同口径） */
  const SPOTS: Observation[] = [
    makeObs({
      street: "flop", holeCards: ["7c", "2d"], board: ["As", "Kd", "9h"], pot: 100,
      legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    }),
    makeObs({
      street: "flop", holeCards: ["5s", "6d"], board: ["As", "Kd", "5c"], pot: 100,
      legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    }),
    makeObs({
      street: "flop", holeCards: ["9d", "Tc"], board: ["As", "7d", "9h"], pot: 100,
      legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    }),
    makeObs({
      street: "flop", holeCards: ["Ad", "Kh"], board: ["As", "7d", "9h"], pot: 100,
      legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    }),
    makeObs({
      street: "flop", holeCards: ["5s", "5h"], board: ["5d", "5c", "9h"], pot: 100,
      legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    }),
  ];

  it("所有角色：顶到 4 秒上限的决策 <=2%，且思考时间始终在 0.5–4 秒", () => {
    for (const p of PERSONAS) {
      const bot = bgBot(p);
      const rng = seededRng(99);
      let cap = 0;
      let n = 0;
      for (const obs of SPOTS) {
        for (let i = 0; i < 200; i++) {
          const ms = bot.decide(obs, rng).thinkMs;
          expect(ms).toBeGreaterThanOrEqual(500);
          expect(ms).toBeLessThanOrEqual(4000);
          if (ms >= 3999) cap++;
          n++;
        }
      }
      expect(cap / n, `${p} 顶到上限的比例`).toBeLessThanOrEqual(0.02);
    }
    const novice = createNoviceBot();
    const rng = seededRng(99);
    for (const obs of SPOTS) {
      for (let i = 0; i < 200; i++) {
        const ms = novice.decide(obs, rng).thinkMs;
        expect(ms).toBeGreaterThanOrEqual(500);
        expect(ms).toBeLessThanOrEqual(4000);
      }
    }
  });
});
