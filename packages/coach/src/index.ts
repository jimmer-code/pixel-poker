// @pp/coach：行动后点评核心（纯逻辑包，PLAN 6.1B / 6.3 / 7.4 / 7.5）。
// 统一策略视图 SpotStrategy → grade 评级 / tagDecision 概念标签 / renderReason 一句话原因；
// L4 启发式引擎给多人底池等未覆盖局面出建议。
export type {
  ActionKind,
  ActionStat,
  Grade,
  GradeResult,
  PlayerAction,
  SpotStrategy,
  StrategyActionView,
  StrategySource,
  UngradedReason,
} from "./types";

export { abstractSizesOf, mapBetSize, type SizeMapping } from "./sizemap";

export {
  solverHandCandidates,
  spotFromActions,
  spotFromNode,
  spotFromPreflop,
  type SpotContext,
} from "./spot";

export {
  actionLabel,
  grade,
  hasEv,
  matchPlayerAction,
  OFF_TREE_ALLIN_MAX_POT_RATIO,
  OFF_TREE_ALLIN_MAX_SIZE_RATIO,
  type GradingConfig,
} from "./grade";

export {
  classifyTexture,
  highCardOf,
  type BoardTexture,
  type SuitPattern,
  type TextureLabel,
} from "./texture";

export {
  conceptAncestors,
  indexConcepts,
  tagDecision,
  type ConceptIndex,
  type ConceptNode,
} from "./concepts";

export { renderReason, type ReasonTable } from "./reasons";

export {
  heuristicInputFromObservation,
  heuristicSpot,
  limpedPreflopInfo,
  suggestActionL4,
  type HeuristicCondition,
  type HeuristicDefaults,
  type HeuristicEffect,
  type HeuristicInput,
  type HeuristicResult,
  type HeuristicRule,
  type HeuristicsConfig,
  type LimpedCell,
  type LimpedHeuristics,
  type LimpedPreflopInfo,
} from "./heuristics";

export {
  coachParsers,
  loadCoachData,
  parseConceptsYaml,
  parseGradingYaml,
  parseHeuristicsYaml,
  parseReasonsYaml,
  registerCoachData,
  type CoachData,
  type CoachDataKind,
} from "./data";
