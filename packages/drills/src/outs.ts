// 数 outs 题：给手牌 + 公共牌 + 对手亮出的牌，数「干净 outs」。
// 答案用评估器枚举：每张没见过的牌发出来后 hero 是否严格领先；
// 能提升自己牌型但仍然落后的记为脏 outs（不发问但要排除）。
import { evaluate, type Card, type Rng } from "@pp/evaluator";
import { tr } from "@pp/i18n";
import type { Difficulty, Drill } from "./types";
import { cardsText, deal, enumerateOuts, holeText } from "./util";

interface Scenario {
  hero: [Card, Card];
  villain: [Card, Card];
  board: Card[];
  outs: number;
  dirty: number;
  live: number;
}

function sample(rng: Rng, boardN: number, keep: (s: Scenario) => boolean): Scenario | null {
  const cs = deal(rng, 2 + 2 + boardN);
  const hero: [Card, Card] = [cs[0]!, cs[1]!];
  const villain: [Card, Card] = [cs[2]!, cs[3]!];
  const board = cs.slice(4);
  // hero 必须当前落后（否则不是「反超」局面）
  if (evaluate([...hero, ...board]) >= evaluate([...villain, ...board])) return null;
  const { outs, dirty, live } = enumerateOuts(hero, villain, board);
  const s: Scenario = { hero, villain, board, outs: outs.length, dirty: dirty.length, live };
  return keep(s) ? s : null;
}

const streetLabel = (boardN: number) =>
  boardN === 3 ? tr("Flop", "翻牌圈") : tr("Turn", "转牌圈");

export function genOuts(difficulty: Difficulty, rng: Rng): Drill {
  // easy：转牌圈干净听牌（4–10 outs，无脏 outs）；
  // medium：转牌圈且带脏 outs（专门练「排除」）；
  // hard：翻牌圈任意 outs 数（下一张牌的反超机会）。
  const boardN = difficulty === "hard" ? 3 : 4;
  const keep = (s: Scenario): boolean => {
    if (s.outs < 1) return false;
    if (difficulty === "easy") return s.outs >= 4 && s.outs <= 10 && s.dirty === 0;
    if (difficulty === "medium") return s.dirty >= 1;
    return true; // hard：翻牌圈都行，但别一面倒
  };
  let s: Scenario | null = null;
  for (let attempt = 0; attempt < 400 && !s; attempt++) s = sample(rng, boardN, keep);
  for (let attempt = 0; attempt < 4000 && !s; attempt++) {
    s = sample(rng, boardN, (x) => x.outs >= 1);
  }
  if (!s) throw new Error("genOuts: cannot deal a valid scenario");

  const { outs } = enumerateOuts(s.hero, s.villain, s.board);
  const outList = outs.length <= 10 ? tr(`: ${cardsText(outs)}`, `：${cardsText(outs)}`) : "";
  const dirtyNote =
    s.dirty > 0
      ? tr(
          `${s.dirty} more card${s.dirty === 1 ? "" : "s"} improve your hand while still losing to villain — those are dirty outs and don't count. `,
          `另有 ${s.dirty} 张牌能让你成牌、但对手仍然更大，是脏 outs，不能算。`,
        )
      : "";
  const explanation = tr(
    `${s.outs} clean out${s.outs === 1 ? "" : "s"}${outList}. ${dirtyNote}With ${s.live} unseen cards left, the next card hits about ${Math.round((s.outs / s.live) * 100)}% of the time.`,
    `干净 outs 共 ${s.outs} 张${outList}。${dirtyNote}剩下 ${s.live} 张没见过的牌，下一张成牌率约 ${Math.round((s.outs / s.live) * 100)}%。`,
  );

  return {
    kind: "outs",
    difficulty,
    prompt: tr(
      `${streetLabel(s.board.length)} **${cardsText(s.board)}**. You hold **${holeText(s.hero)}** vs **${holeText(s.villain)}** (currently behind). ` +
        `How many cards give you the lead on the next street? (Enter a card count; dirty outs that still lose don't count.)`,
      `${streetLabel(s.board.length)}公共牌 **${cardsText(s.board)}**，你拿 **${holeText(s.hero)}**，` +
        `对手亮出 **${holeText(s.villain)}**（你现在落后）。数一下：还剩多少张牌能让你反超获胜？` +
        `（答张数；能帮你成牌、但对手成更大牌的「脏 outs」不算）`,
    ),
    answerKind: "number",
    answer: s.outs,
    meta: {
      board: s.board.join(""),
      hero: s.hero.join(""),
      villain: s.villain.join(""),
      outs: s.outs,
      dirty: s.dirty,
      live: s.live,
      explanation,
    },
  };
}
