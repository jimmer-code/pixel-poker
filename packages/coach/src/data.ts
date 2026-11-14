// data/coach/*.yaml 的加载：Node 走文件系统（仓库相对路径），浏览器走 fetch
// （应用自行托管 data/coach/ 目录）；也可以用 registerCoachData 预注册文本
// （Web Worker / 打包进 bundle 时用）。与 @pp/solver 的 bet-tree 加载同款模式。
import { parse as parseYaml } from "yaml";
import type { ConceptNode } from "./concepts";
import type { GradingConfig } from "./grade";
import type { HeuristicsConfig } from "./heuristics";
import type { ReasonTable } from "./reasons";

/** data/coach/ 里的四个数据文件。 */
export type CoachDataKind = "grading" | "concepts" | "reasons" | "heuristics";

/** 四个数据文件的解析结果。 */
export interface CoachData {
  grading: GradingConfig;
  concepts: ConceptNode[];
  reasons: ReasonTable;
  heuristics: HeuristicsConfig;
}

const FILE_OF: Record<CoachDataKind, string> = {
  grading: "grading.yaml",
  concepts: "concepts.yaml",
  reasons: "reasons.zh.yaml",
  heuristics: "heuristics.yaml",
};

const isNode = typeof process !== "undefined" && !!process.versions?.node;

// ── 各文件的解析与校验（纯函数，YAML 文本 → 结构）──────────────

/** grading.yaml → GradingConfig。 */
export function parseGradingYaml(text: string): GradingConfig {
  const cfg = parseYaml(text) as GradingConfig;
  for (const k of ["bestEpsPotPct", "okMaxPotPct", "mistakeMaxPotPct", "mixedMinFreq"] as const) {
    if (typeof cfg[k] !== "number" || !Number.isFinite(cfg[k])) {
      throw new Error(`grading.yaml: missing numeric field ${k}`);
    }
  }
  if (!cfg.l1 || typeof cfg.l1 !== "object") throw new Error("grading.yaml: missing l1 section");
  return cfg;
}

/** concepts.yaml → ConceptNode[]；校验 id 唯一、chapter 0–10、parent 引用存在。 */
export function parseConceptsYaml(text: string): ConceptNode[] {
  const doc = parseYaml(text) as { concepts?: ConceptNode[] };
  const nodes = doc.concepts;
  if (!Array.isArray(nodes)) throw new Error("concepts.yaml: missing concepts list");
  const seen = new Set<string>();
  for (const n of nodes) {
    if (typeof n.id !== "string" || typeof n.name !== "string") {
      throw new Error("concepts.yaml: each node needs id and name");
    }
    if (seen.has(n.id)) throw new Error(`concepts.yaml: duplicate id ${n.id}`);
    seen.add(n.id);
    if (!Number.isInteger(n.chapter) || n.chapter < 0 || n.chapter > 10) {
      throw new Error(`concepts.yaml: ${n.id} chapter must be 0-10`);
    }
  }
  for (const n of nodes) {
    if (n.parent !== null && n.parent !== undefined && !seen.has(n.parent)) {
      throw new Error(`concepts.yaml: ${n.id} parent ${n.parent} not found`);
    }
    n.parent = n.parent ?? null;
  }
  return nodes;
}

/** reasons.zh.yaml → ReasonTable（key → 模板）。 */
export function parseReasonsYaml(text: string): ReasonTable {
  const doc = parseYaml(text) as { templates?: ReasonTable };
  if (!doc.templates || typeof doc.templates !== "object") {
    throw new Error("reasons.zh.yaml: missing templates map");
  }
  return doc.templates;
}

/** heuristics.yaml → HeuristicsConfig；校验 defaults 字段与规则结构。 */
export function parseHeuristicsYaml(text: string): HeuristicsConfig {
  const cfg = parseYaml(text) as HeuristicsConfig;
  if (!cfg.defaults || typeof cfg.defaults !== "object") {
    throw new Error("heuristics.yaml: missing defaults");
  }
  for (const k of ["valueEquity", "raiseEquity", "bluffEquityBelow", "callMargin", "lowSpr", "betSizeDry", "betSizeWet"] as const) {
    if (typeof cfg.defaults[k] !== "number") throw new Error(`heuristics.yaml: defaults.${k} missing`);
  }
  if (!Array.isArray(cfg.rules) || cfg.rules.length === 0) {
    throw new Error("heuristics.yaml: missing rules list");
  }
  const seen = new Set<string>();
  for (const r of cfg.rules) {
    if (typeof r.id !== "string" || !r.when || !r.effect) {
      throw new Error("heuristics.yaml: each rule needs id/when/effect");
    }
    if (seen.has(r.id)) throw new Error(`heuristics.yaml: duplicate rule id ${r.id}`);
    seen.add(r.id);
  }
  return cfg;
}

const PARSERS = {
  grading: parseGradingYaml,
  concepts: parseConceptsYaml,
  reasons: parseReasonsYaml,
  heuristics: parseHeuristicsYaml,
} as const;

// ── 加载（缓存 + 预注册）────────────────────────────────────

const cache = new Map<CoachDataKind, string>();
let loaded: Promise<CoachData> | null = null;

/** 预注册一份数据文件内容（浏览器 Worker / 测试 / 打包时用）。 */
export function registerCoachData(kind: CoachDataKind, yamlText: string): void {
  cache.set(kind, yamlText);
  loaded = null;
}

async function readKind(kind: CoachDataKind): Promise<string> {
  const hit = cache.get(kind);
  if (hit !== undefined) return hit;
  const url = new URL(`../../../data/coach/${FILE_OF[kind]}`, import.meta.url);
  let text: string;
  if (isNode) {
    const [{ readFile }, { fileURLToPath }] = await Promise.all([
      import("node:fs/promises"),
      import("node:url"),
    ]);
    text = await readFile(fileURLToPath(url), "utf8");
  } else {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetch coach data ${kind} 失败: HTTP ${res.status}`);
    text = await res.text();
  }
  cache.set(kind, text);
  return text;
}

/** 加载全部点评数据（异步；Node 走 fs，浏览器走 fetch）。 */
export async function loadCoachData(): Promise<CoachData> {
  loaded ??= (async () => {
    const [grading, concepts, reasons, heuristics] = await Promise.all([
      readKind("grading"),
      readKind("concepts"),
      readKind("reasons"),
      readKind("heuristics"),
    ]);
    return {
      grading: parseGradingYaml(grading),
      concepts: parseConceptsYaml(concepts),
      reasons: parseReasonsYaml(reasons),
      heuristics: parseHeuristicsYaml(heuristics),
    };
  })();
  return loaded;
}

/** 解析已注册的或传入的 YAML 文本（测试里直接喂字符串时用）。 */
export const coachParsers = PARSERS;
