// 判分：choice 题答中任一可接受选项即对；数值题按题型容差判。
import type { Drill, GradeResult } from "./types";
import { NUM_TOLERANCE } from "./types";

function explanationOf(drill: Drill): string {
  const e = drill.meta["explanation"];
  return typeof e === "string" ? e : "";
}

export function grade(drill: Drill, answer: number): GradeResult {
  const explanation = explanationOf(drill);
  if (drill.answerKind === "choice") {
    const accepted = drill.answer as number[];
    const correct =
      Number.isInteger(answer) && accepted.includes(answer);
    return { correct, score: correct ? 100 : 0, explanation };
  }
  const expected = typeof drill.answer === "number" ? drill.answer : NaN;
  let correct: boolean;
  if (drill.kind === "outs") {
    // outs 是整数张数，必须精确
    correct = Number.isInteger(answer) && answer === expected;
  } else if (drill.kind === "equity") {
    // 估胜率对精确值判（answer 字段是四舍五入参考，精确值在 meta）
    const exact = (drill.meta["exact"] as number) * 100;
    correct = Math.abs(answer - exact) <= NUM_TOLERANCE["equity"]! + 1e-9;
  } else {
    const tol = NUM_TOLERANCE[drill.kind] ?? 0;
    correct = Math.abs(answer - expected) <= tol + 1e-9;
  }
  return { correct, score: correct ? 100 : 0, explanation };
}
