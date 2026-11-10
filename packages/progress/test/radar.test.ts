// 雷达图：按配置大类汇总（子树并集），未覆盖大类为 0。
import { describe, expect, it } from "vitest";
import { createProgressState, radar, recordHandDecision } from "../src/index";
import { T0, testCtx } from "./helpers";

describe("雷达图数据", () => {
  it("大类分数 = 子树并集上的熟练度；未覆盖为 0", () => {
    const ctx = testCtx(T0);
    let s = createProgressState();
    // 3 个满分事件打在 root.a.1 → root 组 3/5=60；other 组 0
    for (let i = 0; i < 3; i++) {
      s = recordHandDecision(
        s,
        { at: T0 + i, grade: "best", evLossPotPct: 0, conceptIds: ["root.a.1"] },
        ctx,
      );
    }
    const r = radar(s, ctx);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ id: "r1", label: "根组" });
    expect(r[0]!.score).toBeCloseTo(60, 6);
    expect(r[1]!.score).toBe(0);
  });

  it("多根组并集：一条证据只算一次（同一事件跨根去重）", () => {
    const ctx = testCtx(T0, {
      radar: [{ id: "all", label: "全部", roots: ["root", "other"] }],
    });
    let s = createProgressState();
    s = recordHandDecision(
      s,
      { at: T0, grade: "best", evLossPotPct: 0, conceptIds: ["root.a.1", "other.b"] },
      ctx,
    );
    const r = radar(s, ctx);
    // 事件在两个根的子树并集里只计 1 次：1/(2+1)
    expect(r[0]!.score).toBeCloseTo((1 / 3) * 100, 6);
  });
});
