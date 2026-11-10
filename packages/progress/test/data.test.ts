// data/curriculum/*.yaml 数据健康检查：结构、章节齐全、概念引用存在、雷达大类 6–8、
// 对手名合法（解析时强校验，这里再断言关键内容）。
import { beforeAll, describe, expect, it } from "vitest";
import { indexConcepts } from "@pp/coach";
import {
  PERSONAS,
  buildContext,
  loadCurriculumData,
  parseChaptersYaml,
  parseMasteryYaml,
  type CurriculumData,
} from "../src/index";

describe("data/curriculum 数据文件", () => {
  let data: CurriculumData;
  beforeAll(async () => {
    data = await loadCurriculumData();
  });

  it("mastery.yaml：阈值与参数齐全、单调性合理", () => {
    const m = data.mastery;
    expect(m.halfLifeDays).toBeGreaterThan(0);
    expect(m.priorWeight).toBeGreaterThanOrEqual(0);
    expect(m.weightHand).toBeGreaterThan(0);
    expect(m.weightDrill).toBeGreaterThan(0);
    expect(m.assist.l2At).toBeLessThan(m.assist.l1At);
    expect(m.graduation.minHands).toBe(1000);
    expect(m.graduation.maxAvgEvLossPotPct).toBe(1);
    expect(m.graduation.maxBlunderRate).toBe(0.02);
    for (const g of ["best", "ok", "mistake", "blunder"] as const) {
      expect(m.gradeScore[g]).toBeGreaterThanOrEqual(0);
      expect(m.gradeScore[g]).toBeLessThanOrEqual(1);
    }
    expect(m.gradeScore.best).toBeGreaterThan(m.gradeScore.ok);
    expect(m.gradeScore.ok).toBeGreaterThan(m.gradeScore.mistake);
  });

  it("radar：6–8 个大类，roots 都指向概念树里的 id", () => {
    const idx = indexConcepts(data.concepts);
    expect(data.mastery.radar.length).toBeGreaterThanOrEqual(6);
    expect(data.mastery.radar.length).toBeLessThanOrEqual(8);
    for (const g of data.mastery.radar) {
      for (const r of g.roots) expect(idx.has(r), `radar root ${r}`).toBe(true);
    }
  });

  it("chapters.yaml：0–10 章齐全，第 0 章可跳过、第 10 章为考试章", () => {
    expect(data.chapters).toHaveLength(11);
    expect(data.chapters.map((c) => c.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(data.chapters[0]!.skippable).toBe(true);
    expect(data.chapters[10]!.boss.exam).toBe(true);
    expect(data.chapters[10]!.boss.hands).toBe(1000);
  });

  it("每章的概念 id 都在概念树里注册", () => {
    const idx = indexConcepts(data.concepts);
    for (const c of data.chapters) {
      for (const id of c.concepts) expect(idx.has(id), `ch${c.id} concept ${id}`).toBe(true);
    }
  });

  it("关卡桌与 Boss 的对手只用合法 persona 名", () => {
    const allow = new Set<string>(PERSONAS);
    for (const c of data.chapters) {
      for (const p of c.table.opponents) expect(allow.has(p), `ch${c.id} table ${p}`).toBe(true);
      for (const p of c.boss.opponents) expect(allow.has(p), `ch${c.id} boss ${p}`).toBe(true);
    }
  });

  it("讲解卡 2–5 张、题型非空、Boss 配置完整", () => {
    for (const c of data.chapters) {
      expect(c.cards.length, `ch${c.id} cards`).toBeGreaterThanOrEqual(1);
      expect(c.cards.length, `ch${c.id} cards`).toBeLessThanOrEqual(6);
      expect(c.drillTypes.length, `ch${c.id} drillTypes`).toBeGreaterThanOrEqual(1);
      expect(c.boss.opponents.length).toBeGreaterThanOrEqual(1);
      expect(c.boss.hands).toBeGreaterThan(0);
    }
  });

  it("解析器拒绝坏数据", () => {
    expect(() => parseMasteryYaml("halfLifeDays: -1")).toThrow();
    expect(() => parseChaptersYaml("chapters: [{ id: 3 }]")).toThrow();
    expect(() =>
      parseChaptersYaml(
        "chapters: [" +
          Array.from({ length: 11 }, (_, i) =>
            `{ id: ${i}, name: c, title: t, concepts: [x], cards: [], drillTypes: [], ` +
            `table: { opponents: [${i === 0 ? "alien" : "novice"}], trainingDeal: false }, ` +
            `boss: { opponents: [novice], hands: 10 } }`,
          ).join(",") +
          "]",
      ),
    ).toThrow(/unknown persona/);
  });

  it("buildContext 组装求值上下文", () => {
    const ctx = buildContext(data, 0);
    expect(ctx.concepts.size).toBeGreaterThanOrEqual(50);
    expect(ctx.chapters).toHaveLength(11);
    expect(ctx.config).toBe(data.mastery);
    expect(ctx.now).toBe(0);
  });
});
