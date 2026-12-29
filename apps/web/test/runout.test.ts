import { afterEach, describe, expect, it, vi } from "vitest";
import { createNodeAdvisor, type Advice } from "@pp/advisor";
import type { Observation } from "@pp/engine";
import { parseRange, seededRng, type Card } from "@pp/evaluator";
import { generateSpots } from "../src/training/spots";
import {
  calculatorRunout, drillRunout, runoutCards, startRunouts, type RunoutCell,
} from "../src/training/runout";
import { matchesTexture } from "../src/training/cardTexture";
import { solveRunout } from "../src/training/runoutSolve";

const hero: [Card, Card] = ["Ks", "As"];
const flop: Card[] = ["Qs", "Js", "2d"];
const turn: Card[] = [...flop, "4c"];
const villain: [Card, Card] = ["Qh", "Qc"];

describe("发牌矩阵", () => {
  it("持续下注题排除手中的 Jd，余下 46 张河牌都可选", async () => {
    const spots = await generateSpots({ count: 5, origins: ["turn"], rng: seededRng(35) });
    const { obs } = spots.find((spot) => spot.topic === "barrel")!;
    expect(obs.holeCards).toContain("Jd");
    expect(obs.board).not.toContain("Jd");
    const input = calculatorRunout(obs.holeCards!, obs.board, null, parseRange("TT,QQ"), 10)!;
    expect(runoutCards(input)).toHaveLength(46);
  });

  it("高牌、同花和顺子张按公共牌判断，A 兼作低张", () => {
    expect(matchesTexture(flop, "Kd", "high")).toBe(true);
    expect(matchesTexture(flop, "Qd", "high")).toBe(false);
    expect(matchesTexture(flop, "3s", "flush")).toBe(true);
    expect(matchesTexture(flop, "3d", "flush")).toBe(false);
    expect(matchesTexture(["As", "2h", "9d"], "3c", "straight")).toBe(true);
    expect(matchesTexture(["2h", "5d", "9d"], "Ac", "straight")).toBe(true);
    expect(matchesTexture(flop, "Jc", "straight")).toBe(false);
    expect(matchesTexture(flop, "6c", "straight")).toBe(false);
  });

  it("从真实翻牌题的 L2 范围生成转牌策略", async () => {
    const [spot] = await generateSpots({ count: 1, origins: ["flop"], rng: seededRng(123) });
    const advisor = createNodeAdvisor({ solver: null });
    const advice = await advisor.advise(spot!.obs);
    expect(advice.layer).toBe("L2");
    const input = drillRunout(spot!.obs, advice)!;
    expect(input.heroRange).toContain(",");
    expect(input.villainRange).toContain(",");
    expect(runoutCards(input)).toHaveLength(47);
    const cell = await solveRunout(input, runoutCards(input)[0]!);
    expect(cell.actions.reduce((sum, a) => sum + a.freq, 0)).toBeCloseTo(1);
    advisor.dispose?.();
  });

  it("扣除已知牌和范围中的必持牌，拒绝空范围和河牌局面", () => {
    const input = calculatorRunout(hero, flop, villain, null, 7.25)!;
    expect(input.pot / input.bigBlind).toBe(7.25);
    expect(input.effectiveStack / input.bigBlind).toBe(100);
    expect(runoutCards(input)).toHaveLength(45);
    for (const card of [...hero, ...flop, ...villain]) expect(runoutCards(input)).not.toContain(card);
    const range = parseRange("AsKd,QhQc,QhQd");
    const cards = runoutCards(calculatorRunout(hero, turn, null, range, 5)!);
    expect(cards).toHaveLength(45);
    expect(cards).not.toContain("Qh");
    expect(cards).toContain("Qc");
    expect(calculatorRunout(hero, turn, null, parseRange("AsKd"), 5)).toBeNull();
    expect(calculatorRunout(hero, [...turn, "Ts"], villain, null, 5)).toBeNull();
  });

  it("WASM 转牌求解返回实际手牌过牌与两个下注尺度的频率和 EV", async () => {
    const input = calculatorRunout(hero, flop, villain, null, 10)!;
    const cell = await solveRunout(input, "Ts");
    expect(cell.actions.map((a) => a.amountBb)).toEqual([0, 3.3, 7.5]);
    expect(cell.actions.reduce((sum, a) => sum + a.freq, 0)).toBeCloseTo(1);
    expect(cell.attack).toBeCloseTo(1 - cell.actions[0]!.freq);
    expect(cell.evBb).toBeCloseTo(cell.actions.reduce((sum, a) => sum + a.freq * a.evBb, 0), 3);
    expect(cell.evBb).toBeCloseTo(10, 1);
    expect(Number.isFinite(cell.exploitabilityPct)).toBe(true);
  });

  it("跟注后按剩余筹码和位置求解对手过牌后的河牌节点", async () => {
    const obs = {
      seat: 7, button: 2, holeCards: hero, board: turn, bigBlind: 10, pot: 75,
      legal: { callAmount: 25 },
      seats: [{ seat: 7, stack: 300, inHand: true }, { seat: 5, stack: 400, inHand: true }],
    } as Observation;
    const advice = {
      ranges: { 7: parseRange("AsKs,AhKh"), 5: parseRange("QQ,TT") },
      rangeStrategy: {
        actions: [{ kind: "call" }],
        hands: [{ combo: "AsKs", weight: 1, freqs: [0.5], evs: null }],
      },
    } as unknown as Advice;
    const input = drillRunout(obs, advice)!;
    expect(input).toMatchObject({ position: "ip", pot: 100, effectiveStack: 275, heroRange: "AhKh,AsKs:0.5" });
    const cell = await solveRunout(input, "Ts");
    expect(cell.actions.map((a) => a.kind)).toEqual(["check", "bet", "bet"]);
    expect(cell.evBb).toBeGreaterThan(9);
    expect(drillRunout({ ...obs, button: 5 }, advice)?.position).toBe("oop");
    expect(drillRunout({ ...obs, seats: [...obs.seats, obs.seats[0]!] }, advice)).toBeNull();
    expect(drillRunout({ ...obs, legal: { ...obs.legal!, callAmount: 300 } }, advice)).toBeNull();
  });
});

class MockWorker {
  static instances: MockWorker[] = [];
  constructor() { MockWorker.instances.push(this); }
  postMessage = vi.fn();
  terminate = vi.fn();
  onmessage!: (event: { data: RunoutCell | null }) => void;
}

describe("矩阵任务", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    MockWorker.instances = [];
  });

  it("串行派发、优先选牌、失败继续、取消后忽略迟到结果，按局面复用并淘汰缓存", async () => {
    vi.stubGlobal("Worker", MockWorker);
    const input = calculatorRunout(hero, turn, villain, null, 10)!;
    const receive = vi.fn();
    const fail = vi.fn();
    const task = startRunouts(input, receive, fail);
    await Promise.resolve();
    const worker = MockWorker.instances[0]!;
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    task.prioritize("Ts");
    worker.onmessage({ data: null });
    expect(fail).toHaveBeenCalledWith(runoutCards(input)[0]);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ input, card: "Ts" });
    const cell = await solveRunout(input, "Ts");
    worker.onmessage({ data: cell });
    task.dispose();
    expect(worker.terminate).toHaveBeenCalledOnce();
    worker.onmessage({ data: null });
    expect(fail).toHaveBeenCalledOnce();

    const again = startRunouts({ ...input }, receive, fail);
    await Promise.resolve();
    expect(receive).toHaveBeenCalledTimes(2);
    expect(receive).toHaveBeenLastCalledWith(cell);
    expect(MockWorker.instances[1]!.postMessage).toHaveBeenCalledWith({ input, card: runoutCards(input)[0] });
    again.dispose();
    for (let i = 1; i <= 8; i++) {
      const other = startRunouts({ ...input, pot: input.pot + i }, receive, fail);
      await Promise.resolve();
      other.dispose();
    }
    const evicted = startRunouts(input, receive, fail);
    await Promise.resolve();
    expect(receive).toHaveBeenCalledTimes(2);
    evicted.dispose();
  });
});
