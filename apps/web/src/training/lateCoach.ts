import type { Explanation } from "@pp/explain";
import { tr } from "../i18n";
import { isProfile } from "./exploit";
import type { TrainingSpot } from "./types";

export function lateExplanation(spot: TrainingSpot, explanation: Explanation): Explanation {
  const topic = spot.topic;
  if (!topic || isProfile(topic) || explanation.source !== "L3") return explanation;
  const lessons = {
    flush: [
      tr("A made flush blocks other flushes. Count the weaker hands that can pay.", "同花完成，先数还有多少更弱的牌能跟。"),
      tr("With just one club, you would still need another club on the river.", "如果手里只有一张梅花，河牌还要再来一张才能成花。"),
    ],
    brick: [
      tr("On a blank, check which flop calls can stand a second bet.", "转牌是砖牌，先看翻牌跟注的弱牌还能不能再跟。"),
      tr("A turn ace would change which top pairs can call again.", "如果转牌来 A，原来的顶对就要重新评估跟注价值。"),
    ],
    paired: [
      tr("When the board pairs, some flop calls turn into trips.", "公对出现，翻牌跟注的一部分对子升成了三条。"),
      tr("On a blank, fewer strong hands could raise your second barrel.", "如果转牌是砖牌，对方能加注第二枪的强牌会更少。"),
    ],
    barrel: [
      tr("Before barreling, count worse calls and better folds.", "打第二枪前，先数更弱的跟注和更强的弃牌。"),
      tr("If draws stop folding, shift more of your bets toward value.", "如果对手听牌都跟，第二枪要多留给价值牌。"),
    ],
    delayed: [
      tr("After two flop checks, reassess who gained from the turn before a delayed c-bet.", "翻牌双方过牌，先看转牌帮了谁，再决定是否延迟持续下注。"),
      tr("A flop bet and call would have filtered out many weak hands.", "如果翻牌下注被跟，很多弱牌早已被筛掉。"),
    ],
    thin: [
      tr("For thin value, name the weaker pairs that would call.", "薄价值先问，哪些更弱的对子愿意跟？"),
      tr("If only stronger pairs call, take the free showdown.", "如果只有更强的对子会跟，过牌摊牌更好。"),
    ],
    catch: [
      tr("Against a polarized shove, compare the bluff share with the price of a call.", "面对极化全下，比较诈唬占比和跟注所需胜率。"),
      tr("If the opponent jams only for value, let the bluff-catcher go.", "如果对手只用价值牌全下，抓诈牌就该弃。"),
    ],
    blocker: [
      tr("The ace of clubs blocks nut flushes. Weigh that against your showdown value.", "梅花 A 阻断坚果同花，诈唬前还要权衡摊牌价值。"),
      tr("Without the ace of clubs, more nut flushes could call a bluff.", "如果没有梅花 A，对手就有更多坚果同花能接住诈唬。"),
    ],
  } as const;
  const [idea, change] = lessons[topic];
  let reason = explanation.reason;
  let chain = [...explanation.chain];
  if (topic === "catch" && spot.obs.legal) {
    // 跟踪范围的摊牌胜率和求解树中的全下范围可能不同。用同一棵树的跟弃 EV 结算。
    const call = spot.obs.legal.callAmount;
    const need = (100 * call / (spot.obs.pot + call)).toFixed(1);
    reason = tr(
      `If you beat only bluffs, you need ${need}% bluffs in the shove range to break even.`,
      `如果只能赢诈唬，对手全下时至少要有 ${need}% 的诈唬，跟注才保本。`,
    );
    chain = chain.filter((step) => step.id !== "fb.equity" && step.id !== "fb.verdict");
  }
  const entries = explanation.freqBar.flatMap(({ label, evBb }) =>
    evBb === null ? [] : [`${label} ${evBb.toFixed(2)} bb`]);
  if (entries.length && !chain.some((step) => step.detail?.kind === "ledger")) {
    chain.push({ id: "action-ev", text: [{ t: "text", text: [tr("EV ledger", "EV 账本"), ...entries].join(" · ") }] });
  }
  return { ...explanation, reason, chain, mantra: { id: topic, text: idea }, counterfactual: [{ t: "text", text: change }] };
}
