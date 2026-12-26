import { afterEach, describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import { setLocale } from "@pp/i18n";
import {
  drawRows,
  outsEstimate,
  PREFLOP_MATCHUPS,
  RANGE_PRESETS,
  sizingRows,
} from "../src/calc/compute";
import {
  genMental,
  gradeMental,
  MENTAL_KINDS,
  type MentalKind,
} from "../src/calc/mental";

const CJK = /[\u3400-\u9fff]/;

describe("calc i18n (en)", () => {
  afterEach(() => {
    setLocale("zh");
  });

  it("emits no CJK in compute.ts labels and outsEstimate text", () => {
    setLocale("en");
    for (const p of RANGE_PRESETS) {
      expect(p.label, `RANGE_PRESETS.${p.id}`).not.toMatch(CJK);
    }
    for (const r of sizingRows()) {
      expect(r.label, "sizingRows").not.toMatch(CJK);
    }
    for (const r of drawRows()) {
      expect(r.label, "drawRows").not.toMatch(CJK);
    }
    for (const m of PREFLOP_MATCHUPS) {
      expect(m.label, "PREFLOP_MATCHUPS").not.toMatch(CJK);
    }
    for (const outs of [4, 8, 9, 15]) {
      for (const street of ["one", "two"] as const) {
        const est = outsEstimate(outs, 47, street);
        expect(est.estimateText, `outsEstimate(${outs},${street}).estimateText`).not.toMatch(CJK);
        expect(est.exactText, `outsEstimate(${outs},${street}).exactText`).not.toMatch(CJK);
      }
    }
  });

  it("emits no CJK in mental.ts kinds, questions, and grading feedback", { timeout: 30_000 }, () => {
    setLocale("en");
    for (const k of MENTAL_KINDS) {
      expect(k.label, `MENTAL_KINDS.${k.id}`).not.toMatch(CJK);
    }
    const kinds: MentalKind[] = ["pot-odds", "outs", "equity-est", "call-fold", "preflop-allin"];
    for (const kind of kinds) {
      const trials = kind === "preflop-allin" ? 4 : 15;
      for (let i = 0; i < trials; i++) {
        const q = genMental(kind, seededRng(1000 + i));
        expect(q.title, `${kind}.title`).not.toMatch(CJK);
        expect(q.prompt, `${kind}.prompt`).not.toMatch(CJK);
        if (q.note) expect(q.note, `${kind}.note`).not.toMatch(CJK);
        if (q.unit) expect(q.unit, `${kind}.unit`).not.toMatch(CJK);
        if (q.options) {
          for (const opt of q.options) expect(opt, `${kind}.option`).not.toMatch(CJK);
        }
        expect(q.explain, `${kind}.explain`).not.toMatch(CJK);

        const gRight = gradeMental(q, q.answer);
        expect(gRight.expected, `${kind}.grade.expected`).not.toMatch(CJK);
        expect(gRight.explain, `${kind}.grade.explain`).not.toMatch(CJK);

        const gWrong = gradeMental(q, q.input === "choice" ? 1 - q.answer : q.answer + 99);
        expect(gWrong.expected, `${kind}.gradeWrong.expected`).not.toMatch(CJK);
        expect(gWrong.explain, `${kind}.gradeWrong.explain`).not.toMatch(CJK);
      }
    }
  });

  it("keeps Chinese labels when locale is zh", () => {
    setLocale("zh");
    expect(RANGE_PRESETS[0]!.label).toBe("紧 ~10%");
    expect(sizingRows().find((r) => r.ratio === 1)!.label).toBe("满池");
    expect(MENTAL_KINDS.find((k) => k.id === "call-fold")!.label).toBe("跟还是弃");
  });
});
