import { describe, expect, it } from "vitest";
import { createAdvisor } from "@pp/advisor";
import { describeHand, seededRng } from "@pp/evaluator";
import { solve } from "@pp/solver";
import { explainForHud } from "../src/hud/explain";
import { betContextOf, buildChoices, isLegal } from "../src/table/choices";
import { compareProfile, isProfile, profiles } from "../src/training/exploit";
import { lateExplanation } from "../src/training/lateCoach";
import { generateSpots, FLOP_SCENARIOS, LATE_BET_SIZES } from "../src/training/spots";
import { dueSpots, getSpot, recordDecision, resetTrainingStoreForTests } from "../src/training/store";
import { leakReport } from "../src/training/leaks";
import { loadProgressState } from "../src/learn/storage";

function advisor() {
  return createAdvisor({ solver: { solve }, scenarios: [...FLOP_SCENARIOS], solveLibOptions: { lib: "lib" } });
}

describe("转河快练", () => {
  it.each(["turn", "river", "exploit"] as const)("%s 生成可重现、无重复且只有公开行动的整组局面", async (origin) => {
    const generate = () => generateSpots({ count: 20, origins: [origin], rng: seededRng(1229) });
    const spots = await generate();
    expect(new Set(spots.map((s) => s.id)).size).toBe(20);
    expect(await generate()).toEqual(spots);
    for (const { obs, topic, heroSeat } of spots) {
      expect(obs.street).toBe(origin === "turn" ? "turn" : "river");
      expect(obs.toAct).toBe(heroSeat);
      expect(obs.legal).toBeTruthy();
      expect(obs).not.toHaveProperty("deck");
      expect(obs.seats.every((s) => !("holeCards" in s))).toBe(true);
      expect(obs.events.some((e) => e.type === "showdown")).toBe(false);
      const cards = [...obs.board, ...obs.holeCards!];
      expect(new Set(cards).size).toBe(origin === "turn" ? 6 : 7);
      const flop = obs.events.flatMap((e) => e.type === "action" && e.street === "flop" ? [e.action.type] : []);
      expect(flop).toEqual(topic === "delayed" ? ["check", "check"] : ["bet", "call"]);
      if (topic === "flush") expect(describeHand(cards).category).toBe("flush");
      if (topic === "paired") expect(new Set(obs.board.map((c) => c[0])).size).toBe(3);
      if (topic === "blocker") {
        expect(obs.holeCards).toContain("Ac");
        expect(obs.board.filter((c) => c[1] === "c")).toHaveLength(3);
      }
      if (topic === "catch" || topic === "maniac") expect(obs.legal?.betRange).toBeNull();
    }
  });

  it("首页河牌价值下注与诈唬、抓诈两个入口分别出题，每日训练能同时覆盖两项", async () => {
    const topics = async (...focusConceptIds: string[]) => {
      const spots = await generateSpots({ count: 6, origins: ["river"], focusConceptIds, rng: seededRng(128) });
      return new Set(spots.map((s) => s.topic));
    };
    expect(await topics("river")).toEqual(new Set(["thin", "blocker"]));
    expect(await topics("river.bluffcatch")).toEqual(new Set(["catch"]));
    expect(await topics("river", "river.bluffcatch")).toEqual(new Set(["thin", "blocker", "catch"]));
  });

  it("八类题逐题命中真实 L3，错误动作进入错题本和对应街道的漏洞报告", async () => {
    resetTrainingStoreForTests();
    const live = advisor();
    const turn = await generateSpots({ count: 5, origins: ["turn"], rng: seededRng(12) });
    const river = await generateSpots({ count: 3, origins: ["river"], rng: seededRng(12) });
    expect(new Set([...turn, ...river].map((s) => s.topic))).toEqual(
      new Set(["paired", "brick", "flush", "barrel", "delayed", "thin", "catch", "blocker"]));
    const mistakes = [];
    for (const spot of [...turn, ...river]) {
      const { obs } = spot;
      const advice = await live.advise(obs);
      expect(advice.layer).toBe("L3");
      expect(advice.libHit).toBe(true);
      const lesson = lateExplanation(spot, await explainForHud(advice, obs, "simple"));
      expect(lesson.mantra?.id).toBe(spot.topic);
      expect(lesson.counterfactual).toHaveLength(1);
      expect(lesson.chain.some((step) => step.id === "action-ev")).toBe(true);
      if (spot.topic === "catch") {
        expect(lesson.reason).toContain("38.2%");
        expect(lesson.chain.some((step) => step.id === "fb.verdict")).toBe(false);
      }
      const choices = buildChoices(betContextOf(obs)!, obs.street, advice, LATE_BET_SIZES);
      expect(choices.every((c) => isLegal(c.action, obs.legal!))).toBe(true);
      const worst = choices.reduce((a, b) => (a.lossBb ?? 0) > (b.lossBb ?? 0) ? a : b);
      const log = await recordDecision({ kind: "drill", spot, advice, action: worst.action, now: 1000 });
      if (log.grade === "mistake" || log.grade === "blunder") {
        expect((await getSpot(spot.id))?.obs).toEqual(obs);
        mistakes.push(log);
      }
    }
    expect(new Set(mistakes.map((m) => m.street))).toEqual(new Set(["turn", "river"]));
    expect((await loadProgressState()).wrongbook.items).toHaveLength(mistakes.length);
    expect(await dueSpots(1001, 20)).toHaveLength(mistakes.length);
    const report = leakReport(mistakes, { now: 1001 });
    expect(report.reduce((sum, row) => sum + row.mistakes, 0)).toBe(mistakes.length);
    live.dispose?.();
  });

  it("剥削增益相对同一画像下的 GTO 混合策略，L4 无基准时不估算", async () => {
    const live = advisor();
    const spots = await generateSpots({ count: 3, origins: ["exploit"], rng: seededRng(12) });
    expect(new Set(spots.map((s) => s.topic))).toEqual(new Set(Object.keys(profiles)));
    for (const { obs, topic } of spots) {
      if (!isProfile(topic)) throw new Error("Missing profile");
      const advice = await live.advise(obs);
      const choices = buildChoices(betContextOf(obs)!, obs.street, advice, LATE_BET_SIZES);
      expect(compareProfile(topic, obs, { ...advice, layer: "L4" }, choices)).toBeNull();
      const result = compareProfile(topic, obs, advice, choices)!;
      const weighted = choices.reduce((sum, c) => sum + (c.freq ?? 0) * result.evs.get(c.key)!, 0);
      expect(result.baseline).toBeCloseTo(weighted, 4);
      expect(result.gain).toBeCloseTo(Math.max(...result.evs.values()) - weighted, 4);
      expect(result.gain).toBeGreaterThan(0);
      if (topic === "station") expect(result.best.kind).toBe("allin");
      if (topic === "nit") expect(result.best.key).toBe("bet:2366");
      if (topic === "maniac") {
        expect(result.best.kind).toBe("call");
        expect(result.evs.get("fold")).toBe(0);
        expect(result.bestEv).toBeCloseTo((0.55 * obs.pot - 0.45 * obs.legal!.callAmount) / obs.bigBlind);
      }
    }
    live.dispose?.();
  });
});
