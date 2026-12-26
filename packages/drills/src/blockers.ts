// 阻断牌题：河牌圈，对手「顶对及以上」的继续范围固定，
// 从候选手牌里选「挡掉继续组合最多」的诈唬手牌（按组合数算）。
// 判定口径：continue = 河牌圈成牌 ≥ 两对，或恰好一张底牌配对牌面最高点数（顶对）；
// 每手候选诈唬牌让对手的继续组合数从 N 降到 M，挡掉 N−M 个，M 最小者最优。
import { type Card, type Rng } from "@pp/evaluator";
import { tr } from "@pp/i18n";
import type { Difficulty, Drill, HoleCards } from "./types";
import {
  ALL_COMBOS,
  cardsText,
  deal,
  holeText,
  isTopPairOrBetter,
  live,
  pickIndex,
} from "./util";

/** 对手的继续组合集：河牌圈顶对及以上（出题口径，题干里写明） */
export function continueCombos(board: readonly Card[]): HoleCards[] {
  const dead = new Set<Card>(board);
  return ALL_COMBOS.filter((h) => live(h, dead) && isTopPairOrBetter(h, board));
}

interface BoardScenario {
  board: Card[];
  continueAll: HoleCards[];
  options: HoleCards[];
  remain: number[];
  best: number;
  gap: number;
}

function buildScenario(
  board: Card[],
  continueAll: HoleCards[],
  nOptions: number,
  rng: Rng,
): BoardScenario | null {
  const dead = new Set<Card>(board);
  const contSet = new Set(continueAll.map((h) => h.join("")));
  // 候选诈唬手牌：不与牌面冲突、自己不是继续范围的一部分（弱牌才需要诈唬）
  const pool = ALL_COMBOS.filter((h) => live(h, dead) && !contSet.has(h.join("")));
  if (pool.length < nOptions * 3) return null;
  const options: HoleCards[] = [];
  for (let i = 0; i < nOptions; i++) {
    const j = i + pickIndex(rng, pool.length - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    options.push(pool[i]!);
  }
  const remain = options.map(
    (h) => continueAll.filter((c) => c[0] !== h[0] && c[1] !== h[1] && c[0] !== h[1] && c[1] !== h[0]).length,
  );
  const sorted = remain.slice().sort((a, b) => a - b);
  const best = remain.indexOf(sorted[0]!);
  return { board, continueAll, options, remain, best, gap: sorted[1]! - sorted[0]! };
}

export function genBlockers(difficulty: Difficulty, rng: Rng): Drill {
  const nOptions = difficulty === "hard" ? 4 : 3;
  const want = (gap: number): boolean =>
    difficulty === "easy" ? gap >= 8 : difficulty === "medium" ? gap >= 4 && gap <= 7 : gap >= 1 && gap <= 3;

  let s: BoardScenario | null = null;
  for (let attempt = 0; attempt < 150 && !s; attempt++) {
    const board = deal(rng, 5);
    const cont = continueCombos(board);
    if (cont.length < 30) continue;
    const cand = buildScenario(board, cont, nOptions, rng);
    // 最优必须唯一且差距落在难度区间
    if (cand && want(cand.gap) && cand.remain.filter((x) => x === cand.remain[cand.best]!).length === 1) {
      s = cand;
    }
  }
  if (!s) {
    // 兜底：放宽差距要求，仍保证最优唯一
    while (!s) {
      const board = deal(rng, 5);
      const cont = continueCombos(board);
      if (cont.length < 30) continue;
      const cand = buildScenario(board, cont, nOptions, rng);
      if (cand && cand.remain.filter((x) => x === cand.remain[cand.best]!).length === 1) {
        s = cand;
      }
    }
  }

  const blocked = s.remain.map((r) => s!.continueAll.length - r);
  const bestBlocked = blocked[s.best]!;
  const explanation = tr(
    `Villain continues with ${s.continueAll.length} combos. ` +
      `${holeText(s.options[s.best]!)} blocks ${bestBlocked} of them (${s.remain[s.best]!} left), making it the strongest bluff candidate: ` +
      `it removes the most continuing hands so your bluff gets through more often.`,
    `对手继续范围共 ${s.continueAll.length} 个组合。` +
      `「${holeText(s.options[s.best]!)}」挡掉 ${bestBlocked} 个（剩 ${s.remain[s.best]!} 个），是阻断最好的诈唬牌：` +
      `它同时压掉对手手里的强牌组合，让诈唬更容易通过。`,
  );

  return {
    kind: "blockers",
    difficulty,
    prompt: tr(
      `River board **${cardsText(s.board)}**, pot 100. Villain check-called down and continues with **top pair or better**, folding everything weaker. ` +
        `You plan to bluff. Which hand blocks the most continuing combos?`,
      `河牌圈公共牌 **${cardsText(s.board)}**，底池 100。对手一路过牌-跟注，他会用**顶对及以上**的牌继续，更弱的全弃。` +
        `你决定纯诈唬。用下面哪手牌诈唬，能挡掉对手最多的继续组合？`,
    ),
    options: s.options.map(holeText),
    answerKind: "choice",
    answer: [s.best],
    meta: {
      board: s.board.join(""),
      cards: s.options.map((h) => h.join("")).join(","),
      continue: s.continueAll.length,
      remain: s.remain.join(","),
      blocked: blocked.join(","),
      explanation,
    },
  };
}
