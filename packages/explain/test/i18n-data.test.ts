import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { setLocale } from "@pp/i18n";
import {
  getExplainData,
  loadExplainData,
  parseExplainYaml,
  parseMantrasYaml,
} from "../src/data";
import { makeNum, renderSegs, segsToText } from "../src/display";

const CJK = /[\u3400-\u9fff]/;

function tokens(tpl: string): string[] {
  const out: string[] = [];
  for (const m of tpl.matchAll(/\{([nst]):([^{}]+)\}/g)) {
    const kind = m[1]!;
    const body = m[2]!;
    if (kind === "t") {
      const id = body.split("|", 1)[0]!;
      out.push(`t:${id}`);
    } else {
      out.push(`${kind}:${body}`);
    }
  }
  return out.sort();
}

const EXPLAIN_ZH = parseExplainYaml(
  readFileSync(new URL("../../../data/coach/explain.zh.yaml", import.meta.url), "utf8"),
);
const EXPLAIN_EN = parseExplainYaml(
  readFileSync(new URL("../../../data/coach/explain.en.yaml", import.meta.url), "utf8"),
);

afterEach(() => {
  setLocale("zh");
});

describe("explain YAML i18n", () => {
  it("explain.zh.yaml and explain.en.yaml have identical template keys, tokens, and phrase keys", () => {
    const zhKeys = Object.keys(EXPLAIN_ZH.templates).sort();
    const enKeys = Object.keys(EXPLAIN_EN.templates).sort();
    expect(enKeys).toEqual(zhKeys);

    for (const key of zhKeys) {
      const enTpl = EXPLAIN_EN.templates[key]!;
      const zhTpl = EXPLAIN_ZH.templates[key]!;
      expect(enTpl, `explain.en templates.${key} contains CJK`).not.toMatch(CJK);
      expect(tokens(enTpl), `token mismatch for templates.${key}`).toEqual(tokens(zhTpl));
    }

    const zhGroups = Object.keys(EXPLAIN_ZH.phrases).sort();
    const enGroups = Object.keys(EXPLAIN_EN.phrases).sort();
    expect(enGroups).toEqual(zhGroups);

    for (const group of zhGroups) {
      const zhInner = EXPLAIN_ZH.phrases[group]!;
      const enInner = EXPLAIN_EN.phrases[group]!;
      expect(Object.keys(enInner).sort(), `phrases.${group} keys mismatch`).toEqual(
        Object.keys(zhInner).sort(),
      );
      for (const [k, v] of Object.entries(enInner)) {
        expect(v, `phrases.${group}.${k} contains CJK`).not.toMatch(CJK);
      }
    }
  });

  it("mantras.yaml has non-empty English textEn for every mantra with no CJK", () => {
    const mantras = parseMantrasYaml(
      readFileSync(new URL("../../../data/coach/mantras.yaml", import.meta.url), "utf8"),
    );
    expect(mantras.length).toBeGreaterThanOrEqual(10);
    setLocale("en");
    for (const m of mantras) {
      expect(m.textEn, `${m.id} missing textEn`).toBeTruthy();
      expect(m.textEn, `${m.id} textEn contains CJK`).not.toMatch(CJK);
      expect(m.text, `${m.id} text in en mode contains CJK`).not.toMatch(CJK);
    }
    setLocale("zh");
    expect(mantras[0]?.text).toMatch(CJK);
  });

  it("loadExplainData() and getExplainData() serve English templates, reasons, mantras, and concepts in en mode", async () => {
    setLocale("en");
    const asyncData = await loadExplainData();
    const syncData = getExplainData();

    expect(syncData.templates.templates["fb.odds"]).toBe(asyncData.templates.templates["fb.odds"]);
    expect(asyncData.reasons["grade.ok"]).not.toMatch(CJK);
    expect(asyncData.concepts.find((c) => c.id === "odds.pot-odds")?.name).not.toMatch(CJK);
    expect(asyncData.mantras[0]?.text).not.toMatch(CJK);

    // Render sample templates with {n:}, {s:}, and {t:} tokens.
    const numbers = {
      call: makeNum("call", "chips", 50, "test"),
      potTotal: makeNum("potTotal", "chips", 200, "test"),
      need: makeNum("need", "prob", 0.25, "test"),
      evLossPotPct: makeNum("evLossPotPct", "potPct", 3.5, "test"),
      evLossBb: makeNum("evLossBb", "bb", 0.4, "test"),
      limpers: makeNum("limpers", "count", 2, "test"),
    };
    const oddsSegs = renderSegs(asyncData.templates.templates["fb.odds"]!, {
      numbers,
      params: {},
      conceptIds: asyncData.conceptIds,
      known: new Set(["odds.pot-odds"]),
    });
    expect(segsToText(oddsSegs, numbers, "pro")).not.toMatch(CJK);
    expect(oddsSegs.some((s) => s.t === "term" && s.text === "pot odds")).toBe(true);

    const okSegs = renderSegs(asyncData.templates.templates["dr.grade.ok"]!, {
      numbers,
      params: { best: "Raise" },
      conceptIds: asyncData.conceptIds,
      known: new Set(),
    });
    expect(segsToText(okSegs, numbers, "pro")).not.toMatch(CJK);

    const limpSegs = renderSegs(asyncData.templates.templates["r.l4.limp"]!, {
      numbers,
      params: {
        pos: asyncData.templates.phrases.position!.BTN!,
        why: asyncData.templates.phrases.limpWhy!.iso!,
      },
      conceptIds: asyncData.conceptIds,
      known: new Set(),
    });
    expect(segsToText(limpSegs, numbers, "pro")).not.toMatch(CJK);

    // Switching back to zh serves Chinese data.
    setLocale("zh");
    const zhData = getExplainData();
    expect(zhData.templates.templates["fb.odds"]).toMatch(CJK);
    expect(zhData.reasons["grade.ok"]).toMatch(CJK);
    expect(zhData.mantras[0]?.text).toMatch(CJK);
  });
});
