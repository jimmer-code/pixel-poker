// 浏览器 HUD 的解释桥接层。正常运行调用 @pp/explain 的真实实现；
// e2e 可以在页面脚本注入 __PP_EXPLAIN__，把完整 fixture 接进同一条 UI 路径。
import {
  explain,
  explainDecision,
  loadExplainData,
  type DecisionReview,
  type Explanation,
} from "@pp/explain";
import type { Advice } from "@pp/advisor";
import type { Action, Observation } from "@pp/engine";
import type { ExplainMode } from "@pp/explain";

export interface ExplainInjection {
  explanation?: Explanation;
  decisionReview?: DecisionReview;
  explain?: (advice: Advice, obs: Observation, mode?: ExplainMode) => Explanation;
  explainDecision?: (
    advice: Advice,
    obs: Observation,
    action: Action,
    mode?: ExplainMode,
  ) => DecisionReview;
}

type ExplainGlobal =
  | ExplainInjection
  | (() => ExplainInjection)
  | ((...args: unknown[]) => ExplainInjection | Explanation | DecisionReview);

function injected(): ExplainInjection | null {
  const raw = (globalThis as { __PP_EXPLAIN__?: ExplainGlobal }).__PP_EXPLAIN__;
  if (!raw) return null;
  if (typeof raw === "function") {
    try {
      const result = raw();
      if (result && typeof result === "object" && ("explanation" in result || "decisionReview" in result || "explain" in result)) {
        return result as ExplainInjection;
      }
    } catch {
      // 注入桩坏了时回落真实解释器，不能影响牌局。
    }
    return null;
  }
  return raw;
}

/** 预载五份 coach/explain YAML；失败只影响讲解，不影响行动。 */
export async function prepareExplainData(): Promise<void> {
  await loadExplainData();
}

export async function explainForHud(
  advice: Advice,
  obs: Observation,
  mode: ExplainMode,
): Promise<Explanation> {
  const stub = injected();
  if (stub?.explanation) return stub.explanation;
  if (stub?.explain) return stub.explain(advice, obs, mode);
  await prepareExplainData();
  return explain(advice, obs, { mode });
}

export function reviewForHud(
  advice: Advice,
  obs: Observation,
  action: Action,
  mode: ExplainMode,
): DecisionReview {
  const stub = injected();
  if (stub?.decisionReview) return stub.decisionReview;
  if (stub?.explainDecision) return stub.explainDecision(advice, obs, action, mode);
  return explainDecision(advice, obs, action, { mode });
}
