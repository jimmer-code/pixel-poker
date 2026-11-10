// @pp/drills：训练场题目生成器（PLAN 6.1D）。纯逻辑，不依赖 UI。
// generate(kind, difficulty, rng) → Drill；grade(drill, answer) → GradeResult。
// rng 用 @pp/evaluator 的 Rng，同种子出同样的题。
import type { Rng } from "@pp/evaluator";
import type { Difficulty, Drill, DrillKind } from "./types";
import { genPreflop } from "./preflop";
import { genOuts } from "./outs";
import { genEquity } from "./equity";
import { genMdfBluff, genPotOdds } from "./sizing";
import { genTexture } from "./texture";
import { genBlockers } from "./blockers";
import { grade } from "./grade";

export * from "./types";
export { grade };
// 自洽校验与测试需要复用的判定口径
export { enumerateOuts, categoryOf, isTopPairOrBetter, tierShare } from "./util";
export { continueCombos } from "./blockers";

const GENERATORS: Record<DrillKind, (d: Difficulty, rng: Rng) => Drill> = {
  preflop: genPreflop,
  outs: genOuts,
  equity: genEquity,
  "pot-odds": genPotOdds,
  "mdf-bluff": genMdfBluff,
  texture: genTexture,
  blockers: genBlockers,
};

export const DRILL_KINDS: readonly DrillKind[] = Object.keys(GENERATORS) as DrillKind[];

export function generate(kind: DrillKind, difficulty: Difficulty, rng: Rng): Drill {
  const g = GENERATORS[kind];
  if (!g) throw new Error(`unknown drill kind ${String(kind)}`);
  return g(difficulty, rng);
}
