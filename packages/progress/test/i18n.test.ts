import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import {
  buildContext,
  chapterStatusAll,
  createProgressState,
  loadCurriculumData,
  radar,
} from "../src/index";

const CJK = /[\u3400-\u9fff]/;

afterEach(() => {
  setLocale("zh");
});

describe("@pp/progress i18n (en)", () => {
  it("returns English radar labels and chapter names with no CJK", async () => {
    const data = await loadCurriculumData();
    const ctx = buildContext(data, 0);
    const state = createProgressState();

    setLocale("en");
    const slices = radar(state, ctx);
    expect(slices.length).toBeGreaterThanOrEqual(6);
    for (const s of slices) {
      expect(s.label, `radar ${s.id}`).not.toMatch(CJK);
    }

    const chapters = chapterStatusAll(state, ctx);
    expect(chapters).toHaveLength(11);
    for (const ch of chapters) {
      expect(ch.name, `chapter ${ch.id} name`).not.toMatch(CJK);
      expect(ch.config.titleEn ?? "", `chapter ${ch.id} titleEn`).not.toEqual("");
      expect(ch.config.titleEn ?? "", `chapter ${ch.id} titleEn`).not.toMatch(CJK);
      if (ch.config.boss.description) {
        expect(ch.config.boss.descriptionEn ?? "", `chapter ${ch.id} boss.descriptionEn`).not.toEqual("");
        expect(ch.config.boss.descriptionEn ?? "", `chapter ${ch.id} boss.descriptionEn`).not.toMatch(CJK);
      }
    }
  });

  it("keeps Chinese labels by default", async () => {
    const data = await loadCurriculumData();
    const ctx = buildContext(data, 0);
    const state = createProgressState();
    setLocale("zh");
    expect(radar(state, ctx)[0]!.label).toBe("翻前");
    expect(chapterStatusAll(state, ctx)[0]!.name).toBe("新手酒馆");
  });
});
