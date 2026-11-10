// 风格 Bot 测试：
// - 画像对比：同一局面岩石弃牌、鱼跟注、疯子加注的倾向差异（改范围而非掷骰）。
// - PLAN 6.4.1 四个机制各一个单测：对手建模（hard 调整/easy 不调整）、tilt、
//   下注尺度破绽、思考时间破绽（老手 |r|<0.1、鱼 >0.3）。
// - 观测隔离：风格 Bot 跑 runHands 走 botView 通道，不产生非法动作。
import { describe, expect, it } from "vitest";
import { seededRng, type Card, type Rng } from "@pp/evaluator";
import type { Action, Observation, PublicEvent, SeatIndex, Street, TableConfig } from "@pp/engine";
import {
  createNoviceBot,
  createStyleBot,
  runHands,
  type Bot,
  type SeatSpec,
} from "../src/index";

const CFG: TableConfig = { maxSeats: 6, smallBlind: 5, bigBlind: 10 };
const BB = 10;

// ---------- 测试夹具 ----------

/** 6 人桌最小 Observation；button=3 → ring: 3=BTN,4=SB,5=BB,0=UTG,1=HJ,2=CO */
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
    bigBlind: BB,
    seats,
    pot: 15,
    toAct: 5,
    legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "raise", min: 20, max: 1000 } },
    events: [{ type: "hand-start", handId: 1, button: 3, seats: seats.map((s) => ({ seat: s.seat, playerId: s.playerId, stack: 1000 })) }],
    ...over,
  };
}

function act(seat: SeatIndex, street: Street, action: Action, committed: number): PublicEvent {
  return { type: "action", seat, street, action, committed, allIn: false };
}

/** hero=BB(seat5) 面对 HJ(seat1) 开池的 obs（vs-rfi 主线） */
function vsOpenObs(hole: [Card, Card]): Observation {
  return makeObs({
    holeCards: hole,
    pot: 40,
    legal: { seat: 5, canFold: true, canCheck: false, callAmount: 20, betRange: { kind: "raise", min: 40, max: 1000 } },
    events: [
      { type: "hand-start", handId: 1, button: 3, seats: [0, 1, 2, 3, 4, 5].map((seat) => ({ seat, playerId: `p${seat}`, stack: 1000 })) },
      { type: "post-blind", seat: 4, kind: "sb", amount: 5 },
      { type: "post-blind", seat: 5, kind: "bb", amount: 10 },
      act(0, "preflop", { type: "fold" }, 0),
      act(1, "preflop", { type: "raise", to: 30 }, 30),
      act(2, "preflop", { type: "fold" }, 0),
      act(3, "preflop", { type: "fold" }, 0),
      act(4, "preflop", { type: "fold" }, 0),
    ],
  });
}

/** 构造一手结束后的 Observation（onHandEnd 用）：hero 视角，含给定公开事件 */
function endObs(handId: number, heroSeat: SeatIndex, events: PublicEvent[]): Observation {
  return makeObs({
    handId,
    seat: heroSeat,
    holeCards: null,
    legal: null,
    toAct: null,
    events,
  });
}

const SEATS6 = [0, 1, 2, 3, 4, 5].map((seat) => ({ seat, playerId: `p${seat}`, stack: 1000 }));

/** 对手开池被 3bet 后弃牌的记录（喂出高 foldToThreeBet） */
function openerFoldsTo3bet(handId: number, hero: SeatIndex, opp: SeatIndex): Observation {
  return endObs(handId, hero, [
    { type: "hand-start", handId, button: 3, seats: SEATS6 },
    { type: "post-blind", seat: 4, kind: "sb", amount: 5 },
    { type: "post-blind", seat: 5, kind: "bb", amount: 10 },
    act(0, "preflop", { type: "fold" }, 0),
    act(opp, "preflop", { type: "raise", to: 30 }, 30),
    act(2, "preflop", { type: "fold" }, 0),
    act(3, "preflop", { type: "fold" }, 0),
    act(4, "preflop", { type: "fold" }, 0),
    act(hero, "preflop", { type: "raise", to: 90 }, 90),
    act(opp, "preflop", { type: "fold" }, 0),
    { type: "award", seat: hero, amount: 135, potIndex: 0 },
    { type: "hand-end", handId },
  ]);
}

/** 对手面对 cbet 弃牌的记录（喂出高 foldToCbet） */
function oppFoldsToCbet(handId: number, hero: SeatIndex, opp: SeatIndex, raiser: SeatIndex): Observation {
  return endObs(handId, hero, [
    { type: "hand-start", handId, button: 3, seats: SEATS6 },
    { type: "post-blind", seat: 4, kind: "sb", amount: 5 },
    { type: "post-blind", seat: 5, kind: "bb", amount: 10 },
    act(0, "preflop", { type: "fold" }, 0),
    act(1, "preflop", { type: "fold" }, 0),
    act(raiser, "preflop", { type: "raise", to: 30 }, 30),
    act(3, "preflop", { type: "fold" }, 0),
    act(opp, "preflop", { type: "call" }, 30),
    act(hero, "preflop", { type: "fold" }, 0),
    { type: "board", street: "flop", cards: ["Ah", "7d", "2c"] },
    act(opp, "flop", { type: "check" }, 0),
    act(raiser, "flop", { type: "bet", to: 40 }, 40),
    act(opp, "flop", { type: "fold" }, 0),
    { type: "award", seat: raiser, amount: 115, potIndex: 0 },
    { type: "hand-end", handId },
  ]);
}

/** hero 输掉一个大底池的记录（tilt 触发用） */
function heroBigLoss(handId: number, hero: SeatIndex, lossChips: number): Observation {
  return endObs(handId, hero, [
    { type: "hand-start", handId, button: 3, seats: SEATS6 },
    { type: "post-blind", seat: 4, kind: "sb", amount: 5 },
    { type: "post-blind", seat: 5, kind: "bb", amount: 10 },
    act(hero, "preflop", { type: "raise", to: lossChips }, lossChips),
    act(1, "preflop", { type: "call" }, lossChips),
    { type: "board", street: "flop", cards: ["Ah", "7d", "2c"] },
    { type: "board", street: "turn", cards: ["Ah", "7d", "2c", "5s"] },
    { type: "board", street: "river", cards: ["Ah", "7d", "2c", "5s", "Kd"] },
    { type: "showdown", seat: 1, cards: ["7s", "7h"] },
    { type: "award", seat: 1, amount: lossChips * 2 + 15, potIndex: 0 },
    { type: "hand-end", handId },
  ]);
}

/** hero 小赢一手的记录（对照组） */
function heroSmallWin(handId: number, hero: SeatIndex): Observation {
  return endObs(handId, hero, [
    { type: "hand-start", handId, button: 3, seats: SEATS6 },
    { type: "post-blind", seat: 4, kind: "sb", amount: 5 },
    { type: "post-blind", seat: 5, kind: "bb", amount: 10 },
    act(hero, "preflop", { type: "raise", to: 30 }, 30),
    act(1, "preflop", { type: "fold" }, 0),
    { type: "award", seat: hero, amount: 45, potIndex: 0 },
    { type: "hand-end", handId },
  ]);
}

function actionRate(bot: Bot, obs: Observation, rng: Rng, n: number, match: (a: Action) => boolean): number {
  let hit = 0;
  for (let i = 0; i < n; i++) if (match(bot.decide(obs, rng).action)) hit++;
  return hit / n;
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    cov += (xs[i]! - mx) * (ys[i]! - my);
    vx += (xs[i]! - mx) ** 2;
    vy += (ys[i]! - my) ** 2;
  }
  return vx === 0 || vy === 0 ? 0 : cov / Math.sqrt(vx * vy);
}

// ---------- 画像对比 ----------

describe("风格 Bot 画像", () => {
  it("同一 vs-开池局面：岩石弃最弱的牌、鱼宽跟注、疯子加注最多", () => {
    const obs = vsOpenObs(["8h", "6h"]); // 86s：边缘牌
    const rng = seededRng(11);
    const rock = createStyleBot({ persona: "rock", difficulty: "normal" });
    const fish = createStyleBot({ persona: "fish", difficulty: "normal" });
    const maniac = createStyleBot({ persona: "maniac", difficulty: "normal" });
    const isRaise = (a: Action) => a.type === "raise";
    const isFold = (a: Action) => a.type === "fold";
    expect(actionRate(rock, obs, rng, 300, isFold)).toBeGreaterThan(0.9);
    expect(actionRate(fish, obs, rng, 300, isFold)).toBeLessThan(0.4);
    expect(actionRate(maniac, obs, rng, 300, isRaise)).toBeGreaterThan(actionRate(rock, obs, rng, 300, isRaise));
  });

  it("同种子同局面决策可复现（范围驱动，不是每次独立掷骰）", () => {
    const obs = vsOpenObs(["Ah", "Qs"]);
    const bot = createStyleBot({ persona: "reg", difficulty: "normal" });
    const a = bot.decide(obs, seededRng(99)).action;
    const b = bot.decide(obs, seededRng(99)).action;
    expect(b).toEqual(a);
  });
});

// ---------- 对手建模 ----------

describe("对手建模（6.4.1）", () => {
  const WEAK: [Card, Card] = ["7c", "2d"];

  it("hard：对手被 3bet 弃牌多 → 垃圾牌 3bet 诈唬明显增多；easy 不调整", () => {
    const hard = createStyleBot({ persona: "reg", difficulty: "hard" });
    const easyFed = createStyleBot({ persona: "reg", difficulty: "easy" });
    const easyUnfed = createStyleBot({ persona: "reg", difficulty: "easy" });
    for (let i = 0; i < 24; i++) {
      const rec = openerFoldsTo3bet(i + 1, 5, 1); // seat1 开池后对 hero 的 3bet 弃牌
      hard.onHandEnd!(rec);
      easyFed.onHandEnd!(rec);
    }
    const obs = vsOpenObs(WEAK);
    const isRaise = (a: Action) => a.type === "raise";
    const rHard = actionRate(hard, obs, seededRng(5), 400, isRaise);
    const rEasyFed = actionRate(easyFed, obs, seededRng(5), 400, isRaise);
    const rEasyUnfed = actionRate(easyUnfed, obs, seededRng(5), 400, isRaise);
    expect(rHard).toBeGreaterThan(rEasyFed + 0.05); // hard 利用破绽
    expect(Math.abs(rEasyFed - rEasyUnfed)).toBeLessThan(0.03); // easy 喂不喂都一样：不调整
  });

  it("hard：对手面对 cbet 弃牌多 → 翻牌圈空气诈唬增多", () => {
    const hard = createStyleBot({ persona: "reg", difficulty: "hard" });
    const easy = createStyleBot({ persona: "reg", difficulty: "easy" });
    for (let i = 0; i < 20; i++) {
      const rec = oppFoldsToCbet(i + 1, 5, 1, 2); // seat1 面对 seat2 的 cbet 总弃牌
      hard.onHandEnd!(rec);
      easy.onHandEnd!(rec);
    }
    // hero 在翻牌圈无下注机会：seat1 还在牌局里（它是 live opponent）
    const obs = makeObs({
      street: "flop",
      holeCards: WEAK,
      board: ["Ah", "9d", "4c"],
      pot: 80,
      legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
      events: [
        { type: "hand-start", handId: 100, button: 3, seats: SEATS6 },
        { type: "board", street: "flop", cards: ["Ah", "9d", "4c"] },
      ],
    });
    const isBet = (a: Action) => a.type === "bet";
    const rHard = actionRate(hard, obs, seededRng(6), 400, isBet);
    const rEasy = actionRate(easy, obs, seededRng(6), 400, isBet);
    expect(rHard).toBeGreaterThan(rEasy + 0.08);
  });
});

// ---------- tilt ----------

describe("tilt（6.4.1）", () => {
  it("输掉大底池后：鱼面对开池的诈唬加注率显著上升，对照组几乎为零", () => {
    const tiltBot = createStyleBot({ persona: "fish", difficulty: "normal" });
    const calmBot = createStyleBot({ persona: "fish", difficulty: "normal" });
    const obs = vsOpenObs(["7c", "2d"]); // 垃圾牌面对开池：tilt 时范围变松更凶
    const isRaise = (a: Action) => a.type === "raise";
    const rng = seededRng(21);
    let tiltRaise = 0;
    let calmRaise = 0;
    const N = 400;
    for (let i = 0; i < N; i++) {
      // 每手：一个吃大亏，一个吃小赢，然后在同一局面决策一次
      tiltBot.onHandEnd!(heroBigLoss(i + 1, 5, 350));
      calmBot.onHandEnd!(heroSmallWin(i + 1, 5));
      if (isRaise(tiltBot.decide(obs, rng).action)) tiltRaise++;
      if (isRaise(calmBot.decide(obs, rng).action)) calmRaise++;
    }
    // 鱼 tilt.prob=0.5：大亏后按概率进入 tilt，诈唬加注率应显著高于对照
    expect(tiltRaise / N).toBeGreaterThan(calmRaise / N + 0.06);
  });
});

// ---------- 下注尺度破绽 ----------

describe("下注尺度破绽（6.4.1）", () => {
  const MONSTER_OBS = makeObs({
    street: "flop",
    holeCards: ["5s", "5h"],
    board: ["5d", "5c", "9h"],
    pot: 100,
    legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    events: [{ type: "board", street: "flop", cards: ["5d", "5c", "9h"] }],
  });
  const WEAK_OBS = makeObs({
    street: "flop",
    holeCards: ["7c", "2d"],
    board: ["5d", "5c", "9h"], // 牌面两对，自己只是高牌 → weak
    pot: 100,
    legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
    events: [{ type: "board", street: "flop", cards: ["5d", "5c", "9h"] }],
  });

  function betSizes(bot: Bot, obs: Observation, n: number): number[] {
    const rng = seededRng(31);
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = bot.decide(obs, rng).action;
      if (a.type === "bet") out.push(a.to);
    }
    return out;
  }

  it("鱼：强牌大注、弱牌小注（尺度跟牌力走）", () => {
    const fish = createStyleBot({ persona: "fish", difficulty: "normal" });
    const big = betSizes(fish, MONSTER_OBS, 600);
    const small = betSizes(fish, WEAK_OBS, 2000);
    expect(big.length).toBeGreaterThan(100);
    expect(small.length).toBeGreaterThan(30);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(big)).toBeGreaterThan(mean(small) + 20);
  });

  it("老手：尺度与牌力无关（同一尺度下牌力分布接近）", () => {
    const reg = createStyleBot({ persona: "reg", difficulty: "normal" });
    const big = betSizes(reg, MONSTER_OBS, 800);
    const small = betSizes(reg, WEAK_OBS, 2500);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    // reg 的尺度由 rng 在固定档位里选，与强度无关 → 两手牌的平均尺度应接近
    expect(Math.abs(mean(big) - mean(small))).toBeLessThan(12);
  });
});

// ---------- 思考时间破绽 ----------

describe("思考时间破绽（6.4.1）", () => {
  // 五档强度的局面（air/weak/medium/strong/monster），其余字段一致
  const SPOTS: { idx: number; obs: Observation }[] = [
    {
      idx: 0,
      obs: makeObs({
        street: "flop", holeCards: ["7c", "2d"], board: ["As", "Kd", "9h"], pot: 100,
        legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
        events: [{ type: "board", street: "flop", cards: ["As", "Kd", "9h"] }],
      }),
    },
    {
      idx: 1,
      obs: makeObs({
        street: "flop", holeCards: ["5s", "6d"], board: ["As", "Kd", "5c"], pot: 100,
        legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
        events: [{ type: "board", street: "flop", cards: ["As", "Kd", "5c"] }],
      }),
    },
    {
      idx: 2,
      obs: makeObs({
        street: "flop", holeCards: ["9d", "Tc"], board: ["As", "7d", "9h"], pot: 100,
        legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
        events: [{ type: "board", street: "flop", cards: ["As", "7d", "9h"] }],
      }),
    },
    {
      idx: 3,
      obs: makeObs({
        street: "flop", holeCards: ["Ad", "Kh"], board: ["As", "7d", "9h"], pot: 100,
        legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
        events: [{ type: "board", street: "flop", cards: ["As", "7d", "9h"] }],
      }),
    },
    {
      idx: 4,
      obs: makeObs({
        street: "flop", holeCards: ["5s", "5h"], board: ["5d", "5c", "9h"], pot: 100,
        legal: { seat: 5, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 10, max: 1000 } },
        events: [{ type: "board", street: "flop", cards: ["5d", "5c", "9h"] }],
      }),
    },
  ];

  function thinkSamples(bot: Bot, perSpot: number): { xs: number[]; ys: number[] } {
    const xs: number[] = [];
    const ys: number[] = [];
    const rng = seededRng(41);
    for (const s of SPOTS) {
      for (let i = 0; i < perSpot; i++) {
        xs.push(s.idx);
        ys.push(bot.decide(s.obs, rng).thinkMs);
      }
    }
    return { xs, ys };
  }

  it("鱼：thinkMs 与牌力分档正相关（r > 0.3，时间泄露牌力）", () => {
    const fish = createStyleBot({ persona: "fish", difficulty: "normal" });
    const { xs, ys } = thinkSamples(fish, 120);
    const r = pearson(xs, ys);
    expect(r).toBeGreaterThan(0.3);
  });

  it("老手：thinkMs 与牌力分档无关（|r| < 0.1，刻意不带信息）", () => {
    const reg = createStyleBot({ persona: "reg", difficulty: "normal" });
    const { xs, ys } = thinkSamples(reg, 120);
    const r = pearson(xs, ys);
    expect(Math.abs(r)).toBeLessThan(0.1);
  });

  it("思考时间在 0.5–4 秒区间（PLAN 9.3）", () => {
    for (const p of ["rock", "maniac", "fish", "reg"] as const) {
      const bot = createStyleBot({ persona: p, difficulty: "normal" });
      const rng = seededRng(7);
      for (const s of SPOTS) {
        for (let i = 0; i < 30; i++) {
          const t = bot.decide(s.obs, rng).thinkMs;
          expect(t).toBeGreaterThanOrEqual(500);
          expect(t).toBeLessThanOrEqual(4000);
        }
      }
    }
  });
});

// ---------- 观测隔离 & 合法性 ----------

describe("风格 Bot 对局", () => {
  it("混桌 1500 手：无非法动作、筹码守恒（走 botView 观测隔离通道）", () => {
    const seats: SeatSpec[] = [
      { seat: 0, bot: createStyleBot({ persona: "rock", difficulty: "normal" }), stack: 1000 },
      { seat: 1, bot: createStyleBot({ persona: "maniac", difficulty: "normal" }), stack: 1000 },
      { seat: 2, bot: createStyleBot({ persona: "fish", difficulty: "normal" }), stack: 1000 },
      { seat: 3, bot: createStyleBot({ persona: "reg", difficulty: "hard" }), stack: 1000 },
      { seat: 4, bot: createStyleBot({ persona: "fish", difficulty: "easy" }), stack: 1000 },
      { seat: 5, bot: createNoviceBot(), stack: 1000 },
    ];
    const res = runHands({ config: CFG, seats, hands: 1500, rng: seededRng(77) });
    expect(res.handsPlayed).toBe(1500);
    expect(res.illegalActions).toBe(0);
    const total = Object.values(res.netChips).reduce((a, b) => a + b, 0);
    expect(total).toBe(0);
  });
});
