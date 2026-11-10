// 熟练度：衰减数值与单调性、近期权重、子树汇总、表现分映射、不可变性、流水上限。
import { describe, expect, it } from "vitest";
import {
  createProgressState,
  masteryOf,
  recordDrillResult,
  recordHandDecision,
} from "../src/index";
import { DAY, T0, testCtx } from "./helpers";

function feedGood(n: number, concept = "root.a.1", at = T0) {
  let s = createProgressState();
  for (let i = 0; i < n; i++) {
    s = recordHandDecision(
      s,
      { at: at + i, grade: "best", evLossPotPct: 0, conceptIds: [concept] },
      testCtx(at + i),
    );
  }
  return s;
}

describe("熟练度公式", () => {
  it("先验压低起步分：1 个完美事件 = 1/(2+1)，5 个 = 5/7", () => {
    const ctx = testCtx(T0);
    expect(masteryOf(feedGood(1), "root.a.1", ctx)).toBeCloseTo((1 / 3) * 100, 6);
    expect(masteryOf(feedGood(5), "root.a.1", ctx)).toBeCloseTo((5 / 7) * 100, 6);
  });

  it("半衰期数值：14 天前的满分事件权重减半 → 0.5/(2+0.5)", () => {
    const s = feedGood(1, "root.a.1", T0 - 14 * DAY);
    const ctx = testCtx(T0);
    expect(masteryOf(s, "root.a.1", ctx)).toBeCloseTo((0.5 / 2.5) * 100, 6);
  });

  it("衰减单调：同一状态，now 越大熟练度越低，远期归零", () => {
    const s = feedGood(5);
    const m1 = masteryOf(s, "root.a.1", testCtx(T0));
    const m2 = masteryOf(s, "root.a.1", testCtx(T0 + 30 * DAY));
    const m3 = masteryOf(s, "root.a.1", testCtx(T0 + 365 * DAY));
    expect(m1).toBeGreaterThan(m2);
    expect(m2).toBeGreaterThan(m3);
    expect(m3).toBeLessThan(1); // 一年后权重 ~0，回到先验 0
  });

  it("近期权重大：同样的满分表现，昨天的高于一个月前的", () => {
    const recent = feedGood(1, "root.a.1", T0 - DAY);
    const old = feedGood(1, "root.a.1", T0 - 28 * DAY);
    const ctx = testCtx(T0);
    expect(masteryOf(recent, "root.a.1", ctx)).toBeGreaterThan(
      masteryOf(old, "root.a.1", ctx),
    );
  });
});

describe("子树汇总与表现分", () => {
  it("父概念由子概念汇总：叶子标签的证据计入各级祖先，不计旁支", () => {
    const s = feedGood(3, "root.a.1");
    const ctx = testCtx(T0);
    expect(masteryOf(s, "root", ctx)).toBeCloseTo(masteryOf(s, "root.a.1", ctx), 10);
    expect(masteryOf(s, "root.a", ctx)).toBeCloseTo(masteryOf(s, "root.a.1", ctx), 10);
    expect(masteryOf(s, "other", ctx)).toBe(0);
    expect(masteryOf(s, "other.b", ctx)).toBe(0);
  });

  it("evLossPotPct 连续映射：损失 10%pot → s=0.5", () => {
    let s = createProgressState();
    s = recordHandDecision(
      s,
      { at: T0, grade: "blunder", evLossPotPct: 10, conceptIds: ["root.a.1"] },
      testCtx(T0),
    );
    expect(masteryOf(s, "root.a.1", testCtx(T0))).toBeCloseTo((0.5 / 3) * 100, 6);
  });

  it("无 EV 按 gradeScore：blunder=0、mistake=0.35", () => {
    let s = createProgressState();
    s = recordHandDecision(
      s,
      { at: T0, grade: "blunder", evLossPotPct: null, conceptIds: ["root.a.1"] },
      testCtx(T0),
    );
    expect(masteryOf(s, "root.a.1", testCtx(T0))).toBe(0);
    s = recordHandDecision(
      s,
      { at: T0 + 1, grade: "mistake", evLossPotPct: null, conceptIds: ["root.a.1"] },
      testCtx(T0 + 1),
    );
    expect(masteryOf(s, "root.a.1", testCtx(T0))).toBeCloseTo((0.35 / 4) * 100, 6);
  });

  it("训练题权重 weightDrill：s=score、w=0.7", () => {
    let s = createProgressState();
    s = recordDrillResult(
      s,
      { at: T0, correct: true, score: 1, conceptIds: ["root.a.1"] },
      testCtx(T0),
    );
    // 0.7*1 / (2+0.7)
    expect(masteryOf(s, "root.a.1", testCtx(T0))).toBeCloseTo((0.7 / 2.7) * 100, 6);
  });
});

describe("状态约束", () => {
  it("纯函数：记录不修改入参", () => {
    const s0 = feedGood(1);
    const frozen = structuredClone(s0);
    Object.freeze(s0);
    Object.freeze(s0.mastery.events);
    const s1 = recordHandDecision(
      s0,
      { at: T0, grade: "best", evLossPotPct: 0, conceptIds: ["root.a.1"] },
      testCtx(T0),
    );
    expect(s1).not.toBe(s0);
    expect(s0).toEqual(frozen);
    expect(s0.mastery.events).toHaveLength(1);
  });

  it("证据流水按 maxEvents 裁最旧", () => {
    const ctx = testCtx(T0, { maxEvents: 3 });
    let s = createProgressState();
    for (let i = 0; i < 5; i++) {
      s = recordHandDecision(
        s,
        { at: T0 + i, grade: "best", evLossPotPct: 0, conceptIds: ["root.a.1"] },
        ctx,
      );
    }
    expect(s.mastery.events).toHaveLength(3);
    expect(s.mastery.nextSeq).toBe(6);
    // 留下的是最新 3 条
    expect(s.mastery.events.map((e) => e.seq)).toEqual([3, 4, 5]);
  });
});
