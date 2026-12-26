// 估胜率题：给手牌 + 公共牌 + 对手亮出的牌，用 2/4 法则估胜率。
// 精确值由 equityExact 算出（判分和讲解都用它），玩家估算误差 ±5 个百分点算对。
import { equityExact, evaluate, type Card, type Rng } from "@pp/evaluator";
import { tr } from "@pp/i18n";
import type { Difficulty, Drill } from "./types";
import { cardsText, deal, enumerateOuts, holeText, pct } from "./util";

interface Scenario {
  hero: [Card, Card];
  villain: [Card, Card];
  board: Card[];
  outs: number;
  exact: number;
}

function sample(rng: Rng, boardN: number, keep: (s: Scenario) => boolean): Scenario | null {
  const cs = deal(rng, 2 + 2 + boardN);
  const hero: [Card, Card] = [cs[0]!, cs[1]!];
  const villain: [Card, Card] = [cs[2]!, cs[3]!];
  const board = cs.slice(4);
  if (evaluate([...hero, ...board]) >= evaluate([...villain, ...board])) return null;
  const { outs } = enumerateOuts(hero, villain, board);
  const exact = equityExact([hero, villain], board).equity[0]!;
  const s: Scenario = { hero, villain, board, outs: outs.length, exact };
  return keep(s) ? s : null;
}

export function genEquity(difficulty: Difficulty, rng: Rng): Drill {
  // easy：转牌圈 4–9 outs（×2 估）；medium：翻牌圈 4–9 outs（×4 估）；
  // hard：翻牌圈 ≥10 outs（×4 会高估，要会「打折」）。
  const boardN = difficulty === "easy" ? 4 : 3;
  const keep = (s: Scenario): boolean => {
    if (s.exact < 0.05 || s.exact > 0.9) return false;
    if (difficulty === "hard") return s.outs >= 10;
    return s.outs >= 4 && s.outs <= 9;
  };
  let s: Scenario | null = null;
  for (let attempt = 0; attempt < 400 && !s; attempt++) s = sample(rng, boardN, keep);
  for (let attempt = 0; attempt < 4000 && !s; attempt++) {
    s = sample(rng, boardN, (x) => x.exact > 0.02 && x.exact < 0.95);
  }
  if (!s) throw new Error("genEquity: cannot deal a valid scenario");

  const factor = s.board.length === 3 ? 4 : 2;
  const estimate = (s.outs * factor) / 100;
  const explanation = tr(
    `Exact equity is ${pct(s.exact)}: ${s.outs} clean outs, ` +
      `${s.board.length === 3 ? "×4 on the flop" : "×2 on the turn"} ≈ ${Math.round(estimate * 100)}%` +
      (s.outs >= 10 && factor === 4 ? " (with many outs, ×4 overestimates — discount it slightly)" : "") +
      `. Anything within ±5 points counts.`,
    `精确胜率 ${pct(s.exact)}：干净 outs ${s.outs} 张，` +
      `${s.board.length === 3 ? "翻牌圈 ×4" : "转牌圈 ×2"} 估约 ${Math.round(estimate * 100)}%` +
      (s.outs >= 10 && factor === 4 ? "（outs 多，×4 会高估，往下打折更准）" : "") +
      `，落在 ±5 个百分点内都对。`,
  );

  return {
    kind: "equity",
    difficulty,
    prompt: tr(
      `${s.board.length === 3 ? "Flop" : "Turn"} **${cardsText(s.board)}**. ` +
        `You hold **${holeText(s.hero)}** vs **${holeText(s.villain)}** (currently behind). ` +
        `Count your outs and use the rule of 2 and 4 to estimate your equity. (Enter a %, e.g. 32; within ±5 points counts.)`,
      `${s.board.length === 3 ? "翻牌圈" : "转牌圈"}公共牌 **${cardsText(s.board)}**，` +
        `你拿 **${holeText(s.hero)}**，对手亮出 **${holeText(s.villain)}**（你现在落后）。` +
        `先数 outs，再用 2/4 法则估你的胜率。（答百分数，如 32；和精确值差 5 个百分点以内算对）`,
    ),
    answerKind: "number",
    answer: Math.round(s.exact * 1000) / 10,
    meta: {
      board: s.board.join(""),
      hero: s.hero.join(""),
      villain: s.villain.join(""),
      outs: s.outs,
      exact: s.exact,
      estimate,
      explanation,
    },
  };
}
