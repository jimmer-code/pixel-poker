import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import type { Advisor, Advice } from "@pp/advisor";
import type { Action, Observation } from "@pp/engine";
import { GameController } from "../src/game/controller";
import { listDecisionLogs, resetTrainingStoreForTests, trainingRecordStats } from "../src/training/store";

const actionFor = (view: Pick<Observation, "legal">): Action =>
  view.legal?.canCheck ? { type: "check" } : view.legal?.callAmount ? { type: "call" } : { type: "fold" };

const advisor: Advisor = {
  async advise(obs: Observation): Promise<Advice> {
    const action = actionFor(obs);
    const kind = action.type === "bet" || action.type === "raise" ? { kind: action.type, to: action.to } : { kind: action.type };
    return {
      spot: { source: "L1", approximate: false, approximations: [], actions: [{ action: kind, freq: 1, ev: null }], pot: obs.pot, bigBlind: obs.bigBlind },
      layer: "L1", approx: false, approximations: [], offGtoLine: false, ranges: {}, timing: { totalMs: 0, solveMs: 0 },
    };
  },
  prewarm() {},
};

describe("controller training integration", () => {
  it("记录数等于收到 advice 的 hero 决策数", async () => {
    (globalThis as { __PP_EXPLAIN__?: unknown }).__PP_EXPLAIN__ = {
      explain: () => ({ headline: "x", reason: "x", freqBar: [], mixed: false, chain: [], numbers: {}, source: "L1", approx: false, approximations: [] }),
      explainDecision: () => ({ grade: "best", mixed: false, heroAction: { kind: "check", label: "过牌" }, bestLabel: "过牌", reason: [], evLossBb100: null, evLossPotPct: null, numbers: {}, notes: [] }),
    };
    resetTrainingStoreForTests();
    const controller = new GameController({ rng: seededRng(35), speed: "max", sleep: () => Promise.resolve(), coachAdvisor: advisor, coachEnabled: true });
    controller.start();
    let actedWithAdvice = 0;
    const started = Date.now();
    while (controller.getSnapshot().handsPlayed < 5) {
      if (Date.now() - started > 10_000) throw new Error("controller test timeout");
      const view = controller.getSnapshot();
      if (view.needsRebuy) {
        controller.rebuy();
      } else if (view.waitingForHero && view.legal && view.advice) {
        if (controller.act(actionFor(view))) actedWithAdvice += 1;
        else await new Promise((resolve) => setTimeout(resolve, 0));
      } else {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    controller.stop();
    delete (globalThis as { __PP_EXPLAIN__?: unknown }).__PP_EXPLAIN__;
    const logs = await listDecisionLogs({ kind: "table" });
    expect(logs).toHaveLength(actedWithAdvice);
    expect(actedWithAdvice).toBeGreaterThan(0);
  });

  it("hero 先行动时，迟到但对应同一 obs 的 advice 仍会记录", async () => {
    let releaseAdvice: (() => void) | undefined;
    const delayed: Advisor = {
      advise: (obs) => new Promise<Advice>((resolve) => {
        releaseAdvice = () => {
          const action = actionFor(obs);
          const kind = action.type === "bet" || action.type === "raise" ? { kind: action.type, to: action.to } : { kind: action.type };
          resolve({
            spot: { source: "L1", approximate: false, approximations: [], actions: [{ action: kind, freq: 1, ev: null }], pot: obs.pot, bigBlind: obs.bigBlind },
            layer: "L1", approx: false, approximations: [], offGtoLine: false, ranges: {}, timing: { totalMs: 0, solveMs: 0 },
          });
        };
      }),
      prewarm() {},
    };
    resetTrainingStoreForTests();
    const controller = new GameController({ rng: seededRng(36), speed: "max", sleep: () => Promise.resolve(), coachAdvisor: delayed, coachEnabled: true });
    controller.start();
    const started = Date.now();
    while (!controller.getSnapshot().waitingForHero) {
      if (Date.now() - started > 5_000) throw new Error("delayed advice test timeout");
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const view = controller.getSnapshot();
    expect(view.legal).not.toBeNull();
    expect(controller.act(actionFor(view))).toBe(true);
    releaseAdvice?.();
    for (let i = 0; i < 100 && (await listDecisionLogs({ kind: "table" })).length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    controller.stop();
    expect(await listDecisionLogs({ kind: "table" })).toHaveLength(1);
    expect(trainingRecordStats().lateAdviceDrops).toBe(0);
  });
});
