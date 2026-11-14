// describeHand 的 label 是表格式写法（"一对，A" "两对，A 和 8" "高牌，A 高"），
// 直接插进句子读不通；这里结合底牌与牌面把成牌翻成口语：
//   一对 X  → 顶对 / 中对 / 底对 / 口袋对 / 超对 / 牌面对子
//   三条 X  → 暗三条（口袋对碰牌面）/ 明三条（牌面成对带踢脚）/ 牌面三条
//   高牌 X 高 → X 高
// 其余类别去逗号直写（"两对 A 和 8"、"葫芦 A 满 5"、"顺子 T 到 A"）。
// 规则是通用的，只看底牌点数与牌面点数的相对位置，不针对任何一手牌。
import { rankIndex, RANKS, type Card } from "@pp/evaluator";

const RANK_INDEX = new Map<string, number>(RANKS.map((r, i) => [r, i]));

/**
 * 把成牌名翻成口语短语（不含「是」，调用方用 bePhrase 接进句子）。
 * label 来自 describeHand；hole/board 用来判断对子来自哪里。
 */
export function madeHandText(
  label: string,
  hole: readonly Card[],
  board: readonly Card[],
): string {
  const comma = label.indexOf("，");
  const kind = comma >= 0 ? label.slice(0, comma) : label;
  const rest = comma >= 0 ? label.slice(comma + 1) : "";
  const boardRanks = board.map((c) => rankIndex(c));
  const holeRanks = hole.map((c) => rankIndex(c));
  const pocket = hole.length === 2 && holeRanks[0] === holeRanks[1];
  const idx = (rank: string): number => RANK_INDEX.get(rank) ?? -1;

  switch (kind) {
    case "一对": {
      // 口袋对：hole 本身是对子（此时成牌对子必为口袋对——牌面成对会升成两对）
      if (pocket) {
        const over = boardRanks.length > 0 && boardRanks.every((r) => holeRanks[0]! > r);
        return over ? `超对 ${rest}` : `口袋对 ${rest}`;
      }
      const pr = idx(rest);
      if (!holeRanks.includes(pr)) return `牌面对子 ${rest}`;
      if (boardRanks.length === 0) return `对子 ${rest}`;
      if (pr === Math.max(...boardRanks)) return `顶对 ${rest}`;
      if (pr === Math.min(...boardRanks)) return `底对 ${rest}`;
      return `中对 ${rest}`;
    }
    case "三条": {
      const pr = idx(rest);
      const onBoard = boardRanks.filter((r) => r === pr).length;
      // 牌面自带三条时 pocket 也只是跟着用牌面三条（如口袋 9 在 555 面上）
      if (onBoard >= 3) return `牌面三条 ${rest}`;
      if (pocket) return `暗三条 ${rest}`;
      if (onBoard === 2 && holeRanks.includes(pr)) return `明三条 ${rest}`;
      return `三条 ${rest}`;
    }
    case "高牌":
      // "高牌，A 高" → "A 高"
      return rest;
    default:
      // "两对，A 和 8" → "两对 A 和 8"；"葫芦，A 满 5" → "葫芦 A 满 5"；无逗号的原样
      return rest ? `${kind} ${rest}` : kind;
  }
}

/** 把成牌名接进「是…」：牌名以字母/数字开头时补空格（"是 A 高" vs "是一对 A"）。 */
export function bePhrase(handText: string): string {
  return /^[A-Za-z0-9]/.test(handText) ? `是 ${handText}` : `是${handText}`;
}
