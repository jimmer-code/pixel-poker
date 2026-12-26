// 翻牌解库的读取端（格式见 data/solves/FORMAT.md v1）：
// gzip("PPFL" + u16 version + u32 headerLen + headerJson + f16 blob)。
// headerJson 是元信息 + 决策节点元数据树；blob 按文档序为每个 decision 节点存
// freqs/evs(H×A)+ev(H) 的 f16，EV 以「占有效筹码比例」量化，读回时乘回去。
import { tr } from "@pp/i18n";
import type { Card } from "@pp/evaluator";
import { loadFlopIndex, representativeOf } from "./flops.ts";
import type { HandStrategy, NodeStrategy, StrategyAction } from "./index";

export const LIB_FORMAT_VERSION = 1;
const MAGIC = [0x50, 0x50, 0x46, 0x4c]; // "PPFL"

// ── f16 编解码（IEEE 754 half，little-endian） ──────────────────

export function float16ToFloat32(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24; // 次正规
  if (e === 31) return m === 0 ? s * Infinity : NaN;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

/** f32 → f16 bits（round-to-nearest-even），测试与对拍用。 */
export function float32ToFloat16(v: number): number {
  const buf = new ArrayBuffer(4);
  const f = new Float32Array(buf);
  const u = new Uint32Array(buf);
  f[0] = v;
  const x = u[0]!;
  const sign = (x >> 16) & 0x8000;
  const exp = ((x >> 23) & 0xff) - 112; // 127 → 15 rebias
  let man = x & 0x7fffff;
  if (exp <= 0) {
    // 次正规 / 下溢
    if (exp < -10) return sign;
    man |= 0x800000;
    const shift = 14 - exp;
    const half = man >>> shift;
    const rem = man & ((1 << shift) - 1);
    const up = rem > 1 << (shift - 1) || (rem === 1 << (shift - 1) && (half & 1) === 1);
    return sign + half + (up ? 1 : 0);
  }
  if (exp >= 31) return sign | 0x7c00 | (man !== 0 ? 1 : 0); // Inf / NaN
  const half = (exp << 10) | (man >>> 13);
  const rem = man & 0x1fff;
  const up = rem > 0x1000 || (rem === 0x1000 && (half & 1) === 1);
  return sign + half + (up ? 1 : 0);
}

// ── 容器解码 ──────────────────────────────────────────────────

/** header 里的节点元数据（无逐手牌数组）。 */
interface NodeMeta {
  kind: "decision" | "chance" | "terminal";
  player?: "oop" | "ip";
  actions?: StrategyAction[];
  possibleCards?: number;
  children?: NodeMeta[];
}

interface LibHeader {
  format: string;
  version: number;
  solver: string;
  scenario: string;
  flop: string;
  canonicalFlop: string;
  pot: number;
  effectiveStack: number;
  betTree: string;
  exploitabilityPct: number;
  exploitability: number;
  iterations: number;
  ms: number;
  memoryBytes: number;
  oopHands: string[];
  ipHands: string[];
  root: NodeMeta;
}

/** 一个解库文件解码后的完整内容。 */
export interface FlopSolution {
  formatVersion: number;
  solver: string;
  scenario: string;
  /** 代表翻牌的具体花色（库文件名） */
  flop: Card[];
  canonicalFlop: string;
  pot: number;
  effectiveStack: number;
  betTree: string;
  exploitabilityPct: number;
  exploitability: number;
  iterations: number;
  ms: number;
  memoryBytes: number;
  oopHands: string[];
  ipHands: string[];
  root: NodeStrategy;
}

const isNode = typeof process !== "undefined" && !!process.versions?.node;

interface WebCompressionStream {
  readable: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }> } };
  writable: {
    getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> };
  };
}

async function gunzip(buf: Uint8Array): Promise<Uint8Array> {
  if (isNode) {
    const { gunzipSync } = await import("node:zlib");
    return new Uint8Array(gunzipSync(buf));
  }
  // 浏览器：DecompressionStream("gzip")；tsconfig 无 DOM lib，按结构化类型声明。
  const DS = (globalThis as Record<string, unknown>).DecompressionStream as
    | (new (format: string) => WebCompressionStream)
    | undefined;
  if (!DS) {
    throw new Error(
      tr(
        "This environment does not support gzip decompression (missing DecompressionStream)",
        "当前环境不支持 gzip 解压（无 DecompressionStream）",
      ),
    );
  }
  const ds = new DS("gzip");
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  void writer.write(buf).then(() => writer.close());
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const ch of chunks) {
    out.set(ch, off);
    off += ch.length;
  }
  return out;
}

/** 已解压的容器字节 → FlopSolution。 */
export function decodeFlopContainer(raw: Uint8Array): FlopSolution {
  if (raw.length < 10 || MAGIC.some((b, i) => raw[i] !== b)) {
    throw new Error("bad ppflop magic");
  }
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const version = dv.getUint16(4, true);
  if (version !== LIB_FORMAT_VERSION) {
    throw new Error(`unsupported ppflop version ${version}`);
  }
  const hlen = dv.getUint32(6, true);
  if (raw.length < 10 + hlen) throw new Error("truncated ppflop header");
  const header = JSON.parse(new TextDecoder().decode(raw.subarray(10, 10 + hlen))) as LibHeader;
  if (header.format !== "ppflop") throw new Error(`bad format ${header.format}`);

  const stack = header.effectiveStack;
  let off = 10 + hlen;
  const readF16 = () => {
    const v = float16ToFloat32(dv.getUint16(off, true));
    off += 2;
    return v;
  };
  const handsOf = (n: NodeMeta): number =>
    n.player === "oop" ? header.oopHands.length : n.player === "ip" ? header.ipHands.length : 0;

  const decodeNode = (meta: NodeMeta): NodeStrategy => {
    const node: NodeStrategy = {
      kind: meta.kind,
      player: meta.player,
      actions: meta.actions,
      possibleCards: meta.possibleCards,
    };
    // blob 是先序：先读本节点数据，再解子树。
    if (meta.kind === "decision") {
      const h = handsOf(meta);
      const a = meta.actions?.length ?? 0;
      const handNames = meta.player === "oop" ? header.oopHands : header.ipHands;
      const freqs: number[][] = [];
      const evs: number[][] = [];
      const ev: number[] = [];
      for (let i = 0; i < h; i++) {
        const row: number[] = [];
        for (let j = 0; j < a; j++) row.push(readF16());
        freqs.push(row);
      }
      for (let i = 0; i < h; i++) {
        const row: number[] = [];
        for (let j = 0; j < a; j++) row.push(readF16() * stack);
        evs.push(row);
      }
      for (let i = 0; i < h; i++) ev.push(readF16() * stack);
      node.hands = freqs.map(
        (f, i): HandStrategy => ({ hand: handNames[i]!, freqs: f, evs: evs[i]!, ev: ev[i]! }),
      );
    }
    node.children = meta.children?.map(decodeNode);
    return node;
  };

  return {
    formatVersion: version,
    solver: header.solver,
    scenario: header.scenario,
    flop: [header.flop.slice(0, 2), header.flop.slice(2, 4), header.flop.slice(4, 6)] as Card[],
    canonicalFlop: header.canonicalFlop,
    pot: header.pot,
    effectiveStack: stack,
    betTree: header.betTree,
    exploitabilityPct: header.exploitabilityPct,
    exploitability: header.exploitability,
    iterations: header.iterations,
    ms: header.ms,
    memoryBytes: header.memoryBytes,
    oopHands: header.oopHands,
    ipHands: header.ipHands,
    root: decodeNode(header.root),
  };
}

/** gzip 容器字节 → FlopSolution。 */
export async function decodeFlopFile(gzipped: Uint8Array): Promise<FlopSolution> {
  return decodeFlopContainer(await gunzip(gzipped));
}

// ── 加载 ──────────────────────────────────────────────────────

export interface LoadSolutionOptions {
  /** 库名（data/solves/<lib>/）；默认 "main"。 */
  lib?: string;
  /** Node 下覆盖根目录（默认 <repo>/data/solves）；浏览器下覆盖 URL 前缀。 */
  baseDir?: string;
}

/**
 * 按场景 + 实际翻牌读解库：先映射到代表翻牌，再读 `<lib>/<scenario>/<rep>.ppflop`。
 * exact=true 表示翻牌与代表同构（精确解，花色置换即可）；false 是近似翻牌的解。
 * 组合是代表翻牌的花色，需要回真实组合时用 remapHands / suitPermutation（flops.ts）。
 */
export async function loadFlopSolution(
  scenarioId: string,
  flop: readonly Card[],
  opts: LoadSolutionOptions = {},
): Promise<{ exact: boolean; flop: Card[]; solution: FlopSolution }> {
  await loadFlopIndex();
  const rep = representativeOf(flop);
  const lib = opts.lib ?? "main";
  const rel = `${lib}/${scenarioId}/${rep.flop.join("")}.ppflop`;
  let bytes: Uint8Array;
  if (opts.baseDir) {
    if (!isNode) {
      const res = await fetch(`${opts.baseDir.replace(/\/$/, "")}/${rel}`);
      if (!res.ok) throw new Error(tr(`fetch ${rel} failed: HTTP ${res.status}`, `fetch ${rel} 失败: HTTP ${res.status}`));
      bytes = new Uint8Array(await res.arrayBuffer());
    } else {
      const { readFile } = await import("node:fs/promises");
      bytes = new Uint8Array(await readFile(`${opts.baseDir.replace(/\/$/, "")}/${rel}`));
    }
  } else {
    const url = new URL(`../../../data/solves/${rel}`, import.meta.url);
    if (isNode) {
      const [{ readFile }, { fileURLToPath }] = await Promise.all([
        import("node:fs/promises"),
        import("node:url"),
      ]);
      bytes = new Uint8Array(await readFile(fileURLToPath(url)));
    } else {
      const res = await fetch(url);
      if (!res.ok) throw new Error(tr(`fetch ${rel} failed: HTTP ${res.status}`, `fetch ${rel} 失败: HTTP ${res.status}`));
      bytes = new Uint8Array(await res.arrayBuffer());
    }
  }
  return { exact: rep.exact, flop: rep.flop, solution: await decodeFlopFile(bytes) };
}
