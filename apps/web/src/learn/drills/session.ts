// 训练场题型元数据与可重建的题目引用。
// 每道题生成前先抽一个 32 位种子，题目本身由 generate(kind, difficulty, seededRng(seed)) 决定；
// 错题本只存 ref，复习时用同一参数重建同一道题。
import { DRILL_KINDS, generate, type Difficulty, type Drill, type DrillKind } from "@pp/drills";
import { seededRng, type Rng } from "@pp/evaluator";
import type { DrillRef, LiveDrill } from "../types";
import { tr } from "../../i18n";

export interface KindMeta {
  name: string;
  short: string;
  desc: string;
  icon: string;
  /** 用于显示这一类熟练度的概念（取平均）。 */
  roots: string[];
}

/** 七种题型（PLAN 6.1D 表格）与 @pp/drills 的 kind 一一对应。 */
export const KIND_META: Record<DrillKind, KindMeta> = {
  preflop: {
    get name() { return tr("Preflop ranges", "翻前范围"); },
    get short() { return tr("Preflop", "翻前"); },
    get desc() { return tr("Given position and action, pick raise / call / fold", "给位置和行动，选加注 / 跟注 / 弃牌"); },
    icon: "♠",
    roots: ["preflop"],
  },
  outs: {
    get name() { return tr("Count outs", "数 outs"); },
    short: "outs",
    get desc() { return tr("Count the cards that overtake, excluding dirty outs", "数出能反超的牌，排除脏 outs"); },
    icon: "◈",
    roots: ["odds.outs"],
  },
  equity: {
    get name() { return tr("Estimate equity", "估胜率"); },
    get short() { return tr("Equity", "胜率"); },
    get desc() { return tr("Estimate equity with the rule of 2 and 4; within ±5 points counts", "用 2/4 法则估算胜率，±5 个百分点算对"); },
    icon: "≈",
    roots: ["odds.rule-24"],
  },
  "pot-odds": {
    get name() { return tr("Pot odds", "底池赔率"); },
    get short() { return tr("Odds", "赔率"); },
    get desc() { return tr("Facing a bet, find the minimum equity to call", "面对下注，算跟注至少需要多少胜率"); },
    icon: "%",
    roots: ["odds.pot-odds"],
  },
  "mdf-bluff": {
    get name() { return tr("MDF / bluff ratio", "MDF / 诈唬比"); },
    short: "MDF",
    get desc() { return tr("Compute minimum defense frequency and the bluff share of a polarized range", "算最小防守频率与极化范围的诈唬占比"); },
    icon: "▤",
    roots: ["mdf", "sizing.polarized"],
  },
  texture: {
    get name() { return tr("Board texture", "牌面纹理"); },
    get short() { return tr("Texture", "纹理"); },
    get desc() { return tr("Decide who has the range advantage and the nut advantage", "判断谁有范围优势、谁有坚果优势"); },
    icon: "▦",
    roots: ["texture"],
  },
  blockers: {
    get name() { return tr("Blockers", "阻断牌"); },
    get short() { return tr("Blockers", "阻断"); },
    get desc() { return tr("When bluffing the river, pick the hand that blocks the most continuing combos", "河牌诈唬时，选挡掉对手继续组合最多的一手"); },
    icon: "⊘",
    roots: ["river.blocker"],
  },
};

export const DIFFICULTY_META: Record<Difficulty, { name: string; desc: string }> = {
  easy: {
    get name() { return tr("Beginner", "入门"); },
    get desc() { return tr("Core spots to build the feel", "基础局面，先把手感练出来"); },
  },
  medium: {
    get name() { return tr("Intermediate", "进阶"); },
    get desc() { return tr("Distractors included; practice ruling things out", "带干扰项，开始练「排除」"); },
  },
  hard: {
    get name() { return tr("Advanced", "挑战"); },
    get desc() { return tr("Borderline spots close to real-table difficulty", "边缘局面，接近实战难度"); },
  },
};

/** 一组 10 题。 */
export const GROUP_SIZE = 10;

export function isDrillKind(x: string): x is DrillKind {
  return (DRILL_KINDS as readonly string[]).includes(x);
}

export function refId(ref: DrillRef): string {
  return `d:${ref.kind}:${ref.difficulty}:${ref.seed}`;
}

/** "d:outs:easy:12345" → DrillRef；格式不对返回 null。 */
export function parseDrillRef(id: string): DrillRef | null {
  const parts = id.split(":");
  if (parts.length !== 4 || parts[0] !== "d") return null;
  const [, kind, difficulty, seedRaw] = parts;
  if (!kind || !isDrillKind(kind)) return null;
  if (difficulty !== "easy" && difficulty !== "medium" && difficulty !== "hard") return null;
  const seed = Number(seedRaw);
  if (!Number.isFinite(seed) || seed < 0) return null;
  return { kind, difficulty, seed: Math.floor(seed) };
}

/** 按归档参数重建同一道题。 */
export function rebuildDrill(ref: DrillRef): LiveDrill {
  return {
    drill: generate(ref.kind, ref.difficulty, seededRng(ref.seed)),
    ref,
    id: refId(ref),
  };
}

/** 新题：从主 rng 抽一个种子，再交给 generate 的独立 rng。 */
export function newDrill(kind: DrillKind, difficulty: Difficulty, rng: Rng): LiveDrill {
  const seed = Math.floor(rng.next() * 0xffffffff) >>> 0;
  return rebuildDrill({ kind, difficulty, seed });
}

/** 由题目参数推导概念标签（不存在的 id 会被记录逻辑忽略）。 */
export function conceptsOfDrill(drill: Drill): string[] {
  switch (drill.kind) {
    case "preflop": {
      const spot = typeof drill.meta["spot"] === "string" ? drill.meta["spot"] : "";
      const [kind, hero] = spot.split("|");
      const ids = ["preflop"];
      if (kind === "rfi") {
        ids.push("preflop.rfi");
        if (hero) ids.push(`preflop.rfi.${hero}`);
      } else if (kind === "vs-rfi") {
        ids.push("preflop.vs-rfi");
        if (hero === "BB") ids.push("preflop.bb-defense");
      } else if (kind === "vs-3bet") {
        ids.push("preflop.vs3bet");
      } else if (kind === "vs-4bet") {
        ids.push("preflop.vs4bet");
      } else if (kind === "vs-5bet") {
        ids.push("preflop.vs5bet");
      }
      return ids;
    }
    case "outs":
      return ["odds", "odds.outs"];
    case "equity":
      return ["odds", "odds.outs", "odds.rule-24"];
    case "pot-odds":
      return ["odds", "odds.pot-odds"];
    case "mdf-bluff":
      return drill.meta["ask"] === "mdf"
        ? ["mdf"]
        : ["sizing", "sizing.polarized", "river.value-bluff-ratio"];
    case "texture":
      return ["flop", "texture", "range.advantage", "range.nut-advantage"];
    case "blockers":
      return ["river", "river.blocker"];
  }
}
