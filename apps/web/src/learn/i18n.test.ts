import { afterEach, describe, expect, it } from "vitest";
import { DRILL_KINDS, generate } from "@pp/drills";
import { seededRng } from "@pp/evaluator";
import { setLocale } from "@pp/i18n";
import { CONCEPT_NODES, conceptName } from "./curriculum";
import { answerText, answerUnit, explainChips } from "./drills/explanations";
import { DIFFICULTY_META, KIND_META } from "./drills/session";
import { dueText, probText, simpleify } from "./format";
import { getHandbook, openHandbook } from "./handbook/data";

const CJK = /[\u3400-\u9fff]/;

afterEach(() => {
  setLocale("zh");
});

describe("apps/web/src/learn i18n (en)", () => {
  it("KIND_META and DIFFICULTY_META contain no CJK in English mode", () => {
    setLocale("en");
    for (const kind of DRILL_KINDS) {
      const m = KIND_META[kind];
      expect(m.name, `${kind} name`).not.toMatch(CJK);
      expect(m.short, `${kind} short`).not.toMatch(CJK);
      expect(m.desc, `${kind} desc`).not.toMatch(CJK);
    }
    for (const d of ["easy", "medium", "hard"] as const) {
      expect(DIFFICULTY_META[d].name, `${d} name`).not.toMatch(CJK);
      expect(DIFFICULTY_META[d].desc, `${d} desc`).not.toMatch(CJK);
    }
  });

  it("explainChips, answerText, answerUnit and formatters contain no CJK in English mode", () => {
    setLocale("en");
    for (const kind of DRILL_KINDS) {
      const drill = generate(kind, "medium", seededRng(9001 + kind.length * 37));
      expect(answerText(drill), `${kind} answerText`).not.toMatch(CJK);
      expect(answerUnit(drill), `${kind} answerUnit`).not.toMatch(CJK);
      for (const mode of ["simple", "pro"] as const) {
        const chips = explainChips(drill, mode);
        expect(chips.length).toBeGreaterThan(0);
        for (const c of chips) {
          expect(c.text, `${kind}/${mode}/${c.id} text`).not.toMatch(CJK);
          expect(c.spec.title, `${kind}/${mode}/${c.id} title`).not.toMatch(CJK);
          if (c.spec.formula) expect(c.spec.formula).not.toMatch(CJK);
          if (c.spec.substitution) expect(c.spec.substitution).not.toMatch(CJK);
          if (c.spec.result) expect(c.spec.result).not.toMatch(CJK);
          if (c.spec.note) expect(c.spec.note).not.toMatch(CJK);
          if (c.spec.method) expect(c.spec.method).not.toMatch(CJK);
        }
      }
    }
    expect(probText(0.326, "simple")).not.toMatch(CJK);
    expect(probText(0.326, "pro")).not.toMatch(CJK);
    expect(simpleify("You need 25% equity.", "simple")).not.toMatch(CJK);
    expect(dueText(Date.now() + 86_400_000, Date.now())).not.toMatch(CJK);
  });

  it("every concept name translates cleanly to English with no CJK", () => {
    setLocale("en");
    expect(CONCEPT_NODES.length).toBeGreaterThanOrEqual(50);
    for (const n of CONCEPT_NODES) {
      expect(conceptName(n.id), `concept ${n.id}`).not.toMatch(CJK);
    }
  });

  it("loads all 7 English handbook volumes with no CJK and resolves openHandbook", () => {
    setLocale("en");
    const vols = getHandbook();
    expect(vols).toHaveLength(7);
    for (const v of vols) {
      expect(v.subtitle, `vol ${v.no} subtitle`).not.toMatch(CJK);
      expect(v.rawTitle, `vol ${v.no} rawTitle`).not.toMatch(CJK);
      expect(v.excerpt, `vol ${v.no} excerpt`).not.toMatch(CJK);
      expect(v.html, `vol ${v.no} html`).not.toMatch(CJK);
      for (const h of v.headings) {
        expect(h.title, `vol ${v.no} heading ${h.id}`).not.toMatch(CJK);
      }
    }
    const mdfLoc = openHandbook("MDF");
    expect(mdfLoc).not.toBeNull();
    expect(mdfLoc?.volume).toBe(5);
    expect(mdfLoc?.sectionTitle).not.toMatch(CJK);

    const potOddsLoc = openHandbook("pot odds");
    expect(potOddsLoc).not.toBeNull();
    expect(potOddsLoc?.volume).toBe(1);
    expect(potOddsLoc?.sectionTitle).not.toMatch(CJK);

    const blockersLoc = openHandbook("blockers");
    expect(blockersLoc).not.toBeNull();
    expect(blockersLoc?.volume).toBe(6);
    expect(blockersLoc?.sectionTitle).not.toMatch(CJK);
  });

  it("keeps Chinese defaults intact", () => {
    setLocale("zh");
    expect(KIND_META.preflop.name).toBe("翻前范围");
    expect(getHandbook()[0]!.subtitle).toMatch(CJK);
    expect(conceptName("preflop")).toBe("翻前策略");
  });
});
