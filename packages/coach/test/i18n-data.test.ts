import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { setLocale } from "@pp/i18n";
import {
  loadCoachData,
  parseConceptsYaml,
  parseHeuristicsYaml,
  parseReasonsYaml,
  renderReason,
} from "../src/index";

const CJK = /[\u3400-\u9fff]/;

function placeholders(tpl: string): string[] {
  return [...tpl.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
}

const REASONS_ZH = parseReasonsYaml(
  readFileSync(new URL("../../../data/coach/reasons.zh.yaml", import.meta.url), "utf8"),
);
const REASONS_EN = parseReasonsYaml(
  readFileSync(new URL("../../../data/coach/reasons.en.yaml", import.meta.url), "utf8"),
);

afterEach(() => {
  setLocale("zh");
});

describe("coach YAML i18n", () => {
  it("reasons.zh.yaml and reasons.en.yaml have identical keys and {placeholders}", () => {
    const zhKeys = Object.keys(REASONS_ZH).sort();
    const enKeys = Object.keys(REASONS_EN).sort();
    expect(enKeys).toEqual(zhKeys);
    for (const key of zhKeys) {
      expect(REASONS_EN[key], `reasons.en ${key} contains CJK`).not.toMatch(CJK);
      expect(placeholders(REASONS_EN[key]!), `placeholders mismatch for ${key}`).toEqual(
        placeholders(REASONS_ZH[key]!),
      );
    }
  });

  it("concepts.yaml has non-empty English nameEn for every node with no CJK", () => {
    const nodes = parseConceptsYaml(
      readFileSync(new URL("../../../data/coach/concepts.yaml", import.meta.url), "utf8"),
    );
    expect(nodes.length).toBeGreaterThanOrEqual(50);
    setLocale("en");
    for (const n of nodes) {
      expect(n.nameEn, `${n.id} missing nameEn`).toBeTruthy();
      expect(n.nameEn, `${n.id} nameEn contains CJK`).not.toMatch(CJK);
      expect(n.name, `${n.id} name in en mode contains CJK`).not.toMatch(CJK);
    }
    setLocale("zh");
    expect(nodes.find((n) => n.id === "odds.pot-odds")?.name).toBe("底池赔率");
  });

  it("heuristics.yaml has non-empty English noteEn for every rule note with no CJK", () => {
    const cfg = parseHeuristicsYaml(
      readFileSync(new URL("../../../data/coach/heuristics.yaml", import.meta.url), "utf8"),
    );
    setLocale("en");
    for (const r of cfg.rules) {
      if (r.note !== undefined) {
        expect(r.noteEn, `${r.id} missing noteEn`).toBeTruthy();
        expect(r.noteEn, `${r.id} noteEn contains CJK`).not.toMatch(CJK);
        expect(r.note, `${r.id} note in en mode contains CJK`).not.toMatch(CJK);
      }
    }
    setLocale("zh");
    expect(cfg.rules[0]?.note).toMatch(CJK);
  });

  it("loadCoachData() serves English data in en locale and Chinese in zh locale", async () => {
    const params: Record<string, string | number> = {
      lossPct: 3.5,
      lossBb: 0.4,
      action: "Call",
      best: "Raise",
      freq: 25,
      sizes: "33%/75%",
      mdf: 67,
      call: 50,
      pot: 200,
      need: 25,
      equity: 33,
      spr: 1.2,
    };

    setLocale("en");
    const enData = await loadCoachData();
    for (const key of Object.keys(enData.reasons)) {
      const rendered = renderReason(key, params, enData.reasons);
      expect(rendered, `rendered ${key} contains CJK`).not.toMatch(CJK);
      expect(rendered, `rendered ${key} has unresolved placeholder`).not.toMatch(/\{[a-zA-Z]+\}/);
    }
    expect(enData.concepts.find((c) => c.id === "mdf")?.name).toBe(
      "Minimum defense frequency (MDF)",
    );

    setLocale("zh");
    const zhData = await loadCoachData();
    expect(zhData.reasons["grade.ok"]).toMatch(CJK);
    expect(zhData.concepts.find((c) => c.id === "mdf")?.name).toMatch(CJK);
  });
});
