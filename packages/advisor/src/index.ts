// @pp/advisor：策略调度层（PLAN 7.1）。
// HUD / 点评 / 复盘 / GTO Bot 统一从这里拿 SpotStrategy——选层逻辑只此一份。
export * from "./types";
export { createAdvisor } from "./advisor";
export {
  trackHand,
  type TrackEnv,
  type TrackLimits,
  type TrackResult,
} from "./tracker";
export {
  loadScenarios,
  matchScenario,
  registerScenarios,
} from "./scenarios";
export {
  allCombos,
  comboKey,
  comboMapOf,
  countRangeCombos,
  ensureCombo,
  estimateSolveBytes,
  narrowRange,
  rangeToCombosString,
  solverCardId,
  solverHandOf,
} from "./ranges";
export {
  createNodeAdvisor,
  createNodeSolveLib,
  type NodeAdvisorOptions,
  type NodeSolveLib,
  type NodeSolveLibOptions,
  type NodeSolveLibStats,
} from "./env/node";
export { createBrowserAdvisor, type BrowserAdvisorOptions } from "./env/browser";
export {
  rangeStrategyFromNode,
  rangeStrategyFromPreflop,
  repToActualPerm,
} from "./rangeStrategy";
