// @pp/solver：postflop-solver WASM 版的薄封装。
// 职责：读 data/bet-trees/*.yaml → 组装 SolveSpec JSON → 调 wasm → 返回结构化结果。
// 求解本体在 solver/core（Rust），原生 CLI 与 WASM 共用同一份实现。

import { parse as parseYaml } from "yaml";
import type { Card } from "@pp/evaluator";

export type BetTreeName = "default" | "lite";

/** 一条街的下注/加注尺度，语法同 postflop-solver BetSizeOptions（"33%", "3x", "a"）。 */
export interface StreetSizes {
  bet: string;
  raise?: string;
}

/** data/bet-trees/*.yaml 的结构。 */
export interface BetTreeConfig {
  flop: StreetSizes;
  turn: StreetSizes;
  river: StreetSizes;
  turnDonk?: string;
  riverDonk?: string;
  addAllinThreshold?: number;
  forceAllinThreshold?: number;
  mergingThreshold?: number;
}

/** solve() 的输入：按下注树名字引用 data/bet-trees/*.yaml。 */
export interface SolveInput {
  oopRange: string;
  ipRange: string;
  /** 公共牌 3/4/5 张：翻牌 / 转牌 / 河牌局面。 */
  board: Card[];
  /** 底池与有效筹码（整数）。 */
  pot: number;
  effectiveStack: number;
  betTree: BetTreeName;
  /** 目标可剥削度（底池 %），达到即停；缺省跑满 maxIterations。 */
  targetExploitabilityPct?: number;
  maxIterations?: number;
}

/** 直接展开过的求解规格（solve() 内部 / 测试 / 与原生 CLI 对拍用）。 */
export interface SolveSpec {
  oopRange: string;
  ipRange: string;
  board: Card[];
  pot: number;
  effectiveStack: number;
  betTree: BetTreeConfig;
  targetExploitabilityPct?: number;
  maxIterations?: number;
  /** 子节点展开层数，默认 1（根节点 + 第一层回应）。 */
  expandDepth?: number;
  /** 用 16-bit 整数压缩节点内存。 */
  compression?: boolean;
}

export interface StrategyAction {
  kind: "fold" | "check" | "call" | "bet" | "raise" | "allin" | "chance" | "none";
  amount?: number;
  card?: string;
}

/** 某手牌在决策节点上每个动作的频率与 EV。 */
export interface HandStrategy {
  hand: string;
  freqs: number[];
  evs: number[];
  ev: number;
}

/** 博弈树节点：玩家、动作列表（含尺度）、每个组合的频率与 EV、子节点。 */
export interface NodeStrategy {
  kind: "decision" | "chance" | "terminal";
  player?: "oop" | "ip";
  actions?: StrategyAction[];
  hands?: HandStrategy[];
  possibleCards?: number;
  children?: NodeStrategy[];
}

export interface SolveResult {
  /** 最终可剥削度（筹码）。 */
  exploitability: number;
  /** 最终可剥削度（底池百分比）。 */
  exploitabilityPct: number;
  iterations: number;
  memoryBytes: number;
  ms: number;
  /** solver 内部的组合顺序（hands 的枚举顺序）。 */
  oopHands: string[];
  ipHands: string[];
  root: NodeStrategy;
}

/** wasm-bindgen 生成代码的接口形状（产物不进仓库，运行时动态加载）。 */
interface WasmApi {
  default: (input?: unknown) => Promise<unknown>;
  solve(inputJson: string): string;
}

const isNode = typeof process !== "undefined" && !!process.versions?.node;

function wasmJsUrl(): URL {
  return new URL("../wasm/pp_solver_wasm.js", import.meta.url);
}
function wasmBinUrl(): URL {
  return new URL("../wasm/pp_solver_wasm_bg.wasm", import.meta.url);
}

let wasmReady: Promise<WasmApi> | null = null;

async function ensureWasm(): Promise<WasmApi> {
  wasmReady ??= (async () => {
    let mod: WasmApi;
    try {
      mod = (await import(/* @vite-ignore */ wasmJsUrl().href)) as WasmApi;
    } catch (e) {
      throw new Error(
        `solver wasm 产物缺失，先跑 solver/build.sh 生成 packages/solver/wasm/（${String(e)}）`,
      );
    }
    if (isNode) {
      const [{ readFile }, { fileURLToPath }] = await Promise.all([
        import("node:fs/promises"),
        import("node:url"),
      ]);
      const bytes = await readFile(fileURLToPath(wasmBinUrl()));
      await mod.default({ module_or_path: bytes });
    } else {
      await mod.default({ module_or_path: wasmBinUrl() });
    }
    return mod;
  })();
  return wasmReady;
}

/** 预初始化 WASM（提前加载，避免首次 solve 卡顿）。 */
export async function initSolver(): Promise<void> {
  await ensureWasm();
}

// ---------- 下注树 YAML ----------

const betTreeCache = new Map<string, BetTreeConfig>();

/** 解析下注树 YAML 文本（浏览器里由调用方/Worker 提供文件内容）。 */
export function parseBetTreeYaml(yamlText: string): BetTreeConfig {
  const cfg = parseYaml(yamlText) as BetTreeConfig;
  for (const street of ["flop", "turn", "river"] as const) {
    if (!cfg[street] || typeof cfg[street].bet !== "string") {
      throw new Error(`bet tree 缺少 ${street}.bet`);
    }
  }
  return cfg;
}

/** 预注册一份下注树（浏览器 Web Worker 里没法读仓库文件时用）。 */
export function registerBetTree(name: string, yamlText: string): void {
  betTreeCache.set(name, parseBetTreeYaml(yamlText));
}

/** 读 data/bet-trees/<name>.yaml：Node 走文件系统，浏览器走 fetch（需应用自行托管该目录）。 */
export async function loadBetTree(name: BetTreeName): Promise<BetTreeConfig> {
  const hit = betTreeCache.get(name);
  if (hit) return hit;
  const url = new URL(`../../../data/bet-trees/${name}.yaml`, import.meta.url);
  let cfg: BetTreeConfig;
  if (isNode) {
    const [{ readFile }, { fileURLToPath }] = await Promise.all([
      import("node:fs/promises"),
      import("node:url"),
    ]);
    cfg = parseBetTreeYaml(await readFile(fileURLToPath(url), "utf8"));
  } else {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetch bet tree ${name} 失败: HTTP ${res.status}`);
    cfg = parseBetTreeYaml(await res.text());
  }
  betTreeCache.set(name, cfg);
  return cfg;
}

// ---------- 求解 ----------

/** 按下注树名字求解（PLAN 7.2：default / lite 是仅有的对外入口）。 */
export async function solve(input: SolveInput): Promise<SolveResult> {
  const { betTree: name, ...rest } = input;
  return solveSpec({ ...rest, betTree: await loadBetTree(name) });
}

/** 按显式规格求解：YAML 已在 TS 侧转成参数传进 WASM。 */
export async function solveSpec(spec: SolveSpec): Promise<SolveResult> {
  const wasm = await ensureWasm();
  const t0 = performance.now();
  const out = JSON.parse(wasm.solve(JSON.stringify(spec))) as SolveResult;
  out.ms = performance.now() - t0;
  return out;
}

export * from "./flops";
export * from "./solvelib";
export { weightedClassesOfTable, rangeToSolverString, weightedComboCount } from "./preflopRanges";
export type { WeightedClass } from "./preflopRanges";
