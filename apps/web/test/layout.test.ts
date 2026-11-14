import { describe, expect, it } from "vitest";
import { integerScale, layoutFor } from "../src/game/layout";
import { readDebugOptions } from "../src/debug";

describe("布局切换", () => {
  it("按视口宽高比和宽度选择 PC / 手机布局", () => {
    expect(layoutFor(1280, 800)).toBe("pc");
    expect(layoutFor(375, 812)).toBe("mobile");
    expect(layoutFor(884, 1000)).toBe("tablet"); // 折叠屏展开：接近方形 → 平板专用布局
    expect(layoutFor(412, 915)).toBe("mobile"); // 折叠屏折叠：竖屏窄屏 → 手机
    expect(layoutFor(768, 1024)).toBe("mobile");
    expect(layoutFor(1024, 768)).toBe("pc");
    expect(layoutFor(900, 1100)).toBe("tablet");
    expect(layoutFor(1000, 1000)).toBe("tablet");
  });

  it("像素画布取整数倍缩放", () => {
    expect(integerScale("pc", 1280, 800)).toBe(2);
    expect(integerScale("tablet", 856, 682)).toBe(2);
    expect(integerScale("tablet", 800, 600)).toBe(1);
    expect(integerScale("mobile", 375, 812)).toBe(1);
    expect(integerScale("mobile", 600, 1000)).toBe(2);
  });
});

describe("调试参数", () => {
  it("解析 autoplay / heroBot / speed / seed / hold", () => {
    expect(readDebugOptions("?autoplay=200&heroBot=gto&speed=max&seed=42&hold=showdown", true)).toEqual({
      autoplay: 200,
      heroBot: "gto",
      speed: "max",
      seed: 42,
      holdShowdown: true,
    });
  });

  it("忽略非法值", () => {
    expect(readDebugOptions("?autoplay=-3&speed=turbo&seed=abc&hold=1", true)).toEqual({
      autoplay: null,
      heroBot: null,
      speed: null,
      seed: null,
      holdShowdown: false,
    });
    expect(readDebugOptions("")).toEqual({
      autoplay: null,
      heroBot: null,
      speed: null,
      seed: null,
      holdShowdown: false,
    });
  });

  it("生产构建（enabled=false）完全忽略调试参数", () => {
    expect(readDebugOptions("?autoplay=200&speed=max&seed=42&hold=showdown", false)).toEqual({
      autoplay: null,
      heroBot: null,
      speed: null,
      seed: null,
      holdShowdown: false,
    });
  });
});
