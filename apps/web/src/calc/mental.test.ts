// mental.ts 单测：各题型出题结构、判分（含边界）、20 题一组、localStorage 记录。
import { describe, expect, it } from "vitest";
import { equityExact, evaluate, seededRng } from "@pp/evaluator";
import { enumerateOuts } from "@pp/drills";
import {
  buildSet,
  genMental,
  gradeMental,
  loadMentalResults,
  MENTAL_KINDS,
  MENTAL_LS_KEY,
  mentalStats,
  recordMentalResult,
  type MentalResult,
  type ResultStore,
} from "./mental";

const rng = (): ReturnType<typeof seededRng> => seededRng(42);

function memStore(): ResultStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

describe("题型 1：需要的胜率（pot-odds）", () => {
  it("答案 = b/(p+2b)，判分 ±1pp", () => {
    for (let i = 0; i < 20; i++) {
      const q = genMental("pot-odds", seededRng(i));
      expect(q.input).toBe("number");
      const p = q.pot!;
      const b = q.bet!;
      const need = (b / (p + 2 * b)) * 100;
      expect(q.answer).toBeCloseTo(need, 0);
      expect(q.tolerance).toBe(1);
      // 边界：b=0 不会出现（出题只会给正数下注）
      expect(b).toBeGreaterThan(0);
      expect(p).toBeGreaterThan(0);
      const g = gradeMental(q, q.answer);
      expect(g.correct).toBe(true);
      expect(gradeMental(q, q.answer + 5).correct).toBe(false);
    }
  });
});

describe("题型 2：数 outs", () => {
  it("答案与 enumerateOuts 一致，必须精确", () => {
    for (let i = 0; i < 10; i++) {
      const q = genMental("outs", seededRng(i + 100));
      expect(q.input).toBe("number");
      const { outs } = enumerateOuts(q.hero!, q.villain!, q.board!);
      expect(q.answer).toBe(outs.length);
      expect(gradeMental(q, q.answer).correct).toBe(true);
      expect(gradeMental(q, q.answer + 1).correct).toBe(false);
    }
  });
});

describe("题型 3：估胜率（2/4 法则 ±3pp）", () => {
  it("答案对精确值，±3pp 算对", () => {
    for (let i = 0; i < 30; i++) {
      const q = genMental("equity-est", seededRng(i + 200));
      expect(q.tolerance).toBe(3);
      expect(q.answer).toBeGreaterThanOrEqual(0);
      expect(q.answer).toBeLessThanOrEqual(100);
      expect(gradeMental(q, q.answer).correct).toBe(true);
      expect(gradeMental(q, q.answer + 3).correct).toBe(true);
      expect(gradeMental(q, q.answer + 3.1).correct).toBe(false);
      expect(gradeMental(q, q.answer - 3.1).correct).toBe(false);
    }
  });
});

describe("题型 4：跟还是弃", () => {
  it("答案与「需要胜率 vs 你的胜率」一致，且差 ≥6pp", () => {
    for (let i = 0; i < 30; i++) {
      const q = genMental("call-fold", seededRng(i + 300));
      expect(q.input).toBe("choice");
      expect(q.options).toEqual(["跟注", "弃牌"]);
      const p = q.pot!;
      const b = q.bet!;
      const need = b / (p + 2 * b);
      const { outs, live } = enumerateOuts(q.hero!, q.villain!, q.board!);
      const eqRiver = equityExact([q.hero!, q.villain!], q.board!).equity[0]!;
      const flop = q.board!.length === 3;
      const allin = flop && q.note!.includes("全下") && !q.note!.includes("未全下");
      const equity = flop && !allin ? outs.length / live : eqRiver;
      expect(Math.abs(need - equity)).toBeGreaterThanOrEqual(0.06);
      expect(q.answer).toBe(equity >= need ? 0 : 1);
      expect(gradeMental(q, q.answer).correct).toBe(true);
      expect(gradeMental(q, 1 - q.answer).correct).toBe(false);
      // hero 必须落后且是听牌局面
      expect(evaluate([...q.hero!, ...q.board!])).toBeLessThan(evaluate([...q.villain!, ...q.board!]));
      expect(outs.length).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("题型 5：翻前全下", () => {
  it("正确档 = 精确胜率的最近档，且与次近档差 ≥4pp", { timeout: 30_000 }, () => {
    const buckets = [80, 65, 55, 50];
    for (let i = 0; i < 4; i++) {
      const q = genMental("preflop-allin", seededRng(i + 400));
      expect(q.input).toBe("choice");
      expect(q.options).toHaveLength(4);
      const e = equityExact([q.hero!, q.villain!]).equity[0]! * 100;
      const dists = buckets.map((b) => Math.abs(e - b));
      const nearest = dists.indexOf(Math.min(...dists));
      expect(q.answer).toBe(nearest);
      const sorted = [...dists].sort((a, z) => a - z);
      expect(sorted[1]! - sorted[0]!).toBeGreaterThanOrEqual(4);
    }
  });
});

describe("一组 20 题", () => {
  it("混合模式出 20 题且覆盖多种题型", () => {
    const set = buildSet({ kinds: "mixed", count: 20 }, rng());
    expect(set).toHaveLength(20);
    const kinds = new Set(set.map((q) => q.kind));
    expect(kinds.size).toBeGreaterThanOrEqual(3);
  });
  it("单项模式全是同一题型", () => {
    const set = buildSet({ kinds: ["equity-est"], count: 20 }, rng());
    expect(set).toHaveLength(20);
    expect(set.every((q) => q.kind === "equity-est")).toBe(true);
  });
  it("同种子同题组（可复现）", () => {
    const a = buildSet({ kinds: "mixed", count: 8 }, seededRng(7));
    const b = buildSet({ kinds: "mixed", count: 8 }, seededRng(7));
    expect(a.map((q) => q.prompt + q.answer)).toEqual(b.map((q) => q.prompt + q.answer));
  });
  it("预留 timeLimitMs 参数不影响出题", () => {
    const set = buildSet({ kinds: "mixed", count: 5, timeLimitMs: 10_000 }, rng());
    expect(set).toHaveLength(5);
  });
});

describe("本地记录 pp.calc.mental.v1", () => {
  const mk = (i: number): MentalResult => ({
    kind: MENTAL_KINDS[i % MENTAL_KINDS.length]!.id,
    correct: i % 2 === 0,
    ms: 1000 + i,
    ts: i,
    given: 0,
    expected: 0,
  });
  it("写入 → 读回", () => {
    const s = memStore();
    recordMentalResult(mk(0), s);
    recordMentalResult(mk(1), s);
    const list = loadMentalResults(s);
    expect(list).toHaveLength(2);
    expect(s.data.has(MENTAL_LS_KEY)).toBe(true);
  });
  it("只留最近 500 条", () => {
    const s = memStore();
    for (let i = 0; i < 520; i++) recordMentalResult(mk(i), s);
    const list = loadMentalResults(s);
    expect(list).toHaveLength(500);
    expect(list[0]!.ts).toBe(20);
  });
  it("损坏数据 → 空列表；无 storage → 不抛错", () => {
    const s = memStore();
    s.data.set(MENTAL_LS_KEY, "{bad json");
    expect(loadMentalResults(s)).toEqual([]);
    expect(() => recordMentalResult(mk(0), null)).not.toThrow();
    expect(loadMentalResults(null)).toEqual([]);
  });
  it("mentalStats 按题型汇总正确率", () => {
    const s = memStore();
    recordMentalResult({ kind: "outs", correct: true, ms: 1, ts: 1, given: 0, expected: 0 }, s);
    recordMentalResult({ kind: "outs", correct: false, ms: 1, ts: 2, given: 0, expected: 0 }, s);
    const st = mentalStats(loadMentalResults(s));
    expect(st["outs"]!.n).toBe(2);
    expect(st["outs"]!.acc).toBeCloseTo(0.5, 10);
    expect(st["pot-odds"]!.acc).toBeNull();
  });
});
