// data/curriculum/*.yaml 的加载：Node 走文件系统（仓库相对路径），浏览器走 fetch
// （应用自行托管 data/curriculum/ 目录）；也可用 registerCurriculumData 预注册文本。
// 概念树属 @pp/coach 数据（data/coach/concepts.yaml），这里借 loadCoachData 一并取出。
// 与 @pp/coach 的 data.ts 同款模式。
import { parse as parseYaml } from "yaml";
import { indexConcepts, loadCoachData, parseConceptsYaml, type ConceptNode } from "@pp/coach";
import { tr } from "@pp/i18n";
import {
  PERSONAS,
  type ChapterConfig,
  type CurriculumContext,
  type MasteryConfig,
} from "./types";

export type CurriculumDataKind = "mastery" | "chapters" | "concepts";

/** 三个数据文件的解析结果。concepts 来自 data/coach/concepts.yaml（@pp/coach 拥有）。 */
export interface CurriculumData {
  mastery: MasteryConfig;
  chapters: ChapterConfig[];
  concepts: ConceptNode[];
}

const FILE_OF: Record<CurriculumDataKind, { dir: string; file: string }> = {
  mastery: { dir: "curriculum", file: "mastery.yaml" },
  chapters: { dir: "curriculum", file: "chapters.yaml" },
  concepts: { dir: "coach", file: "concepts.yaml" },
};

const isNode = typeof process !== "undefined" && !!process.versions?.node;

const GRADES = ["best", "ok", "mistake", "blunder"] as const;

// ── 解析与校验（纯函数）────────────────────────────────────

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

function num(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x);
}

/** mastery.yaml → MasteryConfig。 */
export function parseMasteryYaml(text: string): MasteryConfig {
  const cfg = parseYaml(text) as MasteryConfig;
  for (const k of ["halfLifeDays", "priorWeight", "priorScore", "weightHand", "weightDrill", "maxEvents", "evLossFullPotPct", "chapterPassMastery"] as const) {
    if (!num(cfg[k])) throw new Error(`mastery.yaml: missing numeric field ${k}`);
  }
  if (cfg.halfLifeDays <= 0) throw new Error("mastery.yaml: halfLifeDays must be > 0");
  if (!cfg.gradeScore || typeof cfg.gradeScore !== "object") {
    throw new Error("mastery.yaml: missing gradeScore");
  }
  for (const g of GRADES) {
    if (!num(cfg.gradeScore[g])) throw new Error(`mastery.yaml: gradeScore.${g} missing`);
  }
  const a = cfg.assist;
  if (!a || !num(a.l2At) || !num(a.l1At) || !num(a.hysteresis)) {
    throw new Error("mastery.yaml: assist needs l2At/l1At/hysteresis");
  }
  if (!(0 <= a.l2At && a.l2At <= a.l1At && a.l1At <= 100)) {
    throw new Error("mastery.yaml: need 0 <= l2At <= l1At <= 100");
  }
  const g = cfg.graduation;
  if (!g || !num(g.minHands) || !num(g.maxAvgEvLossPotPct) || !num(g.maxBlunderRate)) {
    throw new Error("mastery.yaml: graduation needs minHands/maxAvgEvLossPotPct/maxBlunderRate");
  }
  if (!Array.isArray(cfg.radar) || cfg.radar.length < 6 || cfg.radar.length > 8) {
    throw new Error("mastery.yaml: radar needs 6-8 groups");
  }
  for (const r of cfg.radar) {
    if (typeof r.id !== "string" || typeof r.label !== "string" || !Array.isArray(r.roots) || r.roots.length === 0) {
      throw new Error("mastery.yaml: each radar group needs id/label/roots");
    }
    if (r.labelEn !== undefined && typeof r.labelEn !== "string") {
      throw new Error("mastery.yaml: radar labelEn must be a string");
    }
    withLocalizedField(r, "label", r.label, r.labelEn);
  }
  return cfg;
}

const PERSONA_SET = new Set<string>(PERSONAS);

function checkOpponents(list: unknown, where: string): string[] {
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${where}: opponents must be a non-empty list`);
  for (const p of list) {
    if (typeof p !== "string" || !PERSONA_SET.has(p)) {
      throw new Error(
        tr(
          `${where}: unknown persona "${String(p)}" (valid: ${PERSONAS.join("/")})`,
          `${where}: unknown persona "${String(p)}"（合法：${PERSONAS.join("/")}）`,
        ),
      );
    }
  }
  return list as string[];
}

/** chapters.yaml → ChapterConfig[]；校验章节号 0–10 齐全唯一、对手名合法。 */
export function parseChaptersYaml(text: string): ChapterConfig[] {
  const doc = parseYaml(text) as { chapters?: unknown[] };
  if (!Array.isArray(doc.chapters) || doc.chapters.length === 0) {
    throw new Error("chapters.yaml: missing chapters list");
  }
  const seen = new Set<number>();
  const out: ChapterConfig[] = [];
  for (const raw of doc.chapters as Partial<ChapterConfig>[]) {
    const id = raw.id;
    if (!Number.isInteger(id) || (id as number) < 0 || (id as number) > 10) {
      throw new Error("chapters.yaml: chapter id must be 0-10");
    }
    if (seen.has(id as number)) throw new Error(`chapters.yaml: duplicate chapter ${id}`);
    seen.add(id as number);
    if (typeof raw.name !== "string" || typeof raw.title !== "string") {
      throw new Error(`chapters.yaml: chapter ${id} needs name/title`);
    }
    if (!Array.isArray(raw.concepts) || raw.concepts.length === 0) {
      throw new Error(`chapters.yaml: chapter ${id} needs concepts`);
    }
    if (!Array.isArray(raw.cards) || !Array.isArray(raw.drillTypes)) {
      throw new Error(`chapters.yaml: chapter ${id} needs cards/drillTypes lists`);
    }
    const table = raw.table;
    if (!table || typeof table.trainingDeal !== "boolean") {
      throw new Error(`chapters.yaml: chapter ${id} needs table{opponents,trainingDeal}`);
    }
    const boss = raw.boss;
    if (!boss || !num(boss.hands)) {
      throw new Error(`chapters.yaml: chapter ${id} needs boss{opponents,hands}`);
    }
    if (raw.passMastery !== undefined && raw.passMastery !== null && !num(raw.passMastery)) {
      throw new Error(`chapters.yaml: chapter ${id} passMastery must be number/null`);
    }
    const bossCfg: ChapterConfig["boss"] = {
      opponents: checkOpponents(boss.opponents, `chapters.yaml ch${id}.boss`),
      hands: boss.hands,
      exam: boss.exam === true,
      ...(boss.description !== undefined ? { description: boss.description } : {}),
      ...(boss.descriptionEn !== undefined ? { descriptionEn: boss.descriptionEn } : {}),
    };
    if (boss.description !== undefined) {
      withLocalizedField(bossCfg, "description", boss.description, boss.descriptionEn);
    }
    const ch: ChapterConfig = {
      id: id as number,
      name: raw.name,
      ...(raw.nameEn !== undefined ? { nameEn: raw.nameEn } : {}),
      title: raw.title,
      ...(raw.titleEn !== undefined ? { titleEn: raw.titleEn } : {}),
      skippable: raw.skippable === true,
      concepts: raw.concepts as string[],
      cards: raw.cards as string[],
      drillTypes: raw.drillTypes as string[],
      table: { opponents: checkOpponents(table.opponents, `chapters.yaml ch${id}.table`), trainingDeal: table.trainingDeal },
      boss: bossCfg,
      passMastery: raw.passMastery ?? null,
    };
    withLocalizedField(ch, "name", raw.name, raw.nameEn);
    withLocalizedField(ch, "title", raw.title, raw.titleEn);
    out.push(ch);
  }
  for (let i = 0; i <= 10; i++) {
    if (!seen.has(i)) throw new Error(`chapters.yaml: missing chapter ${i}`);
  }
  return out;
}

const PARSERS = {
  mastery: parseMasteryYaml,
  chapters: parseChaptersYaml,
  concepts: parseConceptsYaml,
} as const;

// ── 加载（缓存 + 预注册）────────────────────────────────────

const cache = new Map<CurriculumDataKind, string>();

/** 预注册一份数据文件内容（浏览器 Worker / 测试 / 打包时用）。 */
export function registerCurriculumData(kind: CurriculumDataKind, yamlText: string): void {
  cache.set(kind, yamlText);
}

async function readKind(kind: CurriculumDataKind): Promise<string> {
  const hit = cache.get(kind);
  if (hit !== undefined) return hit;
  const { dir, file } = FILE_OF[kind];
  const url = new URL(`../../../data/${dir}/${file}`, import.meta.url);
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
          `failed to fetch curriculum data ${kind}: HTTP ${res.status}`,
          `fetch curriculum data ${kind} 失败: HTTP ${res.status}`,
        ),
      );
    }
    text = await res.text();
  }
  cache.set(kind, text);
  return text;
}

/**
 * 加载全部课程数据（异步）。
 * concepts 走 @pp/coach 的 loadCoachData（唯一读取路径，避免重复实现 fetch/fs 逻辑）。
 */
export async function loadCurriculumData(): Promise<CurriculumData> {
  const [masteryText, chaptersText, coach] = await Promise.all([
    readKind("mastery"),
    readKind("chapters"),
    loadCoachData(),
  ]);
  return {
    mastery: parseMasteryYaml(masteryText),
    chapters: parseChaptersYaml(chaptersText),
    concepts: coach.concepts,
  };
}

/** CurriculumData → 求值上下文（now 由调用方给，保证纯函数）。 */
export function buildContext(data: CurriculumData, now: number): CurriculumContext {
  return {
    concepts: indexConcepts(data.concepts),
    config: data.mastery,
    chapters: data.chapters,
    now,
  };
}

/** 解析已注册的或传入的 YAML 文本（测试里直接喂字符串时用）。 */
export const curriculumParsers = PARSERS;
