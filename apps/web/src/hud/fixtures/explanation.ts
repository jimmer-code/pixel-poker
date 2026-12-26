// HUD 的完整注入 fixture：只给 e2e / 原型稳定画面使用，生产运行时走 @pp/explain。
// 数字对应原型局面 A：底池 200、下注 150、K♦8♦，15 outs，30.0% 底池赔率，
// 32.6% 成牌率，跟注 94.3% / 加注 5.7%，账本净值 +130.44。
import type { DecisionReview, Explanation, NumberRef } from "@pp/explain";

const num = (
  id: string,
  value: number,
  unit: NumberRef["unit"],
  simple: string,
  pro: string,
  formula: string,
  substituted: string,
  source: string,
): NumberRef => ({
  id,
  value,
  unit,
  display: { simple, pro },
  formula,
  substituted,
  source,
});

export const FIXTURE_EXPLANATION: Explanation = {
  headline: "跟注为主，偶尔加注，别弃牌。",
  reason: "15 张 outs 让你的胜算略高于需要的胜算。",
  freqBar: [
    { action: { kind: "call", to: 150 }, kind: "call", label: "跟注 150", freq: 0.943, ev: 151.022, evBb: 1.51022 },
    { action: { kind: "raise", to: 450 }, kind: "raise", label: "加注到 450", freq: 0.057, ev: 151.519, evBb: 1.51519 },
  ],
  mixed: true,
  mantra: { id: "odds.pot-odds", text: "我的胜算 > 需要的胜算 → 可以跟" },
  chain: [
    {
      id: "pot",
      text: [
        { t: "text", text: "对手往 " },
        { t: "num", id: "pot" },
        { t: "text", text: " 的底池里下注 " },
        { t: "num", id: "bet" },
        { t: "text", text: "。" },
      ],
    },
    {
      id: "odds",
      text: [
        { t: "text", text: "你出 " },
        { t: "num", id: "call" },
        { t: "text", text: " 去争 " },
        { t: "num", id: "potAfterCall" },
        { t: "text", text: "，10 次赢 " },
        { t: "num", id: "potOdds" },
        { t: "text", text: " 次就不亏。" },
      ],
      detail: {
        kind: "ledger",
        ledger: {
          trials: 10,
          wins: 3.26,
          losses: 6.74,
          winAmount: 350,
          loseAmount: 150,
          plus: 1141,
          minus: 1011,
          net: 130.44,
          perTrial: 13.044,
          scope: "只算河牌这一张，不含后续下注。",
        },
      },
    },
    {
      id: "outs",
      text: [
        { t: "text", text: "你有 " },
        { t: "num", id: "outs" },
        { t: "text", text: " 能成牌：方块 9 张，J、7 共 6 张。" },
      ],
      detail: {
        kind: "outs",
        groups: [
          { key: "flush", label: "同花", cards: ["Ad", "Qd", "Jd", "Td", "9d", "7d", "6d", "5d", "4d"], dirty: ["Qd", "6d"] },
          { key: "straight", label: "顺子", cards: ["Jh", "Jc", "Js", "7h", "7c", "7s"], dirty: [] },
        ],
        unseen: 46,
      },
    },
    {
      id: "equity",
      text: [
        { t: "text", text: "15 张 outs 让你下一张成牌约 " },
        { t: "num", id: "equity" },
        { t: "text", text: "，比 " },
        { t: "num", id: "potOdds" },
        { t: "text", text: " 高一点，跟注不亏。" },
      ],
      verdict: true,
    },
  ],
  counterfactual: [
    { t: "text", text: "换个条件：如果没有同花听牌，只剩 " },
    { t: "num", id: "counterfactualOuts" },
    { t: "text", text: " outs，就该弃牌。" },
  ],
  numbers: {
    pot: num("pot", 200, "chips", "200", "200", "翻前投入 + 本街投入", "110 + 45 + 45 = 200", "Observation · 当前底池"),
    bet: num("bet", 150, "chips", "150", "150", "底池 × 75%", "200 × 0.75 = 150", "Observation · 对手下注"),
    call: num("call", 150, "chips", "150", "150", "跟注额", "150", "引擎合法动作"),
    potAfterCall: num("potAfterCall", 500, "chips", "500", "500", "p + 2b", "200 + 150 + 150 = 500", "@pp/strategy potAfterCall"),
    potOdds: num("potOdds", 0.3, "prob", "3 次", "30.0%", "b / (p + 2b)", "150 / (200 + 2×150) = 30.0%", "@pp/strategy potOdds"),
    outs: num("outs", 15, "count", "15 张", "15 张", "同花 outs + 顺子 outs", "9 + 6 = 15", "@pp/evaluator enumerateOuts"),
    equity: num("equity", 0.326, "prob", "约 3.3 次", "32.6%", "1 − C(46−15, 1) / C(46, 1)", "15 / 46 = 32.6%", "@pp/strategy outsEquityOne"),
    counterfactualOuts: num("counterfactualOuts", 8, "count", "8 张", "8 张", "只保留顺子 outs", "8 / 46 = 17.4%", "反事实计算"),
  },
  source: "L2",
  approx: false,
  approximations: [],
};

export const FIXTURE_DECISION_REVIEW: DecisionReview = {
  grade: "best",
  mixed: true,
  heroAction: { kind: "call", to: 150, label: "跟注 150" },
  bestLabel: "跟注 150",
  reason: [{ t: "text", text: "这是混合策略的一部分：跟注和加注都能保留长期 EV。" }],
  evLossBb: num("evLossBb", 0, "bb", "0 bb", "0.00 bb", "EV 损失 ÷ 1bb", "0 ÷ 20 = 0.00 bb", "grade() · L2 解库 EV"),
  evLossBb100: num("evLossBb100", 0, "bb100", "约 0 bb", "0.0 bb", "EV 损失 ÷ 1bb × 100", "0 ÷ 20 × 100 = 0.0 bb", "grade() · L2 解库 EV"),
  evLossPotPct: num("evLossPotPct", 0, "potPct", "约 0%", "0.0%", "EV 损失 / 底池 × 100", "0 / 200 × 100 = 0.0%", "grade() · L2 解库 EV"),
  numbers: {},
  notes: ["混合，正常：跟注是 GTO 配比中的主要动作。"],
};

export interface ExplainFixturePayload {
  explanation: Explanation;
  decisionReview: DecisionReview;
}

export const FIXTURE_EXPLAIN: ExplainFixturePayload = {
  explanation: FIXTURE_EXPLANATION,
  decisionReview: FIXTURE_DECISION_REVIEW,
};
