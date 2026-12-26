import { afterEach, describe, expect, it } from "vitest";
import { getExplainData } from "@pp/explain";
import { setLocale } from "@pp/i18n";
import { ensureExplainData } from "../src/viz/explainData";

const CJK = /[\u3400-\u9fff]/;

afterEach(() => {
  setLocale("zh");
});

describe("ensureExplainData i18n", () => {
  it("registers both zh and en explain data bundles", () => {
    ensureExplainData();

    setLocale("en");
    const en = getExplainData();
    expect(en.reasons["grade.ok"]).not.toMatch(CJK);
    expect(en.templates.templates["fb.odds"]).not.toMatch(CJK);
    expect(en.templates.phrases.situation!.rfi).not.toMatch(CJK);
    expect(en.mantras.every((m) => !CJK.test(m.text))).toBe(true);
    expect(en.concepts.every((c) => !CJK.test(c.name))).toBe(true);

    setLocale("zh");
    const zh = getExplainData();
    expect(zh.reasons["grade.ok"]).toMatch(CJK);
    expect(zh.templates.templates["fb.odds"]).toMatch(CJK);
    expect(zh.templates.phrases.situation!.rfi).toMatch(CJK);
    expect(zh.mantras[0]!.text).toMatch(CJK);
    expect(zh.concepts[0]!.name).toMatch(CJK);
  });
});
