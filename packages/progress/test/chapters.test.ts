// 章节解锁链：前一章通关才解锁；通关 = 概念熟练度 ≥ 阈值 且 Boss 胜；
// 第 0 章测验可跳过；考试章看毕业累计。
import { describe, expect, it } from "vitest";
import {
  chapterStatus,
  chapterStatusAll,
  createProgressState,
  recordBossResult,
  recordGraduationSample,
  recordHandDecision,
  recordQuizResult,
  type CurriculumContext,
  type ProgressState,
} from "../src/index";
import { T0, TEST_IDX, mkChapter, testConfig } from "./helpers";

const CHAPTERS = [
  mkChapter({ id: 0, skippable: true, concepts: ["root"] }),
  mkChapter({ id: 1, concepts: ["other"] }),
  mkChapter({ id: 2, concepts: ["other.b"] }),
];

function ctx(now = T0): CurriculumContext {
  return { concepts: TEST_IDX, config: testConfig(), chapters: CHAPTERS, now };
}

function feedGood(s: ProgressState, n: number, concept: string) {
  for (let i = 0; i < n; i++) {
    s = recordHandDecision(
      s,
      { at: T0 + i, grade: "best", evLossPotPct: 0, conceptIds: [concept] },
      { concepts: TEST_IDX, config: testConfig(), now: T0 + i },
    );
  }
  return s;
}

describe("解锁链", () => {
  it("初始：第 0 章可玩，其余锁定", () => {
    const s = createProgressState();
    const all = chapterStatusAll(s, ctx());
    expect(all.map((c) => c.status)).toEqual(["available", "locked", "locked"]);
  });

  it("第 0 章入门测验通过 → 直接通关并解锁第 1 章", () => {
    let s = createProgressState();
    s = recordQuizResult(s, 0, true);
    const c0 = chapterStatus(s, 0, ctx());
    expect(c0.status).toBe("passed");
    expect(c0.quizSkipped).toBe(true);
    expect(chapterStatus(s, 1, ctx()).status).toBe("available");
    expect(chapterStatus(s, 2, ctx()).status).toBe("locked");
  });

  it("标准通关路径：熟练度 ≥ 阈值 且 Boss 胜，缺一不可", () => {
    let s = createProgressState();
    // 只打 Boss 没熟练度 → 不通关
    s = recordBossResult(s, 0, true);
    let c0 = chapterStatus(s, 0, ctx());
    expect(c0.status).toBe("available");
    expect(c0.bossWon).toBe(true);
    expect(c0.masteryOk).toBe(false);
    // 熟练度够了（5 个满分事件：5/7≈71.4 ≥ 70）但没记录 Boss → 不通关
    s = feedGood(createProgressState(), 5, "root");
    c0 = chapterStatus(s, 0, ctx());
    expect(c0.masteryOk).toBe(true);
    expect(c0.status).toBe("available");
    // 两者齐备 → 通关，解锁下一章
    s = recordBossResult(s, 0, true);
    expect(chapterStatus(s, 0, ctx()).status).toBe("passed");
    expect(chapterStatus(s, 1, ctx()).status).toBe("available");
  });

  it("Boss 战败不清除已通关", () => {
    let s = feedGood(createProgressState(), 5, "root");
    s = recordBossResult(s, 0, true);
    expect(chapterStatus(s, 0, ctx()).status).toBe("passed");
    s = recordBossResult(s, 0, false);
    expect(chapterStatus(s, 0, ctx()).status).toBe("passed");
  });

  it("章内多概念取 min：任一短板都卡通关", () => {
    const chapters = [mkChapter({ id: 0, concepts: ["root.a.1", "other.b"] })];
    const c = { concepts: TEST_IDX, config: testConfig(), chapters, now: T0 };
    let s = feedGood(createProgressState(), 5, "root.a.1"); // other.b 为 0
    s = recordBossResult(s, 0, true);
    const st = chapterStatus(s, 0, c);
    expect(st.masteryOk).toBe(false);
    expect(st.mastery).toBe(0);
  });
});

describe("考试章", () => {
  const EXAM_CHAPTERS = [
    mkChapter({ id: 0, skippable: true, concepts: ["root"] }),
    mkChapter({ id: 1, concepts: ["exam"], boss: { opponents: ["gto"], hands: 1000, exam: true } }),
  ];
  const ectx = (now = T0): CurriculumContext => ({
    concepts: TEST_IDX,
    config: testConfig(),
    chapters: EXAM_CHAPTERS,
    now,
  });

  it("毕业累计达标才算 Boss 胜", () => {
    let s = recordQuizResult(createProgressState(), 0, true);
    const c1 = () => chapterStatus(s, 1, ectx());
    expect(c1().status).toBe("available");
    expect(c1().bossWon).toBe(false);
    s = recordGraduationSample(s, { hands: 1000, decisions: 200, evLossSumPotPct: 100, blunders: 2 });
    expect(c1().bossWon).toBe(true);
    expect(c1().status).toBe("passed");
  });
});
