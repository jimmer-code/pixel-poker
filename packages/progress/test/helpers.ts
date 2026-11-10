// 测试共用的小概念树与配置（不依赖 data/curriculum，数据文件由 data.test.ts 单独验收）。
import { indexConcepts, type ConceptNode } from "@pp/coach";
import type { ChapterConfig, EvalContext, MasteryConfig } from "../src/index";

export const DAY = 86_400_000;
export const T0 = 1_700_000_000_000; // 固定基准时间，避免 Date.now 抖动

/** 小概念树：root → root.a → root.a.1；旁支 other → other.b。 */
export const TEST_CONCEPTS: ConceptNode[] = [
  { id: "root", name: "根", chapter: 0, parent: null },
  { id: "root.a", name: "A", chapter: 0, parent: "root" },
  { id: "root.a.1", name: "A1", chapter: 0, parent: "root.a" },
  { id: "other", name: "B", chapter: 1, parent: null },
  { id: "other.b", name: "B1", chapter: 1, parent: "other" },
];

export const TEST_IDX = indexConcepts(TEST_CONCEPTS);

export function testConfig(over: Partial<MasteryConfig> = {}): MasteryConfig {
  return {
    halfLifeDays: 14,
    priorWeight: 2,
    priorScore: 0,
    weightHand: 1,
    weightDrill: 0.7,
    maxEvents: 800,
    evLossFullPotPct: 20,
    gradeScore: { best: 1, ok: 0.75, mistake: 0.35, blunder: 0 },
    assist: { l2At: 55, l1At: 80, hysteresis: 5 },
    chapterPassMastery: 70,
    graduation: { minHands: 1000, maxAvgEvLossPotPct: 1, maxBlunderRate: 0.02 },
    radar: [
      { id: "r1", label: "根组", roots: ["root"] },
      { id: "r2", label: "旁支", roots: ["other"] },
    ],
    ...over,
  };
}

export function testCtx(now: number, over: Partial<MasteryConfig> = {}): EvalContext {
  return { concepts: TEST_IDX, config: testConfig(over), now };
}

export function mkChapter(over: Partial<ChapterConfig> & { id: number }): ChapterConfig {
  return {
    name: `C${over.id}`,
    title: "",
    skippable: false,
    concepts: ["root"],
    cards: [],
    drillTypes: [],
    table: { opponents: ["novice"], trainingDeal: false },
    boss: { opponents: ["novice"], hands: 10, exam: false },
    passMastery: null,
    ...over,
  };
}
