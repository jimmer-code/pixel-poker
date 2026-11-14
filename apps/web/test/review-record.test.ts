import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Advice } from "@pp/advisor";
import type { HandHistory, Observation } from "@pp/engine";
import {
  MAX_RECORDS,
  clearHandRecords,
  compressRecord,
  expandRecord,
  listHandRecords,
  saveHandRecord,
  type HandRecord,
} from "../src/review/record";

/** 最小 localStorage 假实现（按 UTF-16 字符计配额，与浏览器同口径）。 */
class FakeStorage {
  private data = new Map<string, string>();
  constructor(private readonly quota = Infinity) {}
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    if (v.length > this.quota) throw new Error("QuotaExceededError");
    this.data.set(k, v);
  }
  removeItem(k: string): void {
    this.data.delete(k);
  }
  get size(): number {
    let n = 0;
    for (const v of this.data.values()) n += v.length;
    return n;
  }
}

const obs: Observation = {
  handId: 3,
  seat: 2,
  holeCards: ["Ac", "Jc"],
  board: ["Ah", "Kd", "Qc"],
  street: "flop",
  button: 2,
  smallBlind: 50,
  bigBlind: 100,
  seats: [
    { seat: 1, playerId: "b", name: "B", stack: 9750, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
    { seat: 2, playerId: "c", name: "C", stack: 9750, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
    { seat: 3, playerId: "d", name: "D", stack: 9000, committedThisStreet: 0, folded: true, allIn: false, inHand: false },
  ],
  pot: 550,
  toAct: 2,
  legal: { seat: 2, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 100, max: 9750 } },
  events: [],
};

const history: HandHistory = {
  id: 3,
  button: 2,
  config: { maxSeats: 6, smallBlind: 50, bigBlind: 100 },
  startingStacks: { 2: 10_000 },
  holeCards: { 2: ["Ac", "Jc"] },
  board: ["Ah", "Kd", "Qc"],
  events: [],
  finalStacks: { 2: 10_350 },
};

const advice: Advice = {
  spot: {
    source: "L2",
    approximate: false,
    approximations: [],
    actions: [
      { action: { kind: "check" }, freq: 0.5, ev: 100 },
      { action: { kind: "bet", to: 363, potPct: 0.66 }, freq: 0.5, ev: 100 },
    ],
    pot: 550,
    bigBlind: 100,
  },
  layer: "L2",
  approx: false,
  approximations: [],
  offGtoLine: false,
  ranges: {
    1: [
      { cards: ["Ah", "Kh"], weight: 0.98765 },
      { cards: ["Qd", "Jd"], weight: 0.12345 },
    ],
    2: [
      { cards: ["Ac", "Jc"], weight: 1 },
      { cards: ["7d", "2c"], weight: 0.33333 },
    ],
    // 已经弃牌的座位：落盘时丢掉
    3: [{ cards: ["9h", "9d"], weight: 0.5 }],
  },
  rangeStrategy: {
    actions: [
      { kind: "check" },
      { kind: "bet", to: 363, potPct: 0.66 },
    ],
    hands: [
      { combo: "AcJc", weight: 0.87654, freqs: [0.123456, 0.876544], evs: [100.1234, 99.9876] },
      { combo: "AhKh", weight: 0.5, freqs: [0.5, 0.5], evs: [1.1111, 2.2222] },
      { combo: "QdJd", weight: 0, freqs: [1, 0], evs: [0, 1] }, // weight 0 丢弃
    ],
  },
  timing: { totalMs: 1, solveMs: 0 },
};

function record(): HandRecord {
  return {
    v: 1,
    savedAt: 1_700_000_000_000,
    heroSeat: 2,
    history,
    decisions: [
      { obs: { ...obs, street: "preflop", board: [] }, advice: null, action: { type: "raise", to: 250 } },
      { obs, advice, action: { type: "check" } },
    ],
  };
}

beforeEach(() => {
  clearHandRecords();
  vi.unstubAllGlobals();
});

describe("record 压缩往返", () => {
  it("频率 / 权重 / EV 往返误差 ≤ 0.001", () => {
    const rec = record();
    const back = expandRecord(JSON.parse(JSON.stringify(compressRecord(rec))));
    const a = rec.decisions[1]!.advice!;
    const b = back.decisions[1]!.advice!;
    expect(b.rangeStrategy!.actions).toEqual(a.rangeStrategy!.actions);
    expect(b.rangeStrategy!.hands).toHaveLength(2);
    for (const hand of a.rangeStrategy!.hands.filter((h) => h.weight > 0)) {
      const got = b.rangeStrategy!.hands.find((h) => h.combo === hand.combo)!;
      expect(got).toBeDefined();
      expect(Math.abs(got.weight - hand.weight)).toBeLessThanOrEqual(0.001);
      for (let i = 0; i < hand.freqs.length; i++) {
        expect(Math.abs(got.freqs[i]! - hand.freqs[i]!)).toBeLessThanOrEqual(0.001);
      }
      for (let i = 0; i < (hand.evs?.length ?? 0); i++) {
        expect(Math.abs(got.evs![i]! - hand.evs![i]!)).toBeLessThanOrEqual(0.001);
      }
    }
    // 范围同样还原成组合 + 权重（弃牌座位被丢掉）
    expect(Object.keys(b.ranges).sort()).toEqual(["1", "2"]);
    const ak = b.ranges[1]!.find((wc) => wc.cards[0] === "Ah" && wc.cards[1] === "Kh")!;
    expect(ak.weight).toBeCloseTo(0.98765, 3);
    expect(b.ranges[2]!.find((wc) => wc.cards[0] === "7d" && wc.cards[1] === "2c")!.weight).toBeCloseTo(0.33333, 3);
    // 决策点其它字段原样保留
    expect(back.decisions[0]!.advice).toBeNull();
    expect(back.decisions[0]!.action).toEqual({ type: "raise", to: 250 });
    expect(back.decisions[1]!.obs.pot).toBe(550);
  });

  it("压缩后确实更小（rangeStrategy 与 ranges 不再重复存 4 字符组合名）", () => {
    const rec = record();
    const raw = JSON.stringify(rec).length;
    const packed = JSON.stringify(compressRecord(rec)).length;
    expect(packed).toBeLessThan(raw);
  });

  it("L1 的 evs（全 null）还原后仍是 null", () => {
    const rec = record();
    rec.decisions[1] = {
      ...rec.decisions[1]!,
      advice: {
        ...rec.decisions[1]!.advice!,
        rangeStrategy: {
          actions: [{ kind: "raise", to: 250 }],
          hands: [{ combo: "AcJc", weight: 1, freqs: [1], evs: null }],
        },
      },
    };
    const back = expandRecord(JSON.parse(JSON.stringify(compressRecord(rec))));
    expect(back.decisions[1]!.advice!.rangeStrategy!.hands[0]!.evs).toBeNull();
  });

  it("没有 advice 的决策点原样往返", () => {
    const rec = record();
    const back = expandRecord(JSON.parse(JSON.stringify(compressRecord(rec))));
    expect(back.decisions[0]).toEqual(rec.decisions[0]);
  });
});

describe("saveHandRecord / listHandRecords", () => {
  it("存 → 取往返：频率误差 ≤ 0.001，顺序最新在前", () => {
    vi.stubGlobal("localStorage", new FakeStorage());
    const rec = record();
    saveHandRecord(rec);
    const list = listHandRecords();
    expect(list).toHaveLength(1);
    const got = list[0]!.decisions[1]!.advice!.rangeStrategy!.hands.find((h) => h.combo === "AcJc")!;
    expect(Math.abs(got.freqs[0]! - 0.123456)).toBeLessThanOrEqual(0.001);
    expect(list[0]!.history.id).toBe(3);
  });

  it("超配额时不抛错（只保留内存里的）", () => {
    vi.stubGlobal("localStorage", new FakeStorage(200));
    expect(() => saveHandRecord(record())).not.toThrow();
    // 内存里仍然拿得到
    expect(listHandRecords()).toHaveLength(1);
  });

  it("localStorage 完全不可用（隐私模式）也不抛错", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    });
    expect(() => saveHandRecord(record())).not.toThrow();
    expect(listHandRecords()).toHaveLength(1);
  });

  it("超过 MAX_RECORDS 时丢最旧的", () => {
    vi.stubGlobal("localStorage", new FakeStorage());
    for (let i = 0; i < MAX_RECORDS + 3; i++) {
      saveHandRecord({ ...record(), savedAt: i });
    }
    const list = listHandRecords();
    expect(list).toHaveLength(MAX_RECORDS);
    expect(list[0]!.savedAt).toBe(MAX_RECORDS + 2); // 最新在前
  });

  it("能读旧格式（没有压缩标记）的记录", () => {
    const rec = record();
    vi.stubGlobal("localStorage", {
      ...new FakeStorage(),
      getItem: () => JSON.stringify([rec]),
    });
    const list = listHandRecords();
    expect(list).toHaveLength(1);
    expect(list[0]!.decisions[1]!.advice!.rangeStrategy!.hands).toHaveLength(3);
  });
});
