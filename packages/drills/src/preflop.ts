// 翻前范围题：给位置 + 行动线 + 手牌类别，选加注/跟注/弃牌（vs-3bet 多一个全下）。
// 答案来自 @pp/strategy 翻前表；混合频率里 ≥25% 的动作都算对。
import { HAND_CLASSES, type HandClass, type Rng } from "@pp/evaluator";
import {
  getPreflopTable,
  preflopFrequencies,
  type Position6,
  type PreflopActionName,
  type PreflopSpot,
} from "@pp/strategy";
import type { Difficulty, Drill } from "./types";
import { pick, POS_CN } from "./util";

/** 频率 ≥ 0.25 的动作都判对（任务口径：混合策略不能只记一个动作） */
const MIX_THRESHOLD = 0.25;

const ORDER: Position6[] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
const RFI_POS: Position6[] = ["UTG", "HJ", "CO", "BTN", "SB"];

/** (opener, hero)：opener 行动在前的全部位置对（vs-rfi 表的存在范围） */
function earlierPairs(): [Position6, Position6][] {
  const out: [Position6, Position6][] = [];
  for (let i = 0; i < ORDER.length; i++) {
    for (let j = i + 1; j < ORDER.length; j++) out.push([ORDER[i]!, ORDER[j]!]);
  }
  return out;
}

interface SpotPick {
  spot: PreflopSpot;
  /** 题干里的行动线描述 */
  line: string;
  /** 选项（动作中文名）与对应的表内动作名 */
  options: { label: string; action: PreflopActionName }[];
}

function spotFor(difficulty: Difficulty, rng: Rng): SpotPick {
  if (difficulty === "easy") {
    const hero = pick(rng, RFI_POS);
    return {
      spot: { kind: "rfi", hero },
      line: `全员弃牌到你，你在${POS_CN[hero]}。`,
      options: [
        { label: "加注", action: "raise" },
        { label: "跟注（溜入）", action: "call" },
        { label: "弃牌", action: "fold" },
      ],
    };
  }
  const [earlier, later] = pick(rng, earlierPairs())!;
  if (difficulty === "medium") {
    const open = getPreflopTable({ kind: "rfi", hero: earlier })?.raiseSizeBb ?? 2;
    return {
      spot: { kind: "vs-rfi", hero: later, opener: earlier },
      line: `${POS_CN[earlier]}开池到 ${open}bb，你在${POS_CN[later]}。`,
      options: [
        { label: "加注（3bet）", action: "raise" },
        { label: "跟注", action: "call" },
        { label: "弃牌", action: "fold" },
      ],
    };
  }
  const open = getPreflopTable({ kind: "rfi", hero: earlier })?.raiseSizeBb ?? 2;
  const threeBet =
    getPreflopTable({ kind: "vs-rfi", hero: later, opener: earlier })?.raiseSizeBb ?? 8;
  return {
    spot: { kind: "vs-3bet", hero: earlier, threeBettor: later },
    line: `你在${POS_CN[earlier]}开池到 ${open}bb，${POS_CN[later]}3bet 到 ${threeBet}bb。`,
    options: [
      { label: "加注（4bet）", action: "raise" },
      { label: "全下", action: "allin" },
      { label: "跟注", action: "call" },
      { label: "弃牌", action: "fold" },
    ],
  };
}

function spotKey(s: PreflopSpot): string {
  switch (s.kind) {
    case "rfi": return `rfi|${s.hero}`;
    case "vs-rfi": return `vs-rfi|${s.hero}|${s.opener}`;
    case "vs-3bet": return `vs-3bet|${s.hero}|${s.threeBettor}`;
    case "vs-4bet": return `vs-4bet|${s.hero}|${s.fourBettor}`;
    case "vs-5bet": return `vs-5bet|${s.hero}|${s.fiveBettor}`;
  }
}

export function genPreflop(difficulty: Difficulty, rng: Rng): Drill {
  const { spot, line, options } = spotFor(difficulty, rng);
  const hand = pick(rng, HAND_CLASSES) as HandClass;
  const freqs = preflopFrequencies(spot, hand);

  const accepted: number[] = [];
  const freqParts: string[] = [];
  options.forEach((o, i) => {
    const f = freqs[o.action] ?? 0;
    if (f >= MIX_THRESHOLD) accepted.push(i);
    if (f > 0) freqParts.push(`${o.label} ${Math.round(f * 100)}%`);
  });
  // 兜底：表里全是低频率动作时取最大者（理论上不会发生：频率和为 1）
  if (accepted.length === 0) {
    let best = 0;
    options.forEach((o, i) => {
      if ((freqs[o.action] ?? 0) > (freqs[options[best]!.action] ?? 0)) best = i;
    });
    accepted.push(best);
  }

  const freqText = freqParts.length > 0 ? freqParts.join("、") : "弃牌 100%";
  const verdict =
    accepted.length > 1
      ? "混合策略——频率 ≥25% 的动作都算对"
      : `应该「${options[accepted[0]!]!.label}」`;
  const explanation = `范围表给出的频率：${freqText}。${verdict}。`;

  return {
    kind: "preflop",
    difficulty,
    prompt: `6 人桌现金局，100bb 有效筹码。${line}你拿到 **${hand}**，该怎么办？`,
    options: options.map((o) => o.label),
    answerKind: "choice",
    answer: accepted,
    meta: {
      spot: spotKey(spot),
      hand,
      freqJson: JSON.stringify(freqs),
      explanation,
    },
  };
}
