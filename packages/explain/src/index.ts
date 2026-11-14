// @pp/explain：Advice → 讲解视图（PLAN 6.5）。纯函数包。
// 2026-11-14 共享约定：下面两个函数的签名固定（T-28 实现，T-29/T-30 调用）。
// 当前是占位实现：只给结论和频率条，推理链为空；T-28 会替换成真正的模板生成。
import type { Advice } from "@pp/advisor";
import { actionLabel, type GradingConfig } from "@pp/coach";
import type { Action, Observation } from "@pp/engine";
import type { Rng } from "@pp/evaluator";
import type { DecisionReview, ExplainMode, Explanation } from "./types";

export * from "./types";

export interface ExplainOptions {
  mode?: ExplainMode;
  /** 已经讲明白过的概念 id（PLAN 6.5.4：首次讲明白之后才点名术语）。 */
  knownConcepts?: ReadonlySet<string>;
  /** 抽样用随机源；缺省按 obs.handId 派生的确定性种子（禁止 Math.random）。 */
  rng?: Rng;
  /** 评级阈值；缺省读 data/coach/grading.yaml。 */
  grading?: GradingConfig;
}

/** 实时 HUD 讲解。obs 必须是 hero 视角且轮到 hero（与 advisor.advise 的入参同一个）。 */
export function explain(advice: Advice, _obs: Observation, _opts: ExplainOptions = {}): Explanation {
  const freqBar = advice.spot.actions.map((s) => ({
    action: s.action,
    kind: s.action.kind,
    label: actionLabel(s.action),
    freq: s.freq,
    ev: s.ev,
  }));
  const top = [...freqBar].sort((a, b) => b.freq - a.freq)[0];
  return {
    headline: top ? `${top.label}为主。` : "",
    reason: "",
    freqBar,
    mixed: freqBar.filter((f) => f.freq >= 0.1).length >= 2,
    chain: [],
    numbers: {},
    source: advice.layer,
    approx: advice.approx,
    approximations: advice.approximations,
  };
}

/** 行动后点评。advice 是 hero 行动前那一刻的建议，action 是 hero 实际动作。 */
export function explainDecision(
  _advice: Advice,
  _obs: Observation,
  _action: Action,
  _opts: ExplainOptions = {},
): DecisionReview {
  throw new Error("explainDecision: 待 T-28 实现");
}
