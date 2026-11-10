// 错题本：入本规则、去重、SM-2 间隔序列（与标准算法一致）、EF 下限、到期排序、质量分映射。
import { describe, expect, it } from "vitest";
import {
  createProgressState,
  dueItems,
  qualityOfDrill,
  qualityOfGrade,
  recordDrillResult,
  recordHandDecision,
  review,
  wrongItems,
  type ProgressState,
} from "../src/index";
import { DAY, T0, testCtx } from "./helpers";

const ctx = testCtx(T0);

function wrongDrill(s: ProgressState, drillId = "d1", at = T0) {
  return recordDrillResult(
    s,
    { at, correct: false, score: 0, conceptIds: ["root.a.1"], drillId },
    testCtx(at),
  );
}

describe("入本规则", () => {
  it("答错的训练题和「失误/大错」实战决策进本；答对、ok、best 不进", () => {
    let s = createProgressState();
    s = recordDrillResult(s, { at: T0, correct: true, score: 1, conceptIds: ["x"], drillId: "ok1" }, ctx);
    s = recordHandDecision(s, { at: T0, grade: "best", evLossPotPct: 0, conceptIds: ["x"] }, ctx);
    s = recordHandDecision(s, { at: T0, grade: "ok", evLossPotPct: 1, conceptIds: ["x"] }, ctx);
    expect(wrongItems(s)).toHaveLength(0);
    s = wrongDrill(s);
    s = recordHandDecision(s, { at: T0, grade: "mistake", evLossPotPct: 4, conceptIds: ["x"], handId: "h1", decisionId: "d0" }, ctx);
    s = recordHandDecision(s, { at: T0, grade: "blunder", evLossPotPct: 12, conceptIds: ["x"], handId: "h2", decisionId: "d1" }, ctx);
    const items = wrongItems(s);
    expect(items).toHaveLength(3);
    expect(items.map((i) => i.kind).sort()).toEqual(["drill", "hand", "hand"]);
    expect(items[0]!.dueAt).toBeLessThanOrEqual(T0); // 立即到期
  });

  it("同键重复进本不新增条目，重置排程、保留 EF", () => {
    let s = wrongDrill(createProgressState());
    const id = wrongItems(s)[0]!.id;
    s = review(s, id, 5, T0); // 排程走起来
    s = wrongDrill(s, "d1", T0 + 10 * DAY); // 又错了同一题
    const items = wrongItems(s);
    expect(items).toHaveLength(1);
    expect(items[0]!.reps).toBe(0);
    expect(items[0]!.intervalDays).toBe(0);
    expect(items[0]!.dueAt).toBe(T0 + 10 * DAY);
    expect(items[0]!.ef).toBeGreaterThan(2.5); // q=5 提过 EF，保留
  });
});

describe("SM-2 排程", () => {
  it("连续 q=4 五次复习的间隔序列为 1、6、15、38、95（标准 SM-2，EF 恒定 2.5）", () => {
    let s = wrongDrill(createProgressState());
    const id = wrongItems(s)[0]!.id;
    const expected = [1, 6, 15, 38, 95];
    let now = T0;
    for (const days of expected) {
      s = review(s, id, 4, now);
      const item = wrongItems(s)[0]!;
      expect(item.intervalDays).toBe(days);
      expect(item.dueAt).toBe(now + days * DAY);
      now = item.dueAt;
    }
    expect(wrongItems(s)[0]!.ef).toBeCloseTo(2.5, 10);
    expect(wrongItems(s)[0]!.reps).toBe(5);
  });

  it("q<3 重置：reps 归零、interval=1 天，之后按新条目重新爬升", () => {
    let s = wrongDrill(createProgressState());
    const id = wrongItems(s)[0]!.id;
    s = review(s, id, 4, T0); // interval 1
    s = review(s, id, 4, T0 + DAY); // interval 6
    s = review(s, id, 1, T0 + 7 * DAY); // 失败
    let item = wrongItems(s)[0]!;
    expect(item.reps).toBe(0);
    expect(item.intervalDays).toBe(1);
    expect(item.dueAt).toBe(T0 + 8 * DAY);
    s = review(s, id, 4, item.dueAt); // 重新成功：当作第一次
    item = wrongItems(s)[0]!;
    expect(item.reps).toBe(1);
    expect(item.intervalDays).toBe(1);
  });

  it("EF 下限 1.3：连续 q=0 不会跌破", () => {
    let s = wrongDrill(createProgressState());
    const id = wrongItems(s)[0]!.id;
    for (let i = 0; i < 5; i++) s = review(s, id, 0, T0 + i * DAY);
    expect(wrongItems(s)[0]!.ef).toBeCloseTo(1.3, 10);
  });

  it("dueItems 只回到期的、按到期时间升序；review 不改入参", () => {
    let s = wrongDrill(createProgressState(), "d1", T0);
    s = wrongDrill(s, "d2", T0 + 2 * DAY);
    const [first, second] = wrongItems(s);
    expect(dueItems(s, T0).map((i) => i.id)).toEqual([first!.id]);
    const all = dueItems(s, T0 + 2 * DAY).map((i) => i.id);
    expect(all).toEqual([first!.id, second!.id]);
    const frozen = structuredClone(s);
    Object.freeze(s.wrongbook.items);
    const s2 = review(s, first!.id, 5, T0 + 3 * DAY);
    expect(s2).not.toBe(s);
    expect(s.wrongbook.items).toEqual(frozen.wrongbook.items);
  });

  it("review 未知 id 抛错", () => {
    const s = createProgressState();
    expect(() => review(s, "w999", 4, T0)).toThrow(/unknown wrong item/);
  });
});

describe("质量分映射", () => {
  it("评级 → 0–5：best=5 ok=4 mistake=2 blunder=1", () => {
    expect(qualityOfGrade("best")).toBe(5);
    expect(qualityOfGrade("ok")).toBe(4);
    expect(qualityOfGrade("mistake")).toBe(2);
    expect(qualityOfGrade("blunder")).toBe(1);
  });
  it("训练题：对 3–5、错 0–2（按部分分）", () => {
    expect(qualityOfDrill(true, 1)).toBe(5);
    expect(qualityOfDrill(true, 0.5)).toBe(4);
    expect(qualityOfDrill(true, 0)).toBe(3);
    expect(qualityOfDrill(false, 1)).toBe(2);
    expect(qualityOfDrill(false, 0.4)).toBe(1);
    expect(qualityOfDrill(false, 0)).toBe(0);
  });
});
