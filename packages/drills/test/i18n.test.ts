import { afterEach, describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import { setLocale } from "@pp/i18n";
import { DRILL_KINDS, generate, grade, type Difficulty } from "../src/index";

const CJK = /[\u3400-\u9fff]/;
const DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];

afterEach(() => {
  setLocale("zh");
});

describe("@pp/drills i18n (en)", () => {
  it("generates all 7 drill kinds × 3 difficulties with no CJK in English mode", () => {
    setLocale("en");
    for (const kind of DRILL_KINDS) {
      for (const difficulty of DIFFICULTIES) {
        const drill = generate(kind, difficulty, seededRng(123456 + kind.length * 97 + difficulty.length));
        expect(drill.prompt, `${kind}/${difficulty} prompt`).not.toMatch(CJK);
        if (drill.options) {
          for (const opt of drill.options) {
            expect(opt, `${kind}/${difficulty} option`).not.toMatch(CJK);
          }
        }
        const ans = Array.isArray(drill.answer) ? drill.answer[0]! : drill.answer;
        const graded = grade(drill, ans);
        expect(graded.explanation, `${kind}/${difficulty} explanation`).not.toMatch(CJK);
      }
    }
  });

  it("keeps Chinese output by default", () => {
    setLocale("zh");
    const drill = generate("preflop", "easy", seededRng(42));
    expect(drill.prompt).toMatch(CJK);
    expect(drill.options?.[0]).toMatch(CJK);
  });
});
