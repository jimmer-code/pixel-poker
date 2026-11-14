// 讲解层数据加载：模板 / 口诀 + 复用 coach 的 grading、reasons、concepts。
// explain()/explainDecision() 是同步函数，数据必须能同步拿到：
//   - 优先用 registerExplainData() 预注册的文本；
//   - Node 环境兜底同步读 data/coach/*.yaml；
//   - 浏览器请先 `await loadExplainData()`（或 registerExplainData）再调 explain()。
import { parse as parseYaml } from "yaml";
import {
  coachParsers,
  type ConceptNode,
  type GradingConfig,
  type ReasonTable,
} from "@pp/coach";

export type ExplainDataKind = "grading" | "reasons" | "concepts" | "mantras" | "templates";

/** 口诀条件：全部给定字段满足才命中（字段含义见 data/coach/mantras.yaml 头注释）。 */
export interface MantraWhen {
  facing?: "bet" | "none";
  street?: string;
  layer?: string;
  minOuts?: number;
  equityBeatsOdds?: boolean;
  raisePresent?: boolean;
  betPresent?: boolean;
  rangeAdvantage?: boolean;
  nutAdvantage?: boolean;
  heroEquityBelow?: number;
  multiway?: boolean;
  sprBelow?: number;
  topAction?: string;
  topActionNot?: string;
  mixed?: boolean;
}

export interface Mantra {
  id: string;
  text: string;
  when: MantraWhen;
}

export interface ExplainTemplates {
  /** key → 模板串，占位符 {n:id}/{s:name}/{t:概念id|显示名}。 */
  templates: Record<string, string>;
  /** 各类短语的固定中文（street/situation/suit/category/tier/drawGroup）。 */
  phrases: Record<string, Record<string, string>>;
}

export interface ExplainData {
  grading: GradingConfig;
  reasons: ReasonTable;
  concepts: ConceptNode[];
  conceptIds: Set<string>;
  mantras: Mantra[];
  templates: ExplainTemplates;
}

const DEFAULT_FILES: Record<ExplainDataKind, string> = {
  grading: "../../../data/coach/grading.yaml",
  reasons: "../../../data/coach/reasons.zh.yaml",
  concepts: "../../../data/coach/concepts.yaml",
  mantras: "../../../data/coach/mantras.yaml",
  templates: "../../../data/coach/explain.zh.yaml",
};

// ---------- 解析 ----------

function asObj(x: unknown, what: string): Record<string, unknown> {
  if (typeof x !== "object" || x === null || Array.isArray(x)) {
    throw new Error(`explain: ${what} 应为映射`);
  }
  return x as Record<string, unknown>;
}

/** 解析 mantras.yaml。 */
export function parseMantrasYaml(text: string): Mantra[] {
  const root = asObj(parseYaml(text), "mantras.yaml");
  const list = root["mantras"];
  if (!Array.isArray(list)) throw new Error("mantras.yaml: 缺 mantras 列表");
  const out: Mantra[] = [];
  for (const raw of list) {
    const m = asObj(raw, "mantras 条目");
    if (typeof m["id"] !== "string" || typeof m["text"] !== "string") {
      throw new Error("mantras.yaml: 每条需 id+text");
    }
    const when = m["when"] === undefined ? {} : (asObj(m["when"], "mantra.when") as MantraWhen);
    out.push({ id: m["id"], text: m["text"], when });
  }
  return out;
}

/** 解析 explain.zh.yaml。 */
export function parseExplainYaml(text: string): ExplainTemplates {
  const root = asObj(parseYaml(text), "explain.zh.yaml");
  const templates: Record<string, string> = {};
  for (const [k, v] of Object.entries(asObj(root["templates"], "templates"))) {
    if (typeof v !== "string") throw new Error(`explain.zh.yaml: templates.${k} 应为字符串`);
    templates[k] = v;
  }
  const phrases: Record<string, Record<string, string>> = {};
  for (const [k, v] of Object.entries(asObj(root["phrases"] ?? {}, "phrases"))) {
    const inner: Record<string, string> = {};
    for (const [kk, vv] of Object.entries(asObj(v, `phrases.${k}`))) {
      inner[kk] = String(vv);
    }
    phrases[k] = inner;
  }
  return { templates, phrases };
}

// ---------- 缓存 / 注册 / 加载 ----------

const registered = new Map<ExplainDataKind, string>();
let cache: ExplainData | null = null;

/** 预注册一段 YAML 文本（浏览器里 Worker/应用先注册，再同步调用 explain()）。 */
export function registerExplainData(kind: ExplainDataKind, yamlText: string): void {
  registered.set(kind, yamlText);
  cache = null;
}

function isNode(): boolean {
  return (
    typeof process !== "undefined" &&
    !!process.versions &&
    typeof process.versions.node === "string"
  );
}

function buildData(texts: Record<ExplainDataKind, string>): ExplainData {
  const concepts = coachParsers.concepts(texts.concepts);
  return {
    grading: coachParsers.grading(texts.grading),
    reasons: coachParsers.reasons(texts.reasons),
    concepts,
    conceptIds: new Set(concepts.map((c) => c.id)),
    mantras: parseMantrasYaml(texts.mantras),
    templates: parseExplainYaml(texts.templates),
  };
}

/**
 * 异步预载全部讲解数据（浏览器端用 fetch；Node 端读文件）。
 * 浏览器里必须先 await 本函数（或 registerExplainData 全部 kind），再调 explain()。
 */
export async function loadExplainData(): Promise<ExplainData> {
  if (cache) return cache;
  const kinds = Object.keys(DEFAULT_FILES) as ExplainDataKind[];
  const texts = {} as Record<ExplainDataKind, string>;
  await Promise.all(
    kinds.map(async (kind) => {
      const hit = registered.get(kind);
      if (hit !== undefined) {
        texts[kind] = hit;
        return;
      }
      const url = new URL(DEFAULT_FILES[kind], import.meta.url);
      if (isNode()) {
        const { readFile } = await import("node:fs/promises");
        const { fileURLToPath } = await import("node:url");
        texts[kind] = await readFile(fileURLToPath(url), "utf8");
      } else {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`fetch explain data ${kind} 失败: HTTP ${res.status}`);
        texts[kind] = await res.text();
      }
    }),
  );
  cache = buildData(texts);
  return cache;
}

// 同步读文件：用 process.getBuiltinModule（Node ≥22.3），不静态 import node:*，浏览器打包不炸。
function readFileSync(url: URL): string {
  const proc = globalThis.process as
    | { getBuiltinModule?: (m: string) => unknown }
    | undefined;
  const fs = proc?.getBuiltinModule?.("node:fs") as typeof import("node:fs") | undefined;
  const u = proc?.getBuiltinModule?.("node:url") as typeof import("node:url") | undefined;
  if (!fs || !u) throw new Error("explain: 非 Node 环境请先 await loadExplainData()");
  return fs.readFileSync(u.fileURLToPath(url), "utf8");
}

/** 同步取数据：缓存/已注册 → Node 同步读文件兜底；浏览器未预载会抛错提示先 loadExplainData()。 */
export function getExplainData(): ExplainData {
  if (cache) return cache;
  const kinds = Object.keys(DEFAULT_FILES) as ExplainDataKind[];
  const texts = {} as Record<ExplainDataKind, string>;
  const missing: ExplainDataKind[] = [];
  for (const kind of kinds) {
    const hit = registered.get(kind);
    if (hit !== undefined) texts[kind] = hit;
    else missing.push(kind);
  }
  if (missing.length > 0) {
    if (!isNode()) {
      throw new Error(`explain: 请先 await loadExplainData()（缺 ${missing.join(",")}）`);
    }
    for (const kind of missing) {
      texts[kind] = readFileSync(new URL(DEFAULT_FILES[kind], import.meta.url));
    }
  }
  cache = buildData(texts);
  return cache;
}
