// @pp/progress：能力模型 + 错题本 + 课程进度（纯逻辑包，PLAN 6.1A/6.1D/6.2/6.3/7.4）。
// 证据流水 → 时间衰减熟练度；SM-2 错题本；章节解锁/通关/Boss；毕业判定；雷达图；
// 状态可 JSON 序列化（schema 版本 + 迁移）。
export type {
  AssistConfig,
  AssistTier,
  BossConfig,
  ChapterConfig,
  ChapterProgress,
  ChapterTableConfig,
  CurriculumContext,
  DrillAdapterLike,
  DrillOutcome,
  EvalContext,
  GraduationAcc,
  GraduationConfig,
  MasteryConfig,
  MasteryEvent,
  MasteryState,
  ProgressState,
  RadarGroupConfig,
  WrongbookState,
  WrongItem,
} from "./types";
export { PERSONAS, type Persona } from "./types";
export type { ConceptIndex, ConceptNode, Grade } from "./types";

export {
  DAY_MS,
  conceptChildren,
  conceptSubtree,
  decayedWeight,
  masteryAll,
  masteryOf,
  weightedMastery,
} from "./mastery";

export { assistTier, setAssistOverride, stepTier } from "./assist";

export {
  SM2_DEFAULT_EF,
  SM2_MIN_EF,
  addWrongItem,
  dueItems,
  qualityOfDrill,
  qualityOfGrade,
  review,
  wrongItems,
} from "./wrongbook";

export {
  graduationStatus,
  graduationStatusOf,
  type GraduationStatus,
} from "./graduate";

export {
  chapterStatus,
  chapterStatusAll,
  type ChapterState,
  type ChapterStatus,
} from "./chapters";

export { radar, type RadarSlice } from "./radar";

export {
  SCHEMA_VERSION,
  createProgressState,
  deserializeState,
  migrateState,
  serializeState,
} from "./state";

export {
  recordBossResult,
  recordDrillResult,
  recordGraduationSample,
  recordHandDecision,
  recordQuizResult,
  type DrillResultInput,
  type HandDecisionInput,
} from "./record";

export {
  buildContext,
  curriculumParsers,
  loadCurriculumData,
  parseChaptersYaml,
  parseMasteryYaml,
  registerCurriculumData,
  type CurriculumData,
  type CurriculumDataKind,
} from "./data";
