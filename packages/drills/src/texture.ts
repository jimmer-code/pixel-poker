// 牌面纹理题：BTN 开池 vs BB 跟注（SRP）的翻牌，判断谁有范围优势、谁有坚果优势。
// 判断规则（写清楚）：
//   范围优势 = rangeVsRange 实算的范围权益更高的一方；
//   坚果优势 = 范围里「两对及以上」档位的加权占比更高的一方（tierShare 精确枚举）。
// 出题时按难度筛牌面：easy 双优势同侧；medium 两边差距都要够明显；hard 只要分裂局面
// （范围优势和坚果优势分属两人），答案由 meta 里的实算数字自洽。
import { rangeVsRange, type Card, type Rng } from "@pp/evaluator";
import { tr } from "@pp/i18n";
import { rangeOf } from "@pp/strategy";
import type { Difficulty, Drill } from "./types";
import { cardsText, deal, pct, subRng, tierShare } from "./util";

/** rangeVsRange 的蒙特卡洛迭代数（确定性：子 rng 由传入 rng 派生） */
const ITERATIONS = 2500;

interface TextureResult {
  board: Card[];
  eqBtn: number;
  eqBb: number;
  nutBtn: number;
  nutBb: number;
}

function analyze(board: Card[], rng: Rng): TextureResult {
  const btn = rangeOf({ kind: "rfi", hero: "BTN" }, "raise");
  const bb = rangeOf({ kind: "vs-rfi", hero: "BB", opener: "BTN" }, "call");
  const eq = rangeVsRange(btn, bb, board, { rng, iterations: ITERATIONS });
  return {
    board,
    eqBtn: eq.equity[0]!,
    eqBb: eq.equity[1]!,
    nutBtn: tierShare(btn, board, "two-pair"),
    nutBb: tierShare(bb, board, "two-pair"),
  };
}

export function genTexture(difficulty: Difficulty, rng: Rng): Drill {
  const tryOnce = (): TextureResult | null => {
    const board = deal(rng, 3);
    const t = analyze(board, subRng(rng));
    const eqDiff = t.eqBtn - t.eqBb;
    const nutDiff = t.nutBtn - t.nutBb;
    const ok =
      difficulty === "easy"
        ? Math.abs(eqDiff) >= 0.06 && Math.sign(eqDiff) === Math.sign(nutDiff) &&
          Math.abs(nutDiff) >= 0.005
        : difficulty === "medium"
          ? Math.abs(eqDiff) >= 0.03 && Math.abs(nutDiff) >= 0.003
          : eqDiff * nutDiff < 0 && Math.abs(eqDiff) >= 0.01 && Math.abs(nutDiff) >= 0.002;
    return ok ? t : null;
  };
  let r: TextureResult | null = null;
  for (let attempt = 0; attempt < 60 && !r; attempt++) r = tryOnce();
  // 兜底：任何有结论的牌面都收（答案仍由 meta 数字自洽）
  while (!r) {
    const board = deal(rng, 3);
    const t = analyze(board, subRng(rng));
    if (t.eqBtn !== t.eqBb && t.nutBtn !== t.nutBb) r = t;
  }
  const res = r as TextureResult;

  const rangeAdvBtn = res.eqBtn > res.eqBb;
  const nutAdvBtn = res.nutBtn > res.nutBb;
  // 选项顺序固定：范围优势方 × 坚果优势方的 4 种组合
  const options = [
    tr("BTN range adv + BTN nut adv", "BTN 范围优势 + BTN 坚果优势"),
    tr("BTN range adv + BB nut adv", "BTN 范围优势 + BB 坚果优势"),
    tr("BB range adv + BB nut adv", "BB 范围优势 + BB 坚果优势"),
    tr("BB range adv + BTN nut adv", "BB 范围优势 + BTN 坚果优势"),
  ];
  const answer = rangeAdvBtn ? (nutAdvBtn ? 0 : 1) : nutAdvBtn ? 3 : 2;
  const advName = rangeAdvBtn ? "BTN" : "BB";
  const nutName = nutAdvBtn ? "BTN" : "BB";
  const tendency =
    rangeAdvBtn === nutAdvBtn
      ? tr(
          "Both advantages on the same side → the aggressor tends to c-bet frequently for a small size",
          "同一人拿双优势 → 进攻方倾向高频小注持续施压",
        )
      : tr(
          "Split advantages → the aggressor checks more often and picks sizing carefully",
          "优势分裂 → 进攻方收敛频率，尺度与过牌都要更小心",
        );
  const explanation = tr(
    `Computed: BTN range equity ${pct(res.eqBtn)} vs BB ${pct(res.eqBb)} → range advantage to ${advName}; ` +
      `two pair+ share BTN ${pct(res.nutBtn)} vs BB ${pct(res.nutBb)} → nut advantage to ${nutName}. ${tendency}.`,
    `实算：BTN 范围权益 ${pct(res.eqBtn)} vs BB ${pct(res.eqBb)} → 范围优势在 ${advName}；` +
      `两对及以上占比 BTN ${pct(res.nutBtn)} vs BB ${pct(res.nutBb)} → 坚果优势在 ${nutName}。${tendency}。`,
  );

  return {
    kind: "texture",
    difficulty,
    prompt: tr(
      `6-max, 100bb. BTN opens to 2.5bb, BB calls, flop **${cardsText(res.board)}** (single-raised pot). ` +
        `Compare the preflop ranges: who has the range advantage and who has the nut advantage?`,
      `6 人桌 100bb。BTN 开池 2.5bb，BB 跟注，翻牌 **${cardsText(res.board)}**（单次加注底池）。` +
        `对照翻前范围表判断：这个牌面谁有范围优势、谁有坚果优势？`,
    ),
    options,
    answerKind: "choice",
    answer: [answer],
    meta: {
      board: res.board.join(""),
      eqBtn: res.eqBtn,
      eqBb: res.eqBb,
      nutBtn: res.nutBtn,
      nutBb: res.nutBb,
      explanation,
    },
  };
}
