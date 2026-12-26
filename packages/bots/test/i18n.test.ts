import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import {
  PERSONAS,
  createNoviceBot,
  createRandomBot,
  createStyleBot,
  type Persona,
} from "../src/index";

const CJK = /[\u3400-\u9fff]/;

describe("bots i18n (en)", () => {
  afterEach(() => {
    setLocale("zh");
  });

  it("emits English bot names and persona labels with no CJK", () => {
    setLocale("en");
    const personas: Persona[] = ["rock", "maniac", "fish", "reg"];
    for (const p of personas) {
      expect(PERSONAS[p].label).not.toMatch(CJK);
      expect(createStyleBot({ persona: p, difficulty: "normal" }).name).not.toMatch(CJK);
    }
    expect(PERSONAS.rock.label).toBe("Rock");
    expect(PERSONAS.maniac.label).toBe("Maniac");
    expect(PERSONAS.fish.label).toBe("Fish");
    expect(PERSONAS.reg.label).toBe("Reg");
    expect(createNoviceBot().name).toBe("Novice");
    expect(createRandomBot().name).toBe("Random");
  });

  it("keeps Chinese defaults when locale is zh", () => {
    setLocale("zh");
    expect(PERSONAS.rock.label).toBe("岩石");
    expect(createNoviceBot().name).toBe("新手");
    expect(createRandomBot().name).toBe("随机");
  });
});
