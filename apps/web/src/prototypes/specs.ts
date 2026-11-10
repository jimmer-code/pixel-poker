// "怎么算出来的" 弹窗内容。公式统一来自 @pp/strategy，代入当前局面的数字。
import { evCall, outsEquityOne, potOdds, ruleOf24 } from "@pp/strategy";
import { chips, chipsSigned } from "./format";
import type { HowSpec } from "./components/How";

export function specPotOdds(pot: number, bet: number): HowSpec {
  const value = potOdds(pot, bet);
  return {
    title: "底池赔率（跟注需要的胜率）",
    formula: "需要的胜率 = b ÷ (p + 2b)",
    substitution: `${bet} ÷ (${pot} + 2×${bet}) = ${bet} ÷ ${pot + 2 * bet} = ${(value * 100).toFixed(1)}%`,
    result: `10 次里赢 ${(value * 10).toFixed(1)} 次就不亏`,
    note: "p 是下注前的底池，b 是对手这次下注。分母里的 2b 是「对手的一份 + 你的一份」。",
    method: "@pp/strategy potOdds()。PLAN 附录 A 第一行。",
  };
}

export function specOutsEquity(outs: number, unseen: number): HowSpec {
  const value = outsEquityOne(outs, unseen);
  return {
    title: "outs 胜率（只看下一张牌）",
    formula: "胜率 = outs ÷ 剩余没见过的牌",
    substitution: `${outs} ÷ ${unseen} = ${(value * 100).toFixed(1)}%`,
    result: `10 次里约 ${(value * 10).toFixed(1)} 次成牌`,
    note: "转牌圈公共牌 4 张、底牌 2 张，52 − 6 = 46 张没见过。",
    method: "@pp/strategy outsEquityOne()，与 @pp/evaluator 的精确枚举口径一致。",
  };
}

export function specOutsCount(outs: number, flush: number, straight: number, dirty: number): HowSpec {
  return {
    title: `outs = ${outs} 张`,
    formula: "同花 outs + 顺子 outs（去重）",
    substitution: `${flush}（方块）+ ${straight}（J、7）= ${flush + straight} 张，其中 ${dirty} 张是脏 outs`,
    result: "15 张里 Q♦、6♦ 会让牌面成对，对手可能成葫芦",
    note: "脏 outs 仍然算进 outs，但实际胜率会略低。",
    method: "牌面 K♦8♦ | T♦9♦6♥Q♣：4 张方块已见，剩 9 张方块；J、7 各 3 张非方块。",
  };
}

export function specEvCall(equity: number, potWon: number, call: number): HowSpec {
  const ev = evCall(equity, potWon, call);
  return {
    title: "跟注的 EV（单街账本）",
    formula: "EV = 胜率 × 赢到的钱 −（1 − 胜率）× 输掉的钱",
    substitution: `${(equity * 100).toFixed(1)}% × ${potWon} − ${((1 - equity) * 100).toFixed(1)}% × ${call} = ${chipsSigned(ev)}`,
    result: `平均每次 ${chipsSigned(ev)} 筹码（1 bb = 20 筹码）`,
    note: "只算河牌这一张：赢了拿回对手的 150 + 原来的 200，输了只输跟注的 150。",
    method: "@pp/strategy evCall()，PLAN 附录 A。弃牌的 EV 恒为 0。",
  };
}

export function specRuleOf24(outs: number): HowSpec {
  const v = ruleOf24(outs, 2);
  return {
    title: "2/4 法则（速算）",
    formula: "只看下一张：outs × 2%",
    substitution: `${outs} × 2% = ${(v * 100).toFixed(0)}%`,
    result: "用来在牌桌上快速估算，不是精确值",
    note: "精确值是 32.6%，速算低估 2.6 个百分点；outs 越多误差越大。",
    method: "@pp/strategy ruleOf24(outs, 2)。",
  };
}

export function specSolverEv(
  label: string,
  ev: number,
  meta: { iterations: number; exploitabilityPct: number; tree: string; ranges: string },
): HowSpec {
  return {
    title: `${label}的求解器 EV`,
    formula: "EV = 在纳什均衡策略下这个动作的期望收益（筹码）",
    substitution: `求解器迭代 ${meta.iterations} 次，可剥削度 ${meta.exploitabilityPct.toFixed(2)}% 底池 · ${meta.tree}`,
    result: `${chipsSigned(ev)} 筹码`,
    note: `范围：${meta.ranges}`,
    method: "@pp/solver 的 WASM solve()（postflop-solver 内核），浏览器不实时求解，结果预生成进 fixtures。",
  };
}

export function specFreq(label: string, value: number, source: string): HowSpec {
  return {
    title: `${label}的频率`,
    formula: "频率 = 该动作在求解器/范围表里的占比",
    substitution: source,
    result: `${(value * 100).toFixed(1)}%`,
    note: "0.1% 以下的频率可能来自求解器未完全收敛的残差。",
    method: source,
  };
}

export function specEquityVsRange(value: number, label: string, method: string): HowSpec {
  return {
    title: label,
    formula: "胜率 = 赢 + 平局/2（对对手范围里的每个组合逐一枚举）",
    substitution: `结果 ${(value * 100).toFixed(1)}%`,
    result: "对手拿什么牌未知，所以对整段范围取加权平均",
    note: "这不是「完成听牌的概率」，而是「摊牌时赢的概率」。",
    method,
  };
}

export function specCombos(label: string, combos: number, note: string): HowSpec {
  return {
    title: `${label}的组合数`,
    formula: "对子 6 组；同花 4 组；不同花 12 组；再减去被公共牌挡住的组合",
    substitution: `${combos} 组`,
    result: "组合数决定这个动作在整体范围里的权重",
    note,
    method: "@pp/evaluator combosOf() + 牌面阻断。",
  };
}

export function specArithmetic(title: string, formula: string, substitution: string, result: string): HowSpec {
  return { title, formula, substitution, result };
}

export function specPot(pot: number, note: string): HowSpec {
  return {
    title: `底池 ${chips(pot)}`,
    formula: "底池 = 之前所有人放进底池的筹码",
    substitution: note,
    result: `${chips(pot)} 筹码`,
    note: "金额全部是整数筹码，1 bb = 20。",
    method: "固定局面设定（PLAN 6.5.4 示例牌）。",
  };
}
