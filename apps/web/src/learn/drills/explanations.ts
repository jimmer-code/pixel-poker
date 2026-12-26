// 作答后的算式 chips：每个关键数字都带「公式 + 代入」，简明模式显示自然频数。
// 数字本身全部来自题目 meta（@pp/drills）或 @pp/strategy 的公式函数，不在 UI 重算判定。
import type { Drill } from "@pp/drills";
import { mdf, outsEquityOne, polarizedBluffShare, potOdds, ruleOf24 } from "@pp/strategy";
import type { HowSpec } from "../components/How";
import { cardsText, cardText, pct, probText } from "../format";
import type { Mode } from "../types";
import { tr } from "../../i18n";

export interface ExplainChip {
  id: string;
  /** 显示文本（简明模式用自然频数） */
  text: string;
  spec: HowSpec;
}

function metaNum(drill: Drill, key: string, fallback = 0): number {
  const v = drill.meta[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function metaStr(drill: Drill, key: string): string {
  const v = drill.meta[key];
  return typeof v === "string" ? v : "";
}

export function answerText(drill: Drill): string {
  if (drill.answerKind === "choice") {
    const accepted = drill.answer as number[];
    return accepted.map((i) => drill.options?.[i] ?? String(i)).join(" / ");
  }
  const n = drill.answer as number;
  if (drill.kind === "outs") return tr(`${n} card${n === 1 ? "" : "s"}`, `${n} 张`);
  return `${n}%`;
}

/** 数值题输入框的单位。 */
export function answerUnit(drill: Drill): string {
  if (drill.kind === "outs") return tr(" cards", "张");
  return "%";
}

export function explainChips(drill: Drill, mode: Mode): ExplainChip[] {
  switch (drill.kind) {
    case "preflop":
      return preflopChips(drill, mode);
    case "outs":
      return outsChips(drill, mode);
    case "equity":
      return equityChips(drill, mode);
    case "pot-odds":
      return potOddsChips(drill, mode);
    case "mdf-bluff":
      return mdfChips(drill, mode);
    case "texture":
      return textureChips(drill, mode);
    case "blockers":
      return blockersChips(drill, mode);
  }
}

function actionLabel(action: string): string {
  switch (action) {
    case "raise": return tr("Raise", "加注");
    case "allin": return tr("All-in", "全下");
    case "call": return tr("Call", "跟注");
    case "fold": return tr("Fold", "弃牌");
    default: return action;
  }
}

function preflopChips(drill: Drill, mode: Mode): ExplainChip[] {
  let freqs: Record<string, number> = {};
  try {
    freqs = JSON.parse(metaStr(drill, "freqJson")) as Record<string, number>;
  } catch {
    freqs = {};
  }
  const spot = metaStr(drill, "spot").replace(/\|/g, " / ");
  const hand = metaStr(drill, "hand");
  return Object.entries(freqs)
    .filter(([, f]) => f > 0.0005)
    .sort((a, b) => b[1] - a[1])
    .map(([action, f]) => ({
      id: `pf-${action}`,
      text: `${actionLabel(action)} ${probText(f, mode)}`,
      spec: {
        title: tr(`${actionLabel(action)} frequency`, `${actionLabel(action)}的混合频率`),
        formula: tr(
          `Share of combos taking this action at "${spot}"`,
          `该动作在「${spot}」这个节点占全部起手牌组合的比例`,
        ),
        substitution: tr(
          `Spot: ${spot}; Hand: ${hand}; Action: ${action}`,
          `位置 / 行动线：${spot}；手牌：${hand}；动作：${action}`,
        ),
        result: pct(f),
        note: tr(
          "Range charts use mixed strategies: any action at ≥ 25% frequency is accepted.",
          "范围表给出的是混合策略：频率 ≥ 25% 的动作都算对，不是只有一个标准答案。",
        ),
        method: tr("@pp/strategy preflop range tables", "@pp/strategy 翻前范围表"),
      },
    }));
}

function outsChips(drill: Drill, mode: Mode): ExplainChip[] {
  const outs = metaNum(drill, "outs");
  const dirty = metaNum(drill, "dirty");
  const live = metaNum(drill, "live");
  const boardCount = metaStr(drill, "board").length / 2;
  const eq = outsEquityOne(outs, live);
  const chips: ExplainChip[] = [
    {
      id: "outs",
      text: tr(`${outs} clean outs`, `${outs} 张干净 outs`),
      spec: {
        title: tr("Clean outs", "干净 outs"),
        formula: tr(
          "Test each unseen card; count it as a clean out only if it puts you strictly ahead of villain",
          "逐张试发所有没见过的牌；发出后你的牌严格大于对手，才算 1 张干净 out",
        ),
        substitution: tr(
          `${4 + boardCount} cards seen (2 hero + 2 villain + ${boardCount} board); check all ${live} remaining cards`,
          `已见 ${4 + boardCount} 张（手牌 2 + 对手 2 + 公共牌 ${boardCount}），剩下 ${live} 张逐张比较`,
        ),
        result: tr(`${outs} cards`, `${outs} 张`),
        note: tr(
          "Cards that improve your hand while still losing to villain are dirty outs and don't count.",
          "能让你成牌、但对手仍然更大的牌是脏 outs，不能算。",
        ),
        method: tr("@pp/evaluator hand evaluation (exhaustive)", "@pp/evaluator 的牌力比较（逐张枚举）"),
      },
    },
    {
      id: "live",
      text: tr(`${live} unseen cards`, `${live} 张没见过的牌`),
      spec: {
        title: tr("Unseen cards remaining", "还剩多少张牌"),
        formula: tr("52 − cards already seen", "52 − 已经看见的牌"),
        substitution: tr(
          `52 − (2 hero + 2 villain + ${boardCount} board) = ${live}`,
          `52 − (2 张手牌 + 2 张对手牌 + ${boardCount} 张公共牌) = ${live}`,
        ),
        result: tr(`${live} cards`, `${live} 张`),
        method: tr("Standard 52-card deck", "一副 52 张"),
      },
    },
    {
      id: "outs-eq",
      text: tr(`Next-card hit rate ${probText(eq, mode)}`, `下一张成牌率 ${probText(eq, mode)}`),
      spec: {
        title: tr("Chance to overtake on the next card", "下一张牌的反超概率"),
        formula: tr("clean outs ÷ unseen cards", "干净 outs ÷ 没见过的牌"),
        substitution: `${outs} ÷ ${live}`,
        result: pct(eq),
        note: tr(
          "Single-card chance only; with two cards to come (flop all-in), use 1 − C(live − outs, 2) / C(live, 2).",
          "只算下一张牌；如果还能看到两张（翻牌圈全下），要用 1 − C(剩−outs,2)/C(剩,2)。",
        ),
        method: "@pp/strategy outsEquityOne",
      },
    },
  ];
  if (dirty > 0) {
    chips.push({
      id: "dirty",
      text: tr(`${dirty} dirty outs (excluded)`, `${dirty} 张脏 outs（不算）`),
      spec: {
        title: tr("Dirty outs", "脏 outs"),
        formula: tr(
          "Cards that upgrade your hand category while still leaving villain ahead",
          "发出后你能成牌、但对手的牌仍然更大",
        ),
        substitution: tr(
          "Checked card by card: improved your hand, yet still lost to villain",
          "逐张比较：提升了自己的牌型，却仍然输给对手",
        ),
        result: tr(`${dirty} cards`, `${dirty} 张`),
        note: tr(
          "For example, completing your flush while pairing the board and giving villain a full house.",
          "例如你成同花，但牌面成对，对手可能是葫芦。",
        ),
        method: tr("@pp/evaluator hand evaluation", "@pp/evaluator 的牌力比较"),
      },
    });
  }
  return chips;
}

function equityChips(drill: Drill, mode: Mode): ExplainChip[] {
  const outs = metaNum(drill, "outs");
  const exact = metaNum(drill, "exact");
  const estimate = metaNum(drill, "estimate");
  const factor = metaStr(drill, "board").length === 6 ? 4 : 2;
  const rule = ruleOf24(outs, factor);
  const boardText = cardsText(metaStr(drill, "board").match(/.{2}/g) ?? []);
  const heroText = cardsText(metaStr(drill, "hero").match(/.{2}/g) ?? []);
  const villainText = cardsText(metaStr(drill, "villain").match(/.{2}/g) ?? []);
  return [
    {
      id: "eq-outs",
      text: tr(`${outs} clean outs`, `${outs} 张干净 outs`),
      spec: {
        title: tr("Count outs first", "先数 outs"),
        formula: tr(
          "Test each unseen card; count it only when it puts you strictly ahead",
          "逐张试发没见过的牌，发出后严格领先才算",
        ),
        substitution: tr(`Board ${boardText}, hero ${heroText}`, `公共牌 ${boardText}，手牌 ${heroText}`),
        result: tr(`${outs} cards`, `${outs} 张`),
        method: tr("@pp/evaluator hand evaluation", "@pp/evaluator 的牌力比较"),
      },
    },
    {
      id: "eq-estimate",
      text: tr(`Rule of 2/4: ${probText(estimate, mode)}`, `2/4 法则估 ${probText(estimate, mode)}`),
      spec: {
        title: tr("Rule of 2 and 4", "2/4 法则"),
        formula: `outs × ${factor} ÷ 100`,
        substitution: `${outs} × ${factor} ÷ 100`,
        result: pct(rule),
        note:
          factor === 4
            ? tr(
                "Two cards to come on the flop, so ×4; with many outs, ×4 overestimates so discount it slightly.",
                "翻牌圈还能看两张牌，所以 ×4；outs 很多时 ×4 会高估，往下打折更准。",
              )
            : tr("One card to come on the turn, so ×2.", "只看下一张牌，所以 ×2。"),
        method: "@pp/strategy ruleOf24",
      },
    },
    {
      id: "eq-exact",
      text: tr(`Exact equity ${probText(exact, mode)}`, `精确胜率 ${probText(exact, mode)}`),
      spec: {
        title: tr("Exact equity", "精确胜率"),
        formula: tr(
          "Enumerate all remaining board runouts and count your win share",
          "枚举剩下所有可能的公共牌，逐种比牌后统计赢的比例",
        ),
        substitution: tr(
          `${heroText} vs ${villainText} on ${boardText}`,
          `手牌 ${heroText} vs 对手 ${villainText}，公共牌 ${boardText}`,
        ),
        result: pct(exact),
        note: tr(
          `Tolerance ±5 points; your estimate ${probText(estimate, mode)} differs from exact by ${pct(Math.abs(estimate - exact))}.`,
          `判分容差 ±5 个百分点；你的估算 ${probText(estimate, mode)} 与精确值差 ${pct(Math.abs(estimate - exact))}。`,
        ),
        method: tr("@pp/evaluator equityExact (exhaustive)", "@pp/evaluator equityExact（穷举）"),
      },
    },
  ];
}

function potOddsChips(drill: Drill, mode: Mode): ExplainChip[] {
  const p = metaNum(drill, "p");
  const b = metaNum(drill, "b");
  const need = potOdds(p, b);
  return [
    {
      id: "po-p",
      text: tr(`Pot ${p}`, `底池 ${p}`),
      spec: {
        title: tr("Pot", "底池"),
        formula: tr("Pot size before the bet", "题干给出的下注前底池"),
        substitution: `p = ${p}`,
        result: `${p}`,
        method: tr("Given parameter", "题目参数"),
      },
    },
    {
      id: "po-b",
      text: tr(`Bet ${b}`, `对手下注 ${b}`),
      spec: {
        title: tr("Opponent bet", "对手下注"),
        formula: tr("Bet size faced", "题干给出的下注额"),
        substitution: `b = ${b}`,
        result: `${b}`,
        method: tr("Given parameter", "题目参数"),
      },
    },
    {
      id: "po-need",
      text: tr(`${probText(need, mode)} needed`, `${probText(need, mode)} 所需胜率`),
      spec: {
        title: tr("Pot odds (required equity)", "底池赔率（所需胜率）"),
        formula: "b ÷ (p + 2b)",
        substitution: `${b} ÷ (${p} + 2 × ${b}) = ${b} ÷ ${p + 2 * b}`,
        result: pct(need),
        note: tr(
          `Win ~${(need * 10).toFixed(1)} in 10 to break even; 2b in the denominator counts both the bet and your call.`,
          `10 次里赢约 ${(need * 10).toFixed(1)} 次才不亏；分母是 2b，因为对手和你各放了一份 b。`,
        ),
        method: "@pp/strategy potOdds",
      },
    },
  ];
}

function mdfChips(drill: Drill, mode: Mode): ExplainChip[] {
  const p = metaNum(drill, "p");
  const b = metaNum(drill, "b");
  const ask = metaStr(drill, "ask");
  const v = ask === "mdf" ? mdf(p, b) : polarizedBluffShare(p, b);
  return [
    {
      id: "mdf-answer",
      text: `${probText(v, mode)} ${ask === "mdf" ? "MDF" : tr("bluff share", "诈唬占比")}`,
      spec:
        ask === "mdf"
          ? {
              title: tr("Minimum defense frequency (MDF)", "最小防守频率（MDF）"),
              formula: "p ÷ (p + b)",
              substitution: `${p} ÷ (${p} + ${b}) = ${p} ÷ ${p + b}`,
              result: pct(v),
              note: tr(
                "Continue with at least this share of your range (call or raise), or villain profits by bluffing any two cards.",
                "你的范围至少要用这么多继续（跟注或加注），否则对手拿空气下注就能立刻获得正 EV。",
              ),
              method: "@pp/strategy mdf",
            }
          : {
              title: tr("Bluff share of a polarized bet", "极化下注范围里的诈唬占比"),
              formula: "b ÷ (p + 2b)",
              substitution: `${b} ÷ (${p} + 2 × ${b}) = ${b} ÷ ${p + 2 * b}`,
              result: pct(v),
              note: tr(
                "The bluff share that makes villain indifferent to bluff-catching matches the pot odds equity required to call.",
                "让对手的抓诈不赚不亏的诈唬比例，正好等于对手跟注所需的胜率。",
              ),
              method: "@pp/strategy polarizedBluffShare",
            },
    },
    {
      id: "mdf-p",
      text: tr(`Pot ${p} / Bet ${b}`, `底池 ${p} / 下注 ${b}`),
      spec: {
        title: tr("Pot & bet", "底池与下注"),
        formula: tr("Integer chip amounts from the prompt", "题干给出的整数筹码"),
        substitution: `p = ${p}, b = ${b}`,
        result: tr(`Pot ${p}, Bet ${b}`, `底池 ${p}，下注 ${b}`),
        method: tr("Given parameter", "题目参数"),
      },
    },
  ];
}

function textureChips(drill: Drill, mode: Mode): ExplainChip[] {
  const eqBtn = metaNum(drill, "eqBtn");
  const eqBb = metaNum(drill, "eqBb");
  const nutBtn = metaNum(drill, "nutBtn");
  const nutBb = metaNum(drill, "nutBb");
  const board = metaStr(drill, "board");
  const boardText = cardsText(board.match(/.{2}/g) ?? []);
  return [
    {
      id: "tx-eq",
      text: tr(
        `Range equity BTN ${probText(eqBtn, mode)} / BB ${probText(eqBb, mode)}`,
        `范围权益 BTN ${probText(eqBtn, mode)} / BB ${probText(eqBb, mode)}`,
      ),
      spec: {
        title: tr("Range vs range equity", "范围对范围权益"),
        formula: tr(
          "Sample both preflop ranges over 2,500 Monte Carlo iterations",
          "双方按翻前范围抽牌，蒙特卡洛跑 2500 次取平均",
        ),
        substitution: tr(
          `BTN RFI vs BB defend; board ${boardText}`,
          `BTN RFI 范围 vs BB 防守范围；牌面 ${boardText}`,
        ),
        result: `BTN ${pct(eqBtn)}, BB ${pct(eqBb)}`,
        note: tr(
          `Higher equity gives range advantage (${eqBtn > eqBb ? "BTN" : "BB"}).`,
          `权益高的一方有范围优势（${eqBtn > eqBb ? "BTN" : "BB"}）。`,
        ),
        method: tr("@pp/evaluator rangeVsRange (2,500 seeded trials)", "@pp/evaluator rangeVsRange（固定种子 2500 次）"),
      },
    },
    {
      id: "tx-nut",
      text: tr(
        `Two pair+ BTN ${probText(nutBtn, mode)} / BB ${probText(nutBb, mode)}`,
        `两对及以上 BTN ${probText(nutBtn, mode)} / BB ${probText(nutBb, mode)}`,
      ),
      spec: {
        title: tr("Nut advantage (two pair+ share)", "坚果优势（两对及以上占比）"),
        formula: tr(
          "Enumerate each range combo and compute weighted share making two pair or better",
          "枚举范围内每个组合，统计成牌达到两对及以上的权重占比",
        ),
        substitution: tr(
          `BTN ${pct(nutBtn)}, BB ${pct(nutBb)}; board ${boardText}`,
          `BTN 范围 ${pct(nutBtn)}，BB 范围 ${pct(nutBb)}；牌面 ${boardText}`,
        ),
        result: `BTN ${pct(nutBtn)}, BB ${pct(nutBb)}`,
        note: tr(
          `Higher two pair+ share gives nut advantage (${nutBtn > nutBb ? "BTN" : "BB"}).`,
          `两对及以上占比高的一方有坚果优势（${nutBtn > nutBb ? "BTN" : "BB"}）。`,
        ),
        method: tr("@pp/drills tierShare (exhaustive)", "@pp/drills tierShare（枚举）"),
      },
    },
  ];
}

function blockersChips(drill: Drill, mode: Mode): ExplainChip[] {
  const total = metaNum(drill, "continue");
  const cards = metaStr(drill, "cards").split(",").filter(Boolean);
  const remain = metaStr(drill, "remain").split(",").map(Number);
  const blocked = metaStr(drill, "blocked").split(",").map(Number);
  const boardText = cardsText(metaStr(drill, "board").match(/.{2}/g) ?? []);
  const chips: ExplainChip[] = [
    {
      id: "bl-total",
      text: tr(`Villain continues ${total} combos`, `对手继续范围 ${total} 个组合`),
      spec: {
        title: tr("Villain's continuing combos", "对手的继续组合"),
        formula: tr(
          "Enumerate all combos making two pair+ or exact top pair on the river",
          "枚举所有起手牌组合：河牌成两对及以上，或恰好一张底牌配牌面最大点（顶对）",
        ),
        substitution: tr(
          `Board ${boardText}, excluding combos blocked by the board`,
          `牌面 ${boardText}，排除与牌面冲突的组合`,
        ),
        result: tr(`${total} combos`, `${total} 个`),
        method: tr("@pp/drills continueCombos (exhaustive)", "@pp/drills continueCombos（枚举）"),
      },
    },
  ];
  cards.forEach((hole, i) => {
    const b = blocked[i];
    const r = remain[i];
    if (b === undefined || r === undefined) return;
    chips.push({
      id: `bl-${i}`,
      text: tr(
        `${cardText(hole.slice(0, 2))}${cardText(hole.slice(2, 4))} blocks ${b}`,
        `${cardText(hole.slice(0, 2))}${cardText(hole.slice(2, 4))} 挡掉 ${b} 个`,
      ),
      spec: {
        title: tr("Combos blocked by this hand", "这手牌挡掉多少继续组合"),
        formula: tr(
          "total continuing combos − remaining combos after removing this hand",
          "对手继续组合总数 − 拿这手牌后剩余的组合数",
        ),
        substitution: `${total} − ${r} = ${b}`,
        result: tr(`${b} (${r} left)`, `${b} 个（剩 ${r} 个）`),
        note:
          mode === "simple"
            ? tr(
                "Blocking more combos makes villain fold more often, so your bluff works more frequently.",
                "挡掉得越多，对手越可能弃牌，诈唬越容易成功。",
              )
            : tr(
                "Blocking more continuing combos narrows villain's call range and raises your bluff's fold equity.",
                "挡掉的组合越多，对手继续范围越窄，诈唬的弃牌收益越高。",
              ),
        method: tr("@pp/drills continueCombos + combo enumeration", "@pp/drills continueCombos + 组合枚举"),
      },
    });
  });
  return chips;
}
