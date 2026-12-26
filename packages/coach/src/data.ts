// data/coach/*.yaml 的加载：Node 走文件系统（仓库相对路径），浏览器走 fetch
// （应用自行托管 data/coach/ 目录）；也可以用 registerCoachData 预注册文本
// （Web Worker / 打包进 bundle 时用）。与 @pp/solver 的 bet-tree 加载同款模式。
import { parse as parseYaml } from "yaml";
import { getLocale, tr, type Lang } from "@pp/i18n";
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

const FILE_OF: Record<Exclude<CoachDataKind, "reasons">, string> = {
  grading: "grading.yaml",
  concepts: "concepts.yaml",
  heuristics: "heuristics.yaml",
};

function fileOf(kind: CoachDataKind, locale: Lang): string {
  if (kind === "reasons") return locale === "en" ? "reasons.en.yaml" : "reasons.zh.yaml";
  return FILE_OF[kind];
}

function withLocalizedField<T extends object>(
  obj: T,
  key: keyof T,
  zh: string,
  en: string | undefined,
): void {
  if (en === undefined) return;
  Object.defineProperty(obj, key, {
    enumerable: true,
    configurable: true,
    get: () => tr(en, zh),
  });
}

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
    if (n.nameEn !== undefined && typeof n.nameEn !== "string") {
      throw new Error(`concepts.yaml: ${n.id} nameEn must be a string`);
    }
    if (seen.has(n.id)) throw new Error(`concepts.yaml: duplicate id ${n.id}`);
    seen.add(n.id);
    if (!Number.isInteger(n.chapter) || n.chapter < 0 || n.chapter > 10) {
      throw new Error(`concepts.yaml: ${n.id} chapter must be 0-10`);
    }
    withLocalizedField(n, "name", n.name, n.nameEn);
  }
  for (const n of nodes) {
    if (n.parent !== null && n.parent !== undefined && !seen.has(n.parent)) {
      throw new Error(`concepts.yaml: ${n.id} parent ${n.parent} not found`);
    }
    n.parent = n.parent ?? null;
  }
  return nodes;
}

/** reasons.{zh,en}.yaml → ReasonTable（key → 模板）。 */
export function parseReasonsYaml(text: string): ReasonTable {
  const doc = parseYaml(text) as { templates?: ReasonTable };
  if (!doc.templates || typeof doc.templates !== "object") {
    throw new Error("reasons yaml: missing templates map");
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
    if (r.noteEn !== undefined && typeof r.noteEn !== "string") {
      throw new Error(`heuristics.yaml: ${r.id} noteEn must be a string`);
    }
    if (seen.has(r.id)) throw new Error(`heuristics.yaml: duplicate rule id ${r.id}`);
    seen.add(r.id);
    if (typeof r.note === "string") {
      withLocalizedField(r, "note", r.note, r.noteEn);
    }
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

const registeredShared = new Map<Exclude<CoachDataKind, "reasons">, string>();
const registeredReasons = new Map<Lang, string>();
const readCache = new Map<string, string>();
const loaded = new Map<Lang, Promise<CoachData>>();

/**
 * 预注册一份数据文件内容（浏览器 Worker / 测试 / 打包时用）。
 * 对 reasons，省略 locale 时默认注册到当前 getLocale()。
 */
export function registerCoachData(kind: CoachDataKind, yamlText: string, locale?: Lang): void {
  if (kind === "reasons") {
    const loc = locale ?? getLocale();
    registeredReasons.set(loc, yamlText);
    loaded.delete(loc);
  } else {
    registeredShared.set(kind, yamlText);
    loaded.clear();
  }
}

async function readKind(kind: CoachDataKind, locale: Lang): Promise<string> {
  const reg = kind === "reasons" ? registeredReasons.get(locale) : registeredShared.get(kind);
  if (reg !== undefined) return reg;
  const file = fileOf(kind, locale);
  const hit = readCache.get(file);
  if (hit !== undefined) return hit;
  const url = new URL(`../../../data/coach/${file}`, import.meta.url);
  let text: string;
  if (isNode) {
    const [{ readFile }, { fileURLToPath }] = await Promise.all([
      import("node:fs/promises"),
      import("node:url"),
    ]);
    text = await readFile(fileURLToPath(url), "utf8");
  } else {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(
        tr(
          `failed to fetch coach data ${kind} (${locale}): HTTP ${res.status}`,
          `fetch coach data ${kind} (${locale}) 失败: HTTP ${res.status}`,
        ),
      );
    }
    text = await res.text();
  }
  readCache.set(file, text);
  return text;
}

/** 加载全部点评数据（异步；Node 走 fs，浏览器走 fetch；默认按 getLocale() 选择语言）。 */
export async function loadCoachData(locale: Lang = getLocale()): Promise<CoachData> {
  let pending = loaded.get(locale);
  if (!pending) {
    pending = (async () => {
      const [grading, concepts, reasons, heuristics] = await Promise.all([
        readKind("grading", locale),
        readKind("concepts", locale),
        readKind("reasons", locale),
        readKind("heuristics", locale),
      ]);
      return {
        grading: parseGradingYaml(grading),
        concepts: parseConceptsYaml(concepts),
        reasons: parseReasonsYaml(reasons),
        heuristics: parseHeuristicsYaml(heuristics),
      };
    })();
    loaded.set(locale, pending);
  }
  return pending;
}

/** 解析已注册的或传入的 YAML 文本（测试里直接喂字符串时用）。 */
export const coachParsers = PARSERS;
