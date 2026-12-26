// 底池赔率题与 MDF/诈唬比题：给底池和下注尺度，算所需胜率 / MDF / 极化诈唬占比。
// 数值题，答案为百分数，±1 个百分点算对。
import type { Rng } from "@pp/evaluator";
import { tr } from "@pp/i18n";
import { mdf, polarizedBluffShare, potOdds } from "@pp/strategy";
import type { Difficulty, Drill } from "./types";
import { pick, pickIndex, pct } from "./util";

/** 按难度生成 (pot, bet)。easy 用整齐分数，hard 用任意整数。 */
function sizing(difficulty: Difficulty, rng: Rng): { p: number; b: number } {
  if (difficulty === "easy") {
    const p = pick(rng, [100, 200]);
    return { p, b: p * pick(rng, [0.5, 1]) };
  }
  if (difficulty === "medium") {
    const p = pick(rng, [120, 150, 200, 300]);
    return { p, b: Math.round(p * pick(rng, [1 / 3, 2 / 3, 3 / 4, 1.5])) };
  }
  const p = 40 + pickIndex(rng, 361); // 40–400
  const b = 20 + pickIndex(rng, Math.max(1, Math.round(2 * p) - 19)); // 20–2p
  return { p, b };
}

export function genPotOdds(difficulty: Difficulty, rng: Rng): Drill {
  const { p, b } = sizing(difficulty, rng);
  const need = potOdds(p, b);
  const explanation = tr(
    `Required equity = call ÷ final pot = ${b} ÷ (${p} + 2×${b}) = ${pct(need)}. ` +
      `You need to win about ${(need * 10).toFixed(1)} out of 10 times to break even.`,
    `所需胜率 = 跟注 ÷ 跟注后总底池 = ${b} ÷ (${p} + 2×${b}) = ${pct(need)}，` +
      `10 次里约赢 ${(need * 10).toFixed(1)} 次才不亏。`,
  );

  return {
    kind: "pot-odds",
    difficulty,
    prompt: tr(
      `Pot is ${p}, opponent bets ${b}. What minimum equity do you need to call profitably? (Enter a %, e.g. 25; ±1 point counts.)`,
      `底池 ${p}，对手下注 ${b}。你跟注至少需要多少胜率才不亏？（答百分数，如 25；±1 个百分点算对）`,
    ),
    answerKind: "number",
    answer: Math.round(need * 1000) / 10,
    meta: { p, b, need, explanation },
  };
}

export function genMdfBluff(difficulty: Difficulty, rng: Rng): Drill {
  const { p, b } = sizing(difficulty, rng);
  const askMdf = rng.next() < 0.5;
  if (askMdf) {
    const v = mdf(p, b);
    const explanation = tr(
      `MDF = pot ÷ (pot + bet) = ${p} ÷ ${p + b} = ${pct(v)}. ` +
        `Continue with at least this share of your range or villain profits by bluffing any two cards.`,
      `MDF = 底池 ÷（底池 + 下注）= ${p} ÷ ${p + b} = ${pct(v)}，` +
        `你的范围至少要用这么多继续，否则对手拿空气下注就赚。`,
    );
    return {
      kind: "mdf-bluff",
      difficulty,
      prompt: tr(
        `Pot is ${p}, opponent bets ${b}. What is your MDF (minimum defense frequency)? (Enter a %; ±1 point counts.)`,
        `底池 ${p}，对手下注 ${b}。你的 MDF（最小防守频率）是多少？（答百分数；±1 个百分点算对）`,
      ),
      answerKind: "number",
      answer: Math.round(v * 1000) / 10,
      meta: { p, b, ask: "mdf", answer: v, explanation },
    };
  }
  const v = polarizedBluffShare(p, b);
  const explanation = tr(
    `Bluff share of a polarized bet = bet ÷ (pot + 2×bet) = ${b} ÷ ${p + 2 * b} = ${pct(v)} — ` +
      `the exact equity villain's bluff-catcher needs to call.`,
    `极化下注的诈唬占比 = 下注 ÷（底池 + 2×下注）= ${b} ÷ ${p + 2 * b} = ${pct(v)}，` +
      `正好是对手跟注需要的抓诈胜率。`,
  );
  return {
    kind: "mdf-bluff",
    difficulty,
    prompt: tr(
      `River pot is ${p}. You bet ${b} polarized (nuts or air). ` +
        `What share of your betting range should be bluffs to make villain indifferent to bluff-catching? (Enter a %; ±1 point counts.)`,
      `河牌圈底池 ${p}，你极化下注 ${b}（要么稳赢、要么纯诈唬）。` +
        `要让对手的抓诈不赚不亏，你的下注范围里诈唬应占多少？（答百分数；±1 个百分点算对）`,
    ),
    answerKind: "number",
    answer: Math.round(v * 1000) / 10,
    meta: { p, b, ask: "bluff", answer: v, explanation },
  };
}
