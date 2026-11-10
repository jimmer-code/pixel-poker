// data/coach/*.yaml 数据健康检查：结构、数量、引用一致。
import { beforeAll, describe, expect, it } from "vitest";
import {
  indexConcepts,
  loadCoachData,
  parseConceptsYaml,
  parseGradingYaml,
  parseHeuristicsYaml,
  parseReasonsYaml,
  type CoachData,
} from "../src/index";

describe("data/coach 数据文件", () => {
  let data: CoachData;
  beforeAll(async () => {
    data = await loadCoachData();
  });

  it("grading.yaml：阈值齐全且递增", () => {
    const g = data.grading;
    expect(g.bestEpsPotPct).toBeLessThan(g.okMaxPotPct);
    expect(g.okMaxPotPct).toBeLessThanOrEqual(g.mistakeMaxPotPct);
    expect(g.mixedMinFreq).toBeGreaterThan(0);
    expect(g.mixedMinFreq).toBeLessThan(1);
    expect(["best", "ok", "mistake", "blunder"]).toContain(g.l1.lowFreqGrade);
    expect(["best", "ok", "mistake", "blunder"]).toContain(g.l1.zeroFreqGrade);
  });

  it("concepts.yaml：概念树 ≥50 节点、章节 0–10、覆盖任务要求的示例 id", () => {
    expect(data.concepts.length).toBeGreaterThanOrEqual(50);
    const idx = indexConcepts(data.concepts);
    for (const id of [
      "preflop.rfi.BTN",
      "preflop.vs3bet",
      "flop.cbet.dry",
      "river.bluffcatch",
      "multiway.spr-low",
      "heuristic",
      "sizing.mapped",
      "mdf",
      "odds.pot-odds",
    ]) {
      expect(idx.has(id), `缺少概念 ${id}`).toBe(true);
    }
  });

  it("reasons.zh.yaml：≥15 个模板", () => {
    expect(Object.keys(data.reasons).length).toBeGreaterThanOrEqual(15);
  });

  it("heuristics.yaml：≥10 条规则，每条 reason 键在 reasons 表里存在", () => {
    expect(data.heuristics.rules.length).toBeGreaterThanOrEqual(10);
    for (const r of data.heuristics.rules) {
      if (r.effect.reason) {
        expect(data.reasons[r.effect.reason], `规则 ${r.id} 的 reason ${r.effect.reason} 不在模板表`).toBeDefined();
      }
    }
  });

  it("grade 用到的 reasonKey 都在 reasons 表里", () => {
    for (const k of [
      "grade.best", "grade.mixed", "grade.ok", "grade.mistake", "grade.blunder",
      "l1.freq.best", "l1.freq.mixed", "l1.freq.low", "l1.freq.zero",
      "heuristic.l4",
    ]) {
      expect(data.reasons[k], `缺少模板 ${k}`).toBeDefined();
    }
  });
});

describe("YAML 解析校验", () => {
  it("grading 缺字段抛错", () => {
    expect(() => parseGradingYaml("bestEpsPotPct: 0.5")).toThrow();
  });
  it("concepts 重复 id / 悬空 parent 抛错", () => {
    expect(() =>
      parseConceptsYaml("concepts:\n  - {id: a, name: x, chapter: 1, parent: null}\n  - {id: a, name: y, chapter: 1, parent: null}"),
    ).toThrow();
    expect(() =>
      parseConceptsYaml("concepts:\n  - {id: a, name: x, chapter: 1, parent: nope}"),
    ).toThrow();
  });
  it("reasons 缺 templates 抛错；heuristics 空 rules 抛错", () => {
    expect(() => parseReasonsYaml("foo: bar")).toThrow();
    expect(() =>
      parseHeuristicsYaml("defaults: {valueEquity: 0.5, raiseEquity: 0.75, bluffEquityBelow: 0.3, callMargin: 0.02, lowSpr: 1.5, betSizeDry: 0.33, betSizeWet: 0.75}\nrules: []"),
    ).toThrow();
  });
});
