// 正确性测试（PLAN 13 节「求解器接入的正确性」）：
// 1. 河牌极化玩具博弈：进攻方 = 坚果+空气、防守方 = 纯抓诈唬。
//    理论：下注尺度 b、底池 p 时，诈唬占下注范围 b/(p+2b)，防守方跟注频率 p/(p+b)（MDF）。
// 2. 组合顺序 / 花色同构：同类组合频率一致、无错位。
// 3. 原生 CLI 与 WASM 同一局面策略差异 ≤ 1 个百分点。
//
// 测试不再负责构建（在测试进程里编 Rust 会阻塞 vitest worker 触发 RPC 超时）：
// 产物必须先由 `pnpm build:solver`（= solver/build.sh）编好，缺失时 beforeAll 直接报错。
// 本文件属于 vitest 的 slow project（求解真实跑迭代），由 pnpm test:slow / pnpm check 执行。

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { Card } from "@pp/evaluator";
import {
  loadBetTree,
  solve,
  solveSpec,
  type NodeStrategy,
  type SolveResult,
  type SolveSpec,
} from "../src/index";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const NATIVE_BIN = join(REPO, "solver/target/release/pp-solve-batch");
const WASM_JS = join(REPO, "packages/solver/wasm/pp_solver_wasm.js");

beforeAll(() => {
  const missing = [NATIVE_BIN, WASM_JS].filter((p) => !existsSync(p));
  if (missing.length > 0) {
    throw new Error(
      `求解器产物缺失：\n${missing.map((p) => `  ${p}`).join("\n")}\n` +
        "先在仓库根目录执行 pnpm build:solver（需要 Rust stable + wasm32-unknown-unknown target + wasm-pack）。",
    );
  }
});

/** 用原生 CLI 解同一个 spec（对拍时锁单线程，消除浮点求和顺序差异）。 */
function solveNative(spec: SolveSpec): SolveResult {
  const dir = mkdtempSync(join(tmpdir(), "pp-solve-"));
  const input = join(dir, "in.json");
  writeFileSync(input, JSON.stringify(spec));
  const out = execFileSync(NATIVE_BIN, [input], {
    env: { ...process.env, RAYON_NUM_THREADS: "1" },
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out.toString()) as SolveResult;
}

// ---------- 河牌极化玩具博弈 ----------
// 牌面 2s3d4h5cKd：A 组成轮子（A2345），6 组成 6 高顺子（23456），都是对子的坚果；
// QQ 是第二大对子 = 纯抓诈唬（输给顺子、赢 T 高空气）；T9o = 纯空气。
const TOY_BOARD: Card[] = ["2s", "3d", "4h", "5c", "Kd"];

function toySpec(betPct: number): SolveSpec {
  const street = { bet: `${betPct}%`, raise: "" };
  return {
    oopRange: "AA,66,T9o", // 坚果 12 组 + 空气 12 组
    ipRange: "QQ", // 抓诈唬 6 组
    board: TOY_BOARD,
    pot: 100,
    effectiveStack: 400,
    betTree: {
      flop: street,
      turn: street,
      river: street,
      addAllinThreshold: 0,
      forceAllinThreshold: 0,
      mergingThreshold: 0,
    },
    targetExploitabilityPct: 0.05,
    maxIterations: 4000,
  };
}

/** 从结果里取两个观测量：下注范围中诈唬占比、防守方跟注频率。 */
function toyMetrics(res: SolveResult) {
  const root = res.root;
  const betIdx = root.actions!.findIndex((a) => a.kind === "bet");
  expect(betIdx).toBeGreaterThanOrEqual(0);
  let airBet = 0;
  let totBet = 0;
  for (const h of root.hands!) {
    if (h.hand[0] === "T") airBet += h.freqs[betIdx]!;
    totBet += h.freqs[betIdx]!;
  }
  const bluffShare = airBet / totBet;

  const child: NodeStrategy = root.children![betIdx]!;
  expect(child.player).toBe("ip");
  const callIdx = child.actions!.findIndex((a) => a.kind === "call");
  expect(callIdx).toBeGreaterThanOrEqual(0);
  const callFreq =
    child.hands!.reduce((s, h) => s + h.freqs[callIdx]!, 0) / child.hands!.length;
  return { bluffShare, callFreq };
}

describe("下注树 YAML", () => {
  it("default/lite 内容与 PLAN 7.2 一致", async () => {
    const d = await loadBetTree("default");
    expect(d.flop.bet).toBe("33%, 75%");
    expect(d.flop.raise).toBe("3x");
    expect(d.turn.bet).toBe("50%, 100%");
    expect(d.turn.raise).toBe("3x");
    expect(d.river.bet).toBe("50%, 100%, 150%, a");
    expect(d.river.raise).toBe("3x");
    expect(d.addAllinThreshold).toBe(1.5);
    expect(d.forceAllinThreshold).toBe(0.15);
    expect(d.mergingThreshold).toBe(0.1);

    const l = await loadBetTree("lite");
    // 每街恰好一个尺度（河牌保留全下）。
    expect(l.flop.bet.split(",")).toHaveLength(1);
    expect(l.turn.bet.split(",")).toHaveLength(1);
    expect(l.river.bet.split(",").filter((s) => s.trim() !== "a")).toHaveLength(1);
  });

  it("solve() 入口端到端：河牌局面的根节点动作尺度来自 YAML", async () => {
    const res = await solve({
      oopRange: "66+,A8s+,A5s-A4s,AJo+,K9s+,KQo,QTs+,JTs,96s+,85s+,75s+,65s,54s",
      ipRange: "QQ-22,AQs-A2s,ATo+,K5s+,KJo+,Q8s+,J8s+,T7s+,96s+,86s+,75s+,64s+,53s+",
      board: ["Td", "9d", "6h", "Qc", "2s"],
      pot: 200,
      effectiveStack: 900,
      betTree: "default",
      targetExploitabilityPct: 0.5,
      maxIterations: 200,
    });
    expect(res.exploitabilityPct).toBeLessThanOrEqual(0.5);
    const amounts = res.root.actions!.map((a) => a.amount);
    // 河牌尺度 50%/100%/150%/全下 → pot 200: 100/200/300/900
    expect(amounts).toContain(100);
    expect(amounts).toContain(200);
    expect(amounts).toContain(300);
    expect(amounts).toContain(900);
    for (const h of res.root.hands!) {
      expect(h.freqs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 4);
    }
  });
});

describe("河牌极化玩具博弈（理论值对照）", () => {
  // b=50% pot：诈唬占比 50/(100+100)=0.25，跟注 100/150≈0.667
  // b=100% pot：诈唬占比 100/300≈0.333，跟注 0.5
  for (const [b, share, call] of [
    [50, 0.25, 2 / 3],
    [100, 1 / 3, 0.5],
  ] as const) {
    it(`b=${b}% pot：诈唬占比≈b/(p+2b)、跟注≈p/(p+b)（误差≤2pp）`, async () => {
      const res = await solveSpec(toySpec(b));
      expect(res.exploitabilityPct).toBeLessThanOrEqual(0.2);
      const m = toyMetrics(res);
      expect(Math.abs(m.bluffShare - share)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(m.callFreq - call)).toBeLessThanOrEqual(0.02);
    });
  }

  it("坚果全注、同构组合频率一致、组合顺序无错位", async () => {
    const res = await solveSpec(toySpec(50));
    const betIdx = res.root.actions!.findIndex((a) => a.kind === "bet");
    expect(res.oopHands).toHaveLength(24);
    expect(res.ipHands).toHaveLength(6);
    // 范围解析正确：OOP 只有 AA/66/T9o，且没有撞上公共牌的组合。
    const board = new Set(TOY_BOARD);
    for (const h of res.oopHands) {
      const pair = h[0] === h[2];
      expect(pair || h[0] === "T").toBeTruthy();
      expect(board.has(h.slice(0, 2) as Card)).toBeFalsy();
      expect(board.has(h.slice(2, 4) as Card)).toBeFalsy();
      if (h[0] === "T") expect(h[1]).not.toBe(h[3]); // T9o 必为杂色
    }
    for (const h of res.ipHands) expect(h.startsWith("Q") && h[2] === "Q").toBeTruthy();
    // 坚果（AA/66）下注频率≈1：若组合顺序错位这里必然炸出来。
    const nutFreqs = res.root
      .hands!.filter((h) => h.hand[0] !== "T")
      .map((h) => h.freqs[betIdx]!);
    expect(Math.min(...nutFreqs)).toBeGreaterThan(0.95);
    // 空气同构：12 组 T9o 的下注频率几乎一致。
    const airFreqs = res.root
      .hands!.filter((h) => h.hand[0] === "T")
      .map((h) => h.freqs[betIdx]!);
    const mean = airFreqs.reduce((a, x) => a + x, 0) / airFreqs.length;
    for (const f of airFreqs) expect(Math.abs(f - mean)).toBeLessThan(0.02);
    // 抓诈唬方 6 组 QQ 跟注频率一致。
    const child = res.root.children![betIdx]!;
    const callIdx = child.actions!.findIndex((a) => a.kind === "call");
    const calls = child.hands!.map((h) => h.freqs[callIdx]!);
    const cMean = calls.reduce((a, x) => a + x, 0) / calls.length;
    for (const f of calls) expect(Math.abs(f - cMean)).toBeLessThan(0.02);
  });

  it("原生 CLI 与 WASM 结果一致", async () => {
    const wasm = await solveSpec(toySpec(50));
    const native = solveNative(toySpec(50));
    expect(native.oopHands).toEqual(wasm.oopHands);
    const mW = toyMetrics(wasm);
    const mN = toyMetrics(native);
    expect(Math.abs(mW.bluffShare - mN.bluffShare)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(mW.callFreq - mN.callFreq)).toBeLessThanOrEqual(0.001);
  });
});

describe("原生 vs WASM 转牌一致性", () => {
  it("同一转牌局面根节点策略差异 ≤ 1pp", async () => {
    // 中等范围 BTN vs BB SRP，default 树；固定迭代数让两端走同一步数。
    const spec: SolveSpec = {
      oopRange: "66+,A8s+,A5s-A4s,AJo+,K9s+,KQo,QTs+,JTs,96s+,85s+,75s+,65s,54s",
      ipRange: "QQ-22,AQs-A2s,ATo+,K5s+,KJo+,Q8s+,J8s+,T7s+,96s+,86s+,75s+,64s+,53s+",
      board: ["Td", "9d", "6h", "Qc"],
      pot: 200,
      effectiveStack: 900,
      betTree: await loadBetTree("default"),
      maxIterations: 200,
      expandDepth: 1,
    };
    const wasm = await solveSpec(spec);
    const native = solveNative(spec);
    expect(native.oopHands).toEqual(wasm.oopHands);
    expect(native.root.actions).toEqual(wasm.root.actions);
    let maxDiff = 0;
    for (let h = 0; h < wasm.root.hands!.length; h++) {
      const w = wasm.root.hands![h]!;
      const n = native.root.hands![h]!;
      expect(n.hand).toBe(w.hand);
      for (let a = 0; a < w.freqs.length; a++) {
        maxDiff = Math.max(maxDiff, Math.abs(w.freqs[a]! - n.freqs[a]!));
      }
    }
    expect(maxDiff).toBeLessThanOrEqual(0.01);
  }, 60_000);
});
