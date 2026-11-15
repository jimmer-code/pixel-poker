// T-24：自由桌 GTO 对手的纯 roster / 控制器测试。
// 覆盖：roster 持久化归一化（含坏数据回落）、GTO Bot 创建与共享 advisor、
// 异步 Bot（decideAsync/onHandStart）至少打完一手、advisor 失败/超时/非法动作的兜底。
import { describe, expect, it } from "vitest";
import { seededRng, type Rng } from "@pp/evaluator";
import type { Observation } from "@pp/engine";
import type { Advice } from "@pp/advisor";
import {
  createGtoBot,
  createNoviceBot,
  type AdvisorLike,
  type Bot,
  type BotDecision,
} from "@pp/bots";
import { GameController } from "../src/game/controller";
import {
  isTableRoster,
  normalizeRoster,
  opponentNames,
  rosterBots,
  seatNickname,
  NICKNAME_POOLS,
  type TableRoster,
} from "../src/game/roster";

const instant = (): Promise<void> => Promise.resolve();

async function waitFor(predicate: () => boolean, timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("测试等待超时");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** 立即返回固定策略（全 check）的假 advisor，记录 advise/prewarm 调用。 */
function stubAdvisor(): AdvisorLike & { calls: number; prewarms: number } {
  const state = { calls: 0, prewarms: 0 };
  return {
    get calls() {
      return state.calls;
    },
    get prewarms() {
      return state.prewarms;
    },
    async advise(obs: Observation): Promise<Advice> {
      state.calls++;
      expect(Object.isFrozen(obs)).toBe(true); // 控制器仍只给 botView 冻结视图
      return {
        spot: {
          source: "L4",
          approximate: true,
          approximations: ["测试桩"],
          actions: [{ action: { kind: "check" }, freq: 1, ev: null }],
          pot: obs.pot,
          bigBlind: obs.bigBlind,
        },
        layer: "L4",
        approx: true,
        approximations: ["测试桩"],
        offGtoLine: false,
        ranges: {},
        timing: { totalMs: 0, solveMs: 0 },
      };
    },
    prewarm() {
      state.prewarms++;
    },
  };
}

function noviceRow(): Bot[] {
  return [1, 2, 3, 4].map((seat) => createNoviceBot({ name: `新手·${seat}` }));
}

describe("GTO 阵容", () => {
  it("自选座位含 gto 能通过校验并持久化，坏数据回落默认阵容", () => {
    const roster: TableRoster = {
      mode: "custom",
      seats: ["gto", "rock", "gto", "novice", "reg"],
      difficulty: "hard",
    };
    expect(isTableRoster(roster)).toBe(true);
    expect(normalizeRoster(roster)).toEqual(roster);
    // 座位名现在是各风格昵称池里按座位号取的昵称（不再有「风格·座位号」）。
    expect(seatNickname("gto", 1)).toBe(NICKNAME_POOLS.gto[1]);
    const names = opponentNames(roster);
    expect(names).toHaveLength(5);
    expect(new Set(names).size).toBe(5);
    expect(names).toEqual([
      seatNickname("gto", 1),
      seatNickname("rock", 2),
      seatNickname("gto", 3),
      seatNickname("novice", 4),
      seatNickname("reg", 5),
    ]);

    // 坏数据：未知风格 / 座位数不对 / 非对象 → 全部回落新手桌
    expect(isTableRoster({ ...roster, seats: ["gto", "bogus", "reg", "fish", "novice"] })).toBe(
      false,
    );
    expect(normalizeRoster({ ...roster, seats: ["gto", "bogus", "reg", "fish", "novice"] })).toEqual(
      normalizeRoster(null),
    );
    expect(normalizeRoster("{\"mode\":\"custom\"}")).toEqual(normalizeRoster(undefined));
  });

  it("rosterBots 给 gto 座位建 createGtoBot，多个 GTO 座位共享同一个 advisor", () => {
    let created = 0;
    const advisor = stubAdvisor();
    const bots = rosterBots(
      {
        mode: "custom",
        seats: ["gto", "rock", "gto", "novice", "reg"],
        difficulty: "hard",
      },
      {
        gtoAdvisor: () => {
          created++;
          return advisor;
        },
      },
    );
    expect(created).toBe(1);
    expect(bots.map((b) => b.kind)).toEqual(["gto", "style:rock", "gto", "novice", "style:reg"]);
    expect(bots[0]!.name).toBe(seatNickname("gto", 1));
    expect(bots[2]!.name).toBe(seatNickname("gto", 3));
  });
});

describe("异步 Bot（GTO）在控制器里", () => {
  it("decideAsync 路径至少能打完一手，onHandStart 预热被调用", async () => {
    const advisor = stubAdvisor();
    const bots = [createGtoBot({ advisor, name: "GTO·2" }), ...noviceRow()];
    const controller = new GameController({
      rng: seededRng(24),
      speed: "max",
      sleep: instant,
      bots,
      autoplay: { hands: 2 },
    });
    controller.start();
    await waitFor(() => controller.getSnapshot().done);

    const view = controller.getSnapshot();
    expect(view.handsPlayed).toBe(2);
    expect(view.errors).toEqual([]);
    expect(advisor.calls).toBeGreaterThan(0);
    expect(advisor.prewarms).toBeGreaterThanOrEqual(2); // 每手一次预热
    controller.stop();
  });

  it("advisor 抛错：退回同步 decide，记可见错误，牌局继续", async () => {
    const failing: AdvisorLike = {
      advise: () => Promise.reject(new Error("解库炸了")),
    };
    const bots = [createGtoBot({ advisor: failing, name: "GTO·2" }), ...noviceRow()];
    const controller = new GameController({
      rng: seededRng(25),
      speed: "max",
      sleep: instant,
      bots,
      autoplay: { hands: 1 },
    });
    controller.start();
    await waitFor(() => controller.getSnapshot().done);

    const view = controller.getSnapshot();
    expect(view.handsPlayed).toBe(1);
    expect(view.errors.some((e) => e.includes("异步决策失败"))).toBe(true);
    controller.stop();
  });

  it("advisor 永不返回：墙钟超时退回同步 decide，牌局继续", async () => {
    const hanging: AdvisorLike = {
      advise: () => new Promise<Advice>(() => {}), // 永不 resolve
    };
    const bots = [createGtoBot({ advisor: hanging, name: "GTO·2" }), ...noviceRow()];
    const controller = new GameController({
      rng: seededRng(26),
      speed: "max",
      sleep: instant,
      asyncDecideTimeoutMs: 40, // 测试用小超时；它是墙钟安全兜底，不受注入时钟影响
      bots,
      autoplay: { hands: 1 },
    });
    controller.start();
    await waitFor(() => controller.getSnapshot().done);

    const view = controller.getSnapshot();
    expect(view.handsPlayed).toBe(1);
    expect(view.errors.some((e) => e.includes("异步决策超时"))).toBe(true);
    controller.stop();
  });

  it("decideAsync 返回非法动作：记错误并用合法兜底动作继续", async () => {
    const illegalBot: Bot & { decideAsync(obs: Observation, rng: Rng): Promise<BotDecision> } = {
      kind: "illegal-async",
      name: "乱来·2",
      decideAsync: () =>
        Promise.resolve({ action: { type: "raise", to: 999_999 }, thinkMs: 0 }),
      decide: (obs, rng) => createNoviceBot({ name: "内部新手" }).decide(obs, rng),
    };
    const controller = new GameController({
      rng: seededRng(27),
      speed: "max",
      sleep: instant,
      bots: [illegalBot, ...noviceRow()],
      autoplay: { hands: 1 },
    });
    controller.start();
    await waitFor(() => controller.getSnapshot().done);

    const view = controller.getSnapshot();
    expect(view.handsPlayed).toBe(1);
    expect(view.errors.some((e) => e.includes("非法动作"))).toBe(true);
    controller.stop();
  });
});
