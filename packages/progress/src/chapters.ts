// 章节状态（PLAN 6.2）：前一章通关才解锁；
// 通关 = 本章概念熟练度（min 聚合）≥ 阈值 且 Boss 战胜利；
// 第 0 章入门测验可直接跳过；第 10 章为毕业考试，看 graduation 累计。
import { tr } from "@pp/i18n";
import { graduationStatus } from "./graduate";
import { masteryOf } from "./mastery";
import type { ChapterConfig, CurriculumContext, ProgressState } from "./types";

export type ChapterState = "locked" | "available" | "passed";

export interface ChapterStatus {
  id: number;
  name: string;
  status: ChapterState;
  /** 本章概念熟练度（章内各概念取 min）。 */
  mastery: number;
  masteryOk: boolean;
  bossWon: boolean;
  /** 入门测验跳过的章为 true。 */
  quizSkipped: boolean;
  requiredMastery: number;
  exam: boolean;
  config: ChapterConfig;
}

function chapterProgress(state: ProgressState, id: number) {
  return state.chapters[String(id)];
}

export function chapterStatus(
  state: ProgressState,
  chapterId: number,
  ctx: CurriculumContext,
): ChapterStatus {
  const cfg = ctx.chapters.find((c) => c.id === chapterId);
  if (!cfg) throw new Error(`unknown chapter: ${chapterId}`);
  const required = cfg.passMastery ?? ctx.config.chapterPassMastery;
  const exam = cfg.boss.exam;
  const prog = chapterProgress(state, chapterId);

  const scores = cfg.concepts.map((id) => masteryOf(state, id, ctx));
  const mastery = scores.length > 0 ? Math.min(...scores) : 0;
  const masteryOk = exam ? true : mastery >= required;
  const bossWon = exam
    ? graduationStatus(state, ctx.config).eligible
    : (prog?.bossWon ?? false);
  const quizSkipped = cfg.skippable && (prog?.quizPassed ?? false);
  const passed = quizSkipped || (masteryOk && bossWon);

  const prevPassed =
    chapterId === 0 || chapterStatus(state, chapterId - 1, ctx).status === "passed";
  const status: ChapterState = passed ? "passed" : prevPassed ? "available" : "locked";
  const name = cfg.nameEn !== undefined ? tr(cfg.nameEn, cfg.name) : cfg.name;
  return { id: cfg.id, name, status, mastery, masteryOk, bossWon, quizSkipped, requiredMastery: required, exam, config: cfg };
}

/** 全章状态（按章节号排序）。 */
export function chapterStatusAll(state: ProgressState, ctx: CurriculumContext): ChapterStatus[] {
  return [...ctx.chapters]
    .sort((a, b) => a.id - b.id)
    .map((c) => chapterStatus(state, c.id, ctx));
}
