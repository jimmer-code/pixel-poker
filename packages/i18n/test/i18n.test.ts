import { afterEach, describe, expect, it } from "vitest";
import { getLocale, setLocale, tr } from "../src/index";

describe("@pp/i18n", () => {
  afterEach(() => setLocale("zh"));

  it("defaults to Chinese outside a browser", () => {
    expect(getLocale()).toBe("zh");
    expect(tr("Fold", "弃牌")).toBe("弃牌");
  });

  it("switches with setLocale", () => {
    setLocale("en");
    expect(tr("Fold", "弃牌")).toBe("Fold");
  });
});
