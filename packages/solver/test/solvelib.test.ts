// 解库读取端：f16 量化误差、容器解码、loadFlopSolution（用提交进仓库的样本解）。
import { gunzipSync, gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Card } from "@pp/evaluator";
import {
  canonicalFlop,
  decodeFlopContainer,
  decodeFlopFile,
  float16ToFloat32,
  float32ToFloat16,
  loadFlopSolution,
  registerFlopIndex,
  representativeOf,
  remapHands,
  type FlopIndex,
} from "../src/index";

const repoFile = (rel: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${rel}`, import.meta.url)));

const idx = JSON.parse(repoFile("data/flops/index.json").toString()) as FlopIndex;
registerFlopIndex(idx);

describe("float16 编解码", () => {
  it("freq 值域 [0,1] 往返误差 ≤ 0.001", () => {
    for (const v of [0, 1, 0.5, 0.25, 0.75, 0.001, 0.999, 1 / 3, 0.123456789]) {
      expect(Math.abs(float16ToFloat32(float32ToFloat16(v)) - v)).toBeLessThanOrEqual(0.001);
    }
  });

  it("EV/Stack 值域 ±2 往返误差 ≤ 0.001", () => {
    for (const v of [-2, -1.5, -1, -0.37, 0, 0.42, 1, 1.05, 2]) {
      expect(Math.abs(float16ToFloat32(float32ToFloat16(v)) - v)).toBeLessThanOrEqual(0.001);
    }
  });
});

describe("decodeFlopContainer / decodeFlopFile", () => {
  const RAW_SAMPLE = repoFile("data/solves/sample/srp-btn-vs-bb/AhKd2c.ppflop");

  it("头部字段 + 结构完整性（样本文件）", async () => {
    const sol = await decodeFlopFile(new Uint8Array(RAW_SAMPLE));
    expect(sol.formatVersion).toBe(1);
    expect(sol.scenario).toBe("srp-btn-vs-bb");
    expect(sol.flop.join("")).toBe("AhKd2c");
    expect(sol.canonicalFlop).toBe("AaKb2c");
    expect(sol.pot).toBe(550);
    expect(sol.exploitabilityPct).toBeLessThanOrEqual(0.5);
    expect(sol.root.kind).toBe("decision");
    expect(sol.root.player).toBe("oop");
    expect(sol.root.hands!.length).toBe(sol.oopHands.length);
    // 每个组合频率和 ≈ 1
    for (const h of sol.root.hands!) {
      expect(h.freqs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
      expect(h.evs).toHaveLength(h.freqs.length);
    }
    // 子节点 = 根动作数（expandDepth=1：每个动作一个回应节点元数据）
    expect(sol.root.children!.length).toBe(sol.root.actions!.length);
  });

  it("容器损坏 / 版本不符时报错", async () => {
    const raw = gunzipSync(RAW_SAMPLE);
    expect(() => decodeFlopContainer(new Uint8Array(raw.subarray(0, 30)))).toThrow();
    const badVer = new Uint8Array(raw);
    badVer[4] = 99;
    expect(() => decodeFlopContainer(badVer)).toThrow(/version/);
    // 非 gzip
    await expect(decodeFlopFile(new Uint8Array([1, 2, 3]))).rejects.toThrow();
    // 非 magic
    const notPPFL = gzipSync(new Uint8Array(64));
    expect(() => decodeFlopContainer(new Uint8Array(notPPFL))).toThrow();
  });
});

describe("loadFlopSolution", () => {
  it("实际翻牌 = 代表翻牌 → exact=true 且读到对应解", async () => {
    const rep = representativeOf(["Ah", "Kd", "2c"] as Card[]);
    const r = await loadFlopSolution("srp-btn-vs-bb", ["Ah", "Kd", "2c"] as Card[], {
      lib: "sample",
    });
    expect(r.exact).toBe(true);
    expect(r.flop).toEqual(rep.flop);
    expect(r.solution.canonicalFlop).toBe(canonicalFlop(rep.flop));
  });

  it("同构但花色不同的实际翻牌 → 同一代表解，组合可映回真实花色", async () => {
    const actual = ["Ac", "Kh", "2d"] as Card[]; // canonical AaKb2c → rep AhKd2c
    const r = await loadFlopSolution("srp-btn-vs-bb", actual, { lib: "sample" });
    expect(r.exact).toBe(true); // canonical 形即代表 → 精确（经花色置换）
    expect(r.flop.join("")).toBe("AhKd2c");
    // 组合映回真实花色：结果不得含 actual 牌面上的牌
    const mapped = remapHands(r.solution.oopHands.slice(0, 50), r.flop, actual);
    const board = new Set(actual);
    for (const h of mapped) {
      expect(board.has(h.slice(0, 2) as Card)).toBe(false);
      expect(board.has(h.slice(2, 4) as Card)).toBe(false);
    }
  });
});
