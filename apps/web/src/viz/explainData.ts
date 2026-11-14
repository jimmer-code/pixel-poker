// @pp/explain 的浏览器端数据预载（T-30 返工 1）。
//
// explain()/explainDecision() 是同步函数：浏览器里必须先注册或预载 5 个 yaml
// （grading / reasons / concepts / mantras / templates，见 packages/explain/src/index.ts
// 顶部注释）。这里用 vite 的 `?raw` 把仓库 data/coach/ 下的文件打进包里再
// registerExplainData，避免运行时 fetch 路径依赖 dev server / 静态根。
// 复盘页和 ProOverlay 打开前 await ensureExplainData()。
import {
  registerExplainData,
  type ExplainDataKind,
} from "@pp/explain";
import grading from "../../../../data/coach/grading.yaml?raw";
import reasons from "../../../../data/coach/reasons.zh.yaml?raw";
import concepts from "../../../../data/coach/concepts.yaml?raw";
import mantras from "../../../../data/coach/mantras.yaml?raw";
import templates from "../../../../data/coach/explain.zh.yaml?raw";

const FILES: Record<ExplainDataKind, string> = {
  grading,
  reasons,
  concepts,
  mantras,
  templates,
};

let registered = false;

/**
 * 把 data/coach 的 5 个 yaml 注册进 @pp/explain（幂等）。之后同步调用
 * explain()/explainDecision() 才安全。返回 true 表示这次真的注册了。
 */
export function ensureExplainData(): boolean {
  if (registered) return false;
  for (const [kind, text] of Object.entries(FILES) as [ExplainDataKind, string][]) {
    registerExplainData(kind, text);
  }
  registered = true;
  return true;
}

/** 测试用：重置注册状态。 */
export function resetExplainDataForTest(): void {
  registered = false;
}
