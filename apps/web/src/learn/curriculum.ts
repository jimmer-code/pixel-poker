// 浏览器端加载课程数据：YAML 用 Vite 的 ?raw 打进 bundle，再交给
// @pp/coach / @pp/progress 的解析器（不重复实现解析和校验）。
// 用 register* 的同一套 parser，避免运行时 fetch 仓库外的数据文件。
import conceptsYaml from "../../../../data/coach/concepts.yaml?raw";
import masteryYaml from "../../../../data/curriculum/mastery.yaml?raw";
import { coachParsers, indexConcepts, type ConceptNode } from "@pp/coach";
import { curriculumParsers, type EvalContext } from "@pp/progress";

const nodes: ConceptNode[] = coachParsers.concepts(conceptsYaml);
const config = curriculumParsers.mastery(masteryYaml);
const concepts = indexConcepts(nodes);

/** 概念树（id 索引），顺序与 data/coach/concepts.yaml 一致。 */
export const CONCEPTS = concepts;

/** 全部概念节点（按文件顺序）。 */
export const CONCEPT_NODES: readonly ConceptNode[] = nodes;

/** 能力模型参数（data/curriculum/mastery.yaml）。 */
export const MASTERY_CONFIG = config;

/** 构造求值上下文；now 显式传入，保证熟练度计算可复现。 */
export function makeContext(now = Date.now()): EvalContext {
  return { concepts, config, now };
}

/** 概念 id → 中文名。 */
export function conceptName(id: string): string {
  return concepts.get(id)?.name ?? id;
}

/** 一组概念 id（去重）→ "A、B" 这样的中文名列表。 */
export function conceptNames(ids: readonly string[]): string[] {
  return [...new Set(ids)].map(conceptName);
}
