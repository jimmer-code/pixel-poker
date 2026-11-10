// 辅助档位：阈值自动下降、滞回、手动覆盖优先、清除手动回自动。
import { describe, expect, it } from "vitest";
import {
  assistTier,
  createProgressState,
  recordHandDecision,
  setAssistOverride,
  stepTier,
  type ProgressState,
} from "../src/index";
import { T0, testConfig, testCtx } from "./helpers";

const CFG = testConfig().assist;

function feed(s: ProgressState, s1: number, at: number, concept = "root.a.1") {
  // s1=1 用 best+0 损失；s1=0 用 blunder+满损失
  return recordHandDecision(
    s,
    {
      at,
      grade: s1 >= 0.5 ? "best" : "blunder",
      evLossPotPct: s1 >= 0.5 ? 0 : 20,
      conceptIds: [concept],
    },
    testCtx(at),
  );
}

describe("自动档位", () => {
  it("未见过的概念默认 L3；熟练度跨阈值自动 L2 → L1", () => {
    let s = createProgressState();
    expect(assistTier(s, "root.a.1")).toBe("L3");
    // 4 个满分事件：4/6 = 66.7 ≥55 → L2（同刻喂入，衰减权重都 =1）
    for (let i = 0; i < 4; i++) s = feed(s, 1, T0);
    expect(assistTier(s, "root.a.1")).toBe("L2");
    // 8 个满分事件：8/10 = 80 ≥80 → L1
    for (let i = 0; i < 4; i++) s = feed(s, 1, T0);
    expect(assistTier(s, "root.a.1")).toBe("L1");
  });

  it("滞回：L2 跌破阈值不立刻回退，穿过 阈值−滞回带 才回 L3", () => {
    let s = createProgressState();
    for (let i = 0; i < 5; i++) s = feed(s, 1, T0); // 5/7=71.4 → L2
    expect(assistTier(s, "root.a.1")).toBe("L2");
    // 连错：5/8=62.5 → 5/9=55.6 → 5/10=50：50 仍 ≥ 55−5=50 → 保持 L2
    for (let i = 0; i < 3; i++) s = feed(s, 0, T0);
    expect(assistTier(s, "root.a.1")).toBe("L2");
    // 5/11=45.5 < 50 → 回 L3
    s = feed(s, 0, T0);
    expect(assistTier(s, "root.a.1")).toBe("L3");
  });

  it("stepTier 边界", () => {
    expect(stepTier("L3", 54.9, CFG)).toBe("L3");
    expect(stepTier("L3", 55, CFG)).toBe("L2");
    expect(stepTier("L2", 79.9, CFG)).toBe("L2");
    expect(stepTier("L2", 80, CFG)).toBe("L1");
    // L1 回退需要 < 80−5
    expect(stepTier("L1", 76, CFG)).toBe("L1");
    expect(stepTier("L1", 74.9, CFG)).toBe("L2");
    // L2 回退需要 < 55−5
    expect(stepTier("L2", 50, CFG)).toBe("L2");
    expect(stepTier("L2", 49.9, CFG)).toBe("L3");
  });
});

describe("手动覆盖", () => {
  it("手动优先于自动，清除后回到自动档", () => {
    let s = createProgressState();
    for (let i = 0; i < 5; i++) s = feed(s, 1, T0 + i); // 自动 L2
    s = setAssistOverride(s, "root.a.1", "L3");
    expect(assistTier(s, "root.a.1")).toBe("L3");
    s = setAssistOverride(s, "root.a.1", "L1");
    expect(assistTier(s, "root.a.1")).toBe("L1");
    s = setAssistOverride(s, "root.a.1", null);
    expect(assistTier(s, "root.a.1")).toBe("L2");
    // 手动不影响别的概念
    expect(assistTier(s, "other")).toBe("L3");
  });
});
