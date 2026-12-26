import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import {
  buildContext,
  chapterStatusAll,
  createProgressState,
  loadCurriculumData,
  parseChaptersYaml,
  radar,
  type CurriculumData,
} from "../src/index";

const CJK = /[\u3400-\u9fff]/;

describe("progress i18n (en)", () => {
  let data: CurriculumData;

  beforeAll(async () => {
    data = await loadCurriculumData();
  });

  afterEach(() => {
    setLocale("zh");
  });

  it("returns English chapter names, titles, boss descriptions, and radar labels with no CJK", () => {
    setLocale("en");
    const state = createProgressState();
    const ctx = buildContext(data, 0);

    const chapters = chapterStatusAll(state, ctx);
    expect(chapters).toHaveLength(11);
    for (const ch of chapters) {
      expect(ch.name, `chapter ${ch.id} name`).not.toMatch(CJK);
      expect(ch.config.name, `chapter ${ch.id} config.name`).not.toMatch(CJK);
      expect(ch.config.title, `chapter ${ch.id} config.title`).not.toMatch(CJK);
      if (ch.config.boss.description !== undefined) {
        expect(ch.config.boss.description, `chapter ${ch.id} boss.description`).not.toMatch(CJK);
      }
    }

    const slices = radar(state, ctx);
    expect(slices.length).toBeGreaterThanOrEqual(6);
    for (const slice of slices) {
      expect(slice.label, `radar ${slice.id}`).not.toMatch(CJK);
    }
    for (const group of data.mastery.radar) {
      expect(group.label, `mastery radar ${group.id}`).not.toMatch(CJK);
    }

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
    ).toThrow(/^((?![\u3400-\u9fff]).)*$/);
  });

  it("keeps Chinese labels when locale is zh", () => {
    setLocale("zh");
    const ctx = buildContext(data, 0);
    expect(data.chapters[0]!.name).toBe("新手酒馆");
    expect(data.mastery.radar[0]!.label).toBe("翻前");
    expect(radar(createProgressState(), ctx)[0]!.label).toBe("翻前");
  });
});
