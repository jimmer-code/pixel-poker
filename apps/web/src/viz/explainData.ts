// @pp/explain 的浏览器端数据预载（T-30 返工 1）。
//
// explain()/explainDecision() 是同步函数：浏览器里必须先注册或预载 5 个 yaml
// （grading / reasons / concepts / mantras / templates，见 packages/explain/src/index.ts
// 顶部注释）。这里用 vite 的 `?raw` 把仓库 data/coach/ 下的中英文文件都打进包里再
// registerExplainData，避免运行时 fetch 路径依赖 dev server / 静态根。
// 复盘页和 ProOverlay 打开前 await ensureExplainData()。
import {
  registerExplainData,
  type ExplainDataKind,
} from "@pp/explain";
import grading from "../../../../data/coach/grading.yaml?raw";
import reasonsZh from "../../../../data/coach/reasons.zh.yaml?raw";
import reasonsEn from "../../../../data/coach/reasons.en.yaml?raw";
import concepts from "../../../../data/coach/concepts.yaml?raw";
import mantras from "../../../../data/coach/mantras.yaml?raw";
import templatesZh from "../../../../data/coach/explain.zh.yaml?raw";
import templatesEn from "../../../../data/coach/explain.en.yaml?raw";

const SHARED_FILES: Partial<Record<ExplainDataKind, string>> = {
  grading,
  concepts,
  mantras,
};

let registered = false;

/**
 * 把 data/coach 的中英文 yaml 注册进 @pp/explain（幂等）。之后同步调用
 * explain()/explainDecision() 在 zh/en 下都安全。返回 true 表示这次真的注册了。
 */
export function ensureExplainData(): boolean {
  if (registered) return false;
  for (const [kind, text] of Object.entries(SHARED_FILES) as [ExplainDataKind, string][]) {
    registerExplainData(kind, text);
  }
  registerExplainData("reasons", reasonsZh, "zh");
  registerExplainData("reasons", reasonsEn, "en");
  registerExplainData("templates", templatesZh, "zh");
  registerExplainData("templates", templatesEn, "en");
  registered = true;
  return true;
}
