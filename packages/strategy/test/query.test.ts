// 位置映射、加权范围、以及用真实引擎手牌驱动的局面识别。
import { describe, expect, it } from "vitest";
import { combosOf, handClassOf, seededRng } from "@pp/evaluator";
import {
  applyAction,
  createTable,
  observe,
  sitDown,
  startHand,
  type Action,
  type SeatIndex,
  type TableState,
} from "@pp/engine";
import {
  classifyPreflopSpot,
  isPreflopCellSuspect,
  positionOf,
  preflopTableStem,
  rangeOf,
} from "../src/index";

describe("positionOf", () => {
  it("6 人桌", () => {
    const seats = [0, 1, 2, 3, 4, 5];
    // button=0：顺时针 0=BTN,1=SB,2=BB,3=UTG,4=HJ,5=CO
    expect(positionOf(0, 0, seats)).toBe("BTN");
    expect(positionOf(1, 0, seats)).toBe("SB");
    expect(positionOf(2, 0, seats)).toBe("BB");
    expect(positionOf(3, 0, seats)).toBe("UTG");
    expect(positionOf(4, 0, seats)).toBe("HJ");
    expect(positionOf(5, 0, seats)).toBe("CO");
    // button=2：2=BTN,3=SB,4=BB,5=UTG,0=HJ,1=CO
    expect(positionOf(2, 2, seats)).toBe("BTN");
    expect(positionOf(5, 2, seats)).toBe("UTG");
    expect(positionOf(0, 2, seats)).toBe("HJ");
    expect(positionOf(1, 2, seats)).toBe("CO");
  });

  it("5 人桌：没有 UTG", () => {
    const seats = [0, 1, 2, 3, 4];
    // button=4：4=BTN,0=SB,1=BB,2=HJ,3=CO
    expect(positionOf(4, 4, seats)).toBe("BTN");
    expect(positionOf(0, 4, seats)).toBe("SB");
    expect(positionOf(1, 4, seats)).toBe("BB");
    expect(positionOf(2, 4, seats)).toBe("HJ");
    expect(positionOf(3, 4, seats)).toBe("CO");
  });

  it("4 人桌：没有 UTG/HJ，空座位不影响顺序", () => {
    const seats = [1, 2, 4, 5]; // 0、3 号位空着
    // button=5：5=BTN,1=SB,2=BB,4=CO
    expect(positionOf(5, 5, seats)).toBe("BTN");
    expect(positionOf(1, 5, seats)).toBe("SB");
    expect(positionOf(2, 5, seats)).toBe("BB");
    expect(positionOf(4, 5, seats)).toBe("CO");
  });

  it("3 人桌：BTN/SB/BB", () => {
    const seats = [0, 1, 2];
    expect(positionOf(2, 2, seats)).toBe("BTN");
    expect(positionOf(0, 2, seats)).toBe("SB");
    expect(positionOf(1, 2, seats)).toBe("BB");
  });

  it("2 人桌：button 就是 SB", () => {
    const seats = [0, 1];
    expect(positionOf(0, 0, seats)).toBe("SB");
    expect(positionOf(1, 0, seats)).toBe("BB");
    expect(positionOf(1, 1, seats)).toBe("SB");
    expect(positionOf(0, 1, seats)).toBe("BB");
  });

  it("非法输入抛错", () => {
    expect(() => positionOf(9, 0, [0, 1, 2])).toThrow();
    expect(() => positionOf(0, 9, [0, 1, 2])).toThrow();
    expect(() => positionOf(0, 0, [0])).toThrow();
    expect(() => positionOf(0, 0, [0, 1, 2, 3, 4, 5, 6])).toThrow();
  });
});

describe("rangeOf", () => {
  it("权重 = reach × 动作频率，逐组合展开", () => {
    // vs-4bet BB-vs-SB：A8s reach=1，call 0.25 / allin 0.75
    const spot = { kind: "vs-4bet", hero: "BB", fourBettor: "SB" } as const;
    const calls = rangeOf(spot, "call");
    const a8s = calls.filter((w) => handClassOf(w.cards[0], w.cards[1]) === "A8s");
    expect(a8s).toHaveLength(combosOf("A8s").length);
    for (const w of a8s) expect(w.weight).toBeCloseTo(0.25, 10);
    const jams = rangeOf(spot, "allin");
    for (const w of jams.filter((w) => handClassOf(w.cards[0], w.cards[1]) === "A8s")) {
      expect(w.weight).toBeCloseTo(0.75, 10);
    }

    // vs-4bet BB-vs-CO：88 reach=0.5，call=1 → 每个组合权重 0.5
    const spot2 = { kind: "vs-4bet", hero: "BB", fourBettor: "CO" } as const;
    const eights = rangeOf(spot2, "call").filter(
      (w) => handClassOf(w.cards[0], w.cards[1]) === "88",
    );
    expect(eights).toHaveLength(6);
    for (const w of eights) expect(w.weight).toBeCloseTo(0.5, 10);

    // vs-4bet BB-vs-SB：A4s reach=0.25 × call 0.25 = 0.0625
    const a4s = calls.filter((w) => handClassOf(w.cards[0], w.cards[1]) === "A4s");
    expect(a4s).toHaveLength(combosOf("A4s").length);
    for (const w of a4s) expect(w.weight).toBeCloseTo(0.0625, 10);
  });

  it("没出现的动作返回空；权重都在 (0,1]", () => {
    const rfi = { kind: "rfi", hero: "UTG" } as const;
    expect(rangeOf(rfi, "call")).toHaveLength(0);
    expect(rangeOf(rfi, "allin")).toHaveLength(0);
    const raises = rangeOf(rfi, "raise");
    expect(raises.length).toBeGreaterThan(0);
    for (const w of raises) {
      expect(w.weight).toBeGreaterThan(0);
      expect(w.weight).toBeLessThanOrEqual(1);
    }
    // RFI 全是 reach=1：raise 总权重/1326 应等于 UTG 开池率
    const total = raises.reduce((s, w) => s + w.weight, 0);
    expect(total / 1326).toBeCloseTo(0.1817, 3);
    expect(rangeOf({ kind: "vs-rfi", hero: "UTG", opener: "HJ" }, "call")).toHaveLength(0);
  });
});

// ── 用真实引擎构造局面 ─────────────────────────────────────────
// 6 人桌 seats 0–5，第一手 button=0：0=BTN,1=SB,2=BB,3=UTG,4=HJ,5=CO。
const UTG = 3, HJ = 4, CO = 5, BTN = 0, SB = 1, BB = 2;

function table6(): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: 5, bigBlind: 10 });
  for (let i = 0; i < 6; i++) {
    s = sitDown(s, i, { playerId: `p${i}`, name: `p${i}`, stack: 1000 });
  }
  return startHand(s, seededRng(7));
}

const act = (s: TableState, seat: SeatIndex, a: Action) => applyAction(s, seat, a);
const fold = { type: "fold" } as const;
const call = { type: "call" } as const;
const raiseTo = (to: number) => ({ type: "raise", to }) as const;

describe("classifyPreflopSpot", () => {
  it("rfi：前位弃牌后首个入池的机会", () => {
    let s = table6();
    // 第一手直接轮到 UTG
    expect(classifyPreflopSpot(observe(s, UTG))).toEqual({ kind: "rfi", hero: "UTG" });
    expect(classifyPreflopSpot(observe(s, CO))).toEqual({ kind: "rfi", hero: "CO" });
    s = act(s, UTG, fold);
    s = act(s, HJ, fold);
    expect(classifyPreflopSpot(observe(s, CO))).toEqual({ kind: "rfi", hero: "CO" });
    expect(classifyPreflopSpot(observe(s, BB))).toEqual({ kind: "rfi", hero: "BB" });
    // 已弃牌的人没有局面
    expect(classifyPreflopSpot(observe(s, UTG))).toBeNull();
  });

  it("vs-rfi：面对一个开池加注", () => {
    let s = table6();
    s = act(s, UTG, raiseTo(30));
    expect(classifyPreflopSpot(observe(s, HJ))).toEqual({
      kind: "vs-rfi", hero: "HJ", opener: "UTG",
    });
    expect(classifyPreflopSpot(observe(s, CO))).toEqual({
      kind: "vs-rfi", hero: "CO", opener: "UTG",
    });
    expect(classifyPreflopSpot(observe(s, BTN))).toEqual({
      kind: "vs-rfi", hero: "BTN", opener: "UTG",
    });
    expect(classifyPreflopSpot(observe(s, BB))).toEqual({
      kind: "vs-rfi", hero: "BB", opener: "UTG",
    });
    // 开池者自己当前不面对决策
    expect(classifyPreflopSpot(observe(s, UTG))).toBeNull();
    // SB 开池时 BB 面对它
    let s2 = table6();
    for (const seat of [UTG, HJ, CO, BTN]) s2 = act(s2, seat, fold);
    s2 = act(s2, SB, raiseTo(30));
    expect(classifyPreflopSpot(observe(s2, BB))).toEqual({
      kind: "vs-rfi", hero: "BB", opener: "SB",
    });
  });

  it("vs-3bet：开池者被再加注", () => {
    let s = table6();
    s = act(s, UTG, raiseTo(30));
    s = act(s, HJ, fold);
    s = act(s, CO, raiseTo(90));
    expect(classifyPreflopSpot(observe(s, UTG))).toEqual({
      kind: "vs-3bet", hero: "UTG", threeBettor: "CO",
    });
    // 冷对 raise+3bet 的 BTN 不在主线
    expect(classifyPreflopSpot(observe(s, BTN))).toBeNull();
    expect(classifyPreflopSpot(observe(s, SB))).toBeNull();
  });

  it("vs-4bet：3bet 者被再再加注", () => {
    let s = table6();
    s = act(s, UTG, raiseTo(30));
    s = act(s, HJ, fold);
    s = act(s, CO, raiseTo(90));
    s = act(s, BTN, fold);
    s = act(s, SB, fold);
    s = act(s, BB, fold);
    s = act(s, UTG, raiseTo(220));
    expect(classifyPreflopSpot(observe(s, CO))).toEqual({
      kind: "vs-4bet", hero: "CO", fourBettor: "UTG",
    });
    expect(classifyPreflopSpot(observe(s, UTG))).toBeNull();
  });

  it("vs-5bet：4bet 者被 5bet", () => {
    let s = table6();
    s = act(s, UTG, raiseTo(30));
    s = act(s, HJ, fold);
    s = act(s, CO, raiseTo(90));
    s = act(s, BTN, fold);
    s = act(s, SB, fold);
    s = act(s, BB, fold);
    s = act(s, UTG, raiseTo(220));
    s = act(s, CO, raiseTo(1000)); // 全下
    expect(classifyPreflopSpot(observe(s, UTG))).toEqual({
      kind: "vs-5bet", hero: "UTG", fiveBettor: "CO",
    });
  });

  it("溜入（limp）返回 null", () => {
    let s = table6();
    s = act(s, UTG, call);
    expect(classifyPreflopSpot(observe(s, HJ))).toBeNull();
    expect(classifyPreflopSpot(observe(s, BB))).toBeNull();
  });

  it("多人入池（开池后有人跟注）返回 null", () => {
    let s = table6();
    s = act(s, UTG, raiseTo(30));
    s = act(s, HJ, call);
    s = act(s, CO, raiseTo(90)); // squeeze
    expect(classifyPreflopSpot(observe(s, UTG))).toBeNull();
    expect(classifyPreflopSpot(observe(s, HJ))).toBeNull();
    expect(classifyPreflopSpot(observe(s, BTN))).toBeNull();
  });

  it("进入翻牌圈后返回 null", () => {
    let s = table6();
    s = act(s, UTG, fold);
    s = act(s, HJ, fold);
    s = act(s, CO, fold);
    s = act(s, BTN, raiseTo(30));
    s = act(s, SB, fold);
    s = act(s, BB, call);
    const obs = observe(s, BTN);
    expect(obs.street).toBe("flop");
    expect(classifyPreflopSpot(obs)).toBeNull();
  });
});

describe("preflopTableStem / isPreflopCellSuspect", () => {
  it("stem 映射覆盖全部 5 类局面及 vs-4bet 全下线", () => {
    expect(preflopTableStem({ kind: "rfi", hero: "BTN" })).toBe("rfi-BTN");
    expect(preflopTableStem({ kind: "vs-rfi", hero: "BB", opener: "BTN" })).toBe("vs-rfi-BB-vs-BTN");
    expect(preflopTableStem({ kind: "vs-3bet", hero: "CO", threeBettor: "BTN" })).toBe("vs-3bet-CO-vs-BTN");
    expect(preflopTableStem({ kind: "vs-4bet", hero: "BB", fourBettor: "BTN" })).toBe("vs-4bet-BB-vs-BTN");
    expect(preflopTableStem({ kind: "vs-4bet", hero: "BB", fourBettor: "BTN", facing: "allin" })).toBe("vs-4bet-allin-BB-vs-BTN");
    expect(preflopTableStem({ kind: "vs-5bet", hero: "UTG", fiveBettor: "CO" })).toBe("vs-5bet-UTG-vs-CO");
  });

  it("识别 suspect.json 里的争议格，非争议格返回 false", () => {
    expect(isPreflopCellSuspect({ kind: "rfi", hero: "BTN" }, "76s")).toBe(true);
    expect(isPreflopCellSuspect({ kind: "rfi", hero: "BTN" }, "65s")).toBe(true);
    expect(isPreflopCellSuspect({ kind: "rfi", hero: "BTN" }, "54s")).toBe(true);
    expect(isPreflopCellSuspect({ kind: "rfi", hero: "CO" }, "98s")).toBe(true);
    expect(isPreflopCellSuspect({ kind: "rfi", hero: "UTG" }, "T9s")).toBe(true);
    expect(isPreflopCellSuspect({ kind: "rfi", hero: "BTN" }, "72o")).toBe(false);
    expect(isPreflopCellSuspect({ kind: "rfi", hero: "BTN" }, "AA")).toBe(false);
    expect(isPreflopCellSuspect({ kind: "vs-rfi", hero: "BB", opener: "BTN" }, "76s")).toBe(false);
  });
});
