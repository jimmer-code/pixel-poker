import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import { DEFAULT_SPOT_DISTRIBUTION, generateSpots } from "../src/training/spots";

describe("局面快练出题器", () => {
  it("只返回引擎可行动且牌面不冲突的 L1/L2 局面", async () => {
    const spots = await generateSpots({ count: 24, rng: seededRng(36) });
    expect(spots).toHaveLength(24);
    for (const spot of spots) {
      expect(spot.obs.toAct).toBe(spot.heroSeat);
      expect(spot.obs.legal).not.toBeNull();
      expect(spot.obs.holeCards).not.toBeNull();
      const seen = [...(spot.obs.holeCards ?? []), ...spot.obs.board];
      expect(new Set(seen).size).toBe(seen.length);
      expect(spot.obs.events.some((event) => event.type === "showdown")).toBe(false);
      expect(spot.conceptIds.length).toBeGreaterThan(0);
    }
    expect(spots.some((spot) => spot.origin === "preflop")).toBe(true);
    expect(spots.some((spot) => spot.origin === "flop")).toBe(true);
  });

  it("同一个种子可复现，并覆盖翻牌三个行动节点", async () => {
    const a = await generateSpots({ count: 18, rng: seededRng(123), origins: ["flop"] });
    const b = await generateSpots({ count: 18, rng: seededRng(123), origins: ["flop"] });
    expect(a.map((spot) => spot.id)).toEqual(b.map((spot) => spot.id));
    expect(a.some((spot) => spot.label.startsWith("OOP"))).toBe(true);
    expect(a.some((spot) => spot.label.startsWith("IP 面对过牌"))).toBe(true);
    expect(a.some((spot) => spot.label.startsWith("IP 面对持续下注"))).toBe(true);
  });

  it("focusConceptIds 优先命中目标概念", async () => {
    const spots = await generateSpots({ count: 20, rng: seededRng(2026), origins: ["preflop"], focusConceptIds: ["preflop.3bet"] });
    const hit = spots.filter((spot) => spot.conceptIds.includes("preflop.3bet")).length;
    expect(hit).toBeGreaterThanOrEqual(10);
    expect(hit / spots.length).toBeGreaterThan(0.5);
  });

  it("200 道翻前题符合可调默认配比（±5 个百分点）", async () => {
    const spots = await generateSpots({ count: 200, rng: seededRng(20261115), origins: ["preflop"] });
    const counts = {
      rfi: spots.filter((spot) => spot.conceptIds.includes("preflop.rfi")).length,
      "bb-defense": spots.filter((spot) => spot.conceptIds.includes("preflop.bb-defense")).length,
      "vs-rfi": spots.filter((spot) => spot.conceptIds.includes("preflop.vs-rfi") && !spot.conceptIds.includes("preflop.bb-defense")).length,
      "vs-3bet": spots.filter((spot) => spot.conceptIds.includes("preflop.3bet")).length,
      "vs-4bet": spots.filter((spot) => spot.conceptIds.includes("preflop.4bet")).length,
    };
    for (const [bucket, target] of Object.entries(DEFAULT_SPOT_DISTRIBUTION)) {
      expect((counts[bucket as keyof typeof counts] ?? 0) / spots.length).toBeCloseTo(target, 1);
    }
  });
});
