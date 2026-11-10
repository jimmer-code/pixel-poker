import { describe, expect, it } from "vitest";
import { enumerateOuts } from "../src/util";

describe("脏 outs 只算真正的牌型升级", () => {
  it("T♥A♦5♥2♣，4♣7♣ 对 A♠T♣：干净 outs 是四张 3，脏 outs 不包括只变大踢脚或配公共牌的牌", () => {
    const r = enumerateOuts(["4c", "7c"], ["As", "Tc"], ["Th", "Ad", "5h", "2c"]);
    expect(r.outs.sort()).toEqual(["3c", "3d", "3h", "3s"]);
    // 配到自己的 4 或 7（一对，但仍输给两对）才算脏 outs：4♦4♥4♠ + 7♦7♥7♠ = 6 张
    expect(r.dirty.sort()).toEqual(["4d", "4h", "4s", "7d", "7h", "7s"]);
    expect(r.live).toBe(44);
  });
});
