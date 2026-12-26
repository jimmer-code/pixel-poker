import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import { getFixtureExplain } from "./explanation";

const CJK = /[\u3400-\u9fff\uff0c\u3002\uff1b\uff1a\u3001\u300c\u300d]/;

afterEach(() => setLocale("zh"));

describe("HUD explanation fixtures i18n", () => {
  it("emits English with no CJK when locale is en", () => {
    setLocale("en");
    const payload = getFixtureExplain();
    expect(JSON.stringify(payload)).not.toMatch(CJK);
    expect(payload.explanation.headline).toContain("Mostly call");
    expect(payload.decisionReview.heroAction.label).toBe("Call 150");
  });

  it("keeps Chinese copy when locale is zh", () => {
    setLocale("zh");
    const payload = getFixtureExplain();
    expect(payload.explanation.headline).toBe("跟注为主，偶尔加注，别弃牌。");
    expect(payload.decisionReview.heroAction.label).toBe("跟注 150");
  });
});
