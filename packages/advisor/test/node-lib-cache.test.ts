import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createNodeSolveLib } from "../src/index";

const SAMPLE_DIR = fileURLToPath(new URL("../../../data/solves/sample", import.meta.url));

describe("Node shared solve lib", () => {
  it("两个并发房间命中同一翻牌时只解码一次", async () => {
    const lib = createNodeSolveLib({ solveLibDir: SAMPLE_DIR, maxEntries: 4 });
    const [a, b] = await Promise.all([
      lib.load("srp-btn-vs-bb", ["Ah", "Kd", "2c"]),
      lib.load("srp-btn-vs-bb", ["Ah", "Kd", "2c"]),
    ]);
    expect(a.solution).toBe(b.solution);
    expect(lib.stats().loads).toBe(1);
    expect(lib.stats().hits).toBe(1);
  });

  it("超过条数上限会淘汰最旧翻牌", async () => {
    const lib = createNodeSolveLib({ solveLibDir: SAMPLE_DIR, maxEntries: 1 });
    await lib.load("srp-btn-vs-bb", ["Ah", "Kd", "2c"]);
    await lib.load("srp-btn-vs-bb", ["Qd", "Jd", "Tc"]);
    await lib.load("srp-btn-vs-bb", ["Ah", "Kd", "2c"]);
    const stats = lib.stats();
    expect(stats.entries).toBe(1);
    expect(stats.evictions).toBeGreaterThanOrEqual(2);
    expect(stats.loads).toBe(3);
  });
});
