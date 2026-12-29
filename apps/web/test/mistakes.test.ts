import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTable, observe, sitDown, startHand } from "@pp/engine";
import { seededRng } from "@pp/evaluator";
import type { Advice } from "@pp/advisor";
import type { DecisionLog, TrainingSpot } from "../src/training/types";
import {
  clearMistakes, listDecisionLogs, listMistakes, loadLeakRadar, makeSpotFromObs,
  recordDecision, recordProfileDecision, resetTrainingStoreForTests,
} from "../src/training/store";

let table = createTable({ maxSeats: 6, smallBlind: 1, bigBlind: 2 });
table = sitDown(table, 0, { playerId: "a", name: "A", stack: 200 });
table = sitDown(table, 1, { playerId: "b", name: "B", stack: 200 });
table = startHand(table, seededRng(8));
const hero = table.hand!.toAct!;
const spot = makeSpotFromObs(observe(table, hero), hero, "preflop");
const profile: TrainingSpot = {
  ...spot, id: "station-1", origin: "exploit", topic: "station",
  obs: { ...spot.obs, street: "river", board: ["As", "Kc", "6h", "2d", "4s"] },
};
const advice: Advice = {
  layer: "L1", approx: false, approximations: [], offGtoLine: false, ranges: {},
  timing: { totalMs: 1, solveMs: 0 },
  spot: {
    source: "L1", approximate: false, approximations: [], pot: 3, bigBlind: 2,
    actions: [{ action: { kind: "fold" }, freq: 1, ev: null }],
  },
};

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  resetTrainingStoreForTests();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetTrainingStoreForTests();
});

it("串行记录可信决策，L4 不打断连对，再错归零，重载后连对两次移除", async () => {
  const wrong = () => recordDecision({ kind: "table", spot, advice, action: { type: "call" } });
  const right = () => recordDecision({ kind: "drill", spot, advice, action: { type: "fold" } });
  await Promise.all([wrong(), right(), wrong()]);
  expect(await listMistakes()).toMatchObject([{ streak: 0, spot: { obs: spot.obs } }]);
  await right();
  resetTrainingStoreForTests();
  await recordDecision({
    kind: "drill", spot, action: { type: "call" },
    advice: { ...advice, layer: "L4", spot: { ...advice.spot, source: "L4" } },
  });
  expect(await listMistakes()).toMatchObject([{ streak: 1 }]);
  await right();
  resetTrainingStoreForTests();
  expect(await listMistakes()).toEqual([]);
});

it("画像以小于 0.005bb 判对，独立持久化，清空队列保留雷达", async () => {
  for (const loss of [NaN, Infinity, -1]) await recordProfileDecision(profile, loss);
  await recordProfileDecision(spot, 1);
  await recordProfileDecision(profile, 0.005);
  await recordProfileDecision(profile, 0.004);
  resetTrainingStoreForTests();
  expect(await listMistakes()).toEqual([{ spot: profile, streak: 1 }]);
  await recordProfileDecision(profile, 0);
  expect(await listMistakes()).toEqual([]);
  await recordProfileDecision({ ...profile, topic: "nit", id: "nit-1" }, 1);
  await clearMistakes();
  resetTrainingStoreForTests();
  expect(await listMistakes()).toEqual([]);
  expect(await listDecisionLogs()).toEqual([]);
  const radar = await loadLeakRadar();
  expect(radar.streets.every((row) => !row.decisions)).toBe(true);
  expect(radar.opponents).toEqual([
    { id: "gto", decisions: 0, correct: 0, lossBb: null },
    { id: "station", decisions: 3, correct: 2, lossBb: expect.closeTo(0.009) },
    { id: "nit", decisions: 1, correct: 0, lossBb: 1 },
    { id: "maniac", decisions: 0, correct: 0, lossBb: null },
  ]);
});

it("损坏、不可读和写满均回退内存", async () => {
  vi.stubGlobal("localStorage", {
    getItem: () => "{",
    setItem: () => { throw new Error("quota"); },
  });
  await recordProfileDecision(profile, 1);
  expect(await listMistakes()).toHaveLength(1);
  vi.stubGlobal("localStorage", undefined);
  resetTrainingStoreForTests();
  await recordProfileDecision(profile, 1);
  await recordProfileDecision(profile, 0);
  expect(await listMistakes()).toEqual([{ spot: profile, streak: 1 }]);
});

function seedIndexedDb(data: unknown) {
  const kv = new Map<string, unknown>([["training-data", data]]);
  function request(result: unknown) {
    const req = { result, onsuccess: () => {} };
    queueMicrotask(() => req.onsuccess());
    return req;
  }
  vi.stubGlobal("indexedDB", {
    open: () => request({
      transaction() {
        const tx = {
          oncomplete: () => {},
          objectStore: () => ({
            get: (key: string) => request(structuredClone(kv.get(key))),
            put(value: unknown, key: string) {
              kv.set(key, structuredClone(value));
              queueMicrotask(() => tx.oncomplete());
            },
          }),
        };
        return tx;
      },
    }),
  });
  resetTrainingStoreForTests();
}

it("localStorage 配额用尽后，重载优先恢复更新的 IndexedDB 记录", async () => {
  seedIndexedDb({ logs: [], spots: {} });
  await recordProfileDecision(profile, 1);
  vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => { throw new Error("quota"); });
  await recordProfileDecision(profile, 0);
  resetTrainingStoreForTests();
  expect(await listMistakes()).toEqual([{ spot: profile, streak: 1 }]);
});

it("旧库导入保留连对、跳过坏局面，清空后即使 localStorage 丢失也不复活", async () => {
  const now = Date.now();
  const log: DecisionLog = {
    at: now, kind: "table", spotId: spot.id, street: "preflop", conceptIds: [],
    source: "L1", grade: "mistake", evLossBb: null, evLossPotPct: null,
  };
  seedIndexedDb({
    spots: {
      [spot.id]: spot, bad: { id: "bad" },
      weak: { ...spot, id: "weak" }, skipped: { ...spot, id: "skipped" },
    },
    logs: [
      log, { ...log, grade: "ok" },
      { ...log, spotId: "weak", source: "L4" },
      { ...log, spotId: "skipped", grade: "ungraded" },
    ],
  });
  expect(await listMistakes()).toEqual([{ spot, streak: 1 }]);
  await clearMistakes();
  storage.clear();
  resetTrainingStoreForTests();
  expect(await listMistakes()).toEqual([]);
  expect(await listDecisionLogs()).toHaveLength(4);
});

it("14 天窗口过滤未来、过期和未评分，超过 2% 即使混合策略评 best 也算错", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const now = Date.now();
  const since = now - 14 * 86400000;
  const log: DecisionLog = {
    at: now, kind: "drill", spotId: spot.id, street: "preflop", conceptIds: [],
    source: "L1", grade: "best", evLossBb: null, evLossPotPct: null,
  };
  seedIndexedDb({
    spots: { [spot.id]: spot },
    logs: [
      log, { ...log, at: since - 1 }, { ...log, at: now + 1 },
      { ...log, grade: "ungraded" }, { ...log, source: "L4" },
      { ...log, at: since, street: "flop", source: "L2", evLossBb: 0, evLossPotPct: 2 },
      { ...log, street: "turn", source: "L3", grade: "blunder", evLossBb: NaN },
      { ...log, street: "turn", source: "L3", evLossBb: 1.2, evLossPotPct: 2.01 },
    ],
  });
  expect(await listMistakes()).toEqual([{ spot, streak: 0 }]);
  const radar = await loadLeakRadar();
  expect(radar.streets).toEqual([
    { id: "preflop", decisions: 1, correct: 1, lossBb: null },
    { id: "flop", decisions: 1, correct: 1, lossBb: 0 },
    { id: "turn", decisions: 2, correct: 0, lossBb: 1.2 },
    { id: "river", decisions: 0, correct: 0, lossBb: null },
  ]);
  expect(radar.opponents[0]).toEqual({ id: "gto", decisions: 4, correct: 2, lossBb: 1.2 });
});
