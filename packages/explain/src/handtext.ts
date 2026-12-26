// describeHand 的 label 是表格式写法（"一对，A" "两对，A 和 8" "高牌，A 高"），
// 直接插进句子读不通；这里结合底牌与牌面把成牌翻成口语：
//   一对 X  → 顶对 / 中对 / 底对 / 口袋对 / 超对 / 牌面对子
//   三条 X  → 暗三条（口袋对碰牌面）/ 明三条（牌面成对带踢脚）/ 牌面三条
//   高牌 X 高 → X 高
// 其余类别去逗号直写（"两对 A 和 8"、"葫芦 A 满 5"、"顺子 T 到 A"）。
// 规则是通用的，只看底牌点数与牌面点数的相对位置，不针对任何一手牌。
import { rankIndex, RANKS, type Card } from "@pp/evaluator";
import { getLocale, tr } from "@pp/i18n";

const RANK_INDEX = new Map<string, number>(RANKS.map((r, i) => [r, i]));
const EN_RANK = [
  "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
  "Nine", "Ten", "Jack", "Queen", "King", "Ace",
] as const;
const EN_RANK_PLURAL = [
  "Twos", "Threes", "Fours", "Fives", "Sixes", "Sevens", "Eights",
  "Nines", "Tens", "Jacks", "Queens", "Kings", "Aces",
] as const;
const EN_RANK_INDEX = new Map<string, number>(EN_RANK.map((r, i) => [r, i]));
const EN_RANK_PLURAL_INDEX = new Map<string, number>(EN_RANK_PLURAL.map((r, i) => [r, i]));

/**
 * 把成牌名翻成口语短语（不含「是」，调用方用 bePhrase 接进句子）。
 * label 来自 describeHand（支持中英文）；hole/board 用来判断对子来自哪里。
 */
export function madeHandText(
  label: string,
  hole: readonly Card[],
  board: readonly Card[],
): string {
  const boardRanks = board.map((c) => rankIndex(c));
  const holeRanks = hole.map((c) => rankIndex(c));
  const pocket = hole.length === 2 && holeRanks[0] === holeRanks[1];

  const formatPair = (pr: number, fallback: string): string => {
    const rankZh = pr >= 0 ? RANKS[pr]! : fallback;
    const rankEn = pr >= 0 ? EN_RANK_PLURAL[pr]! : fallback;
    // 口袋对：hole 本身是对子（此时成牌对子必为口袋对——牌面成对会升成两对）
    if (pocket) {
      const over = boardRanks.length > 0 && boardRanks.every((r) => holeRanks[0]! > r);
      return over
        ? tr(`overpair of ${rankEn}`, `超对 ${rankZh}`)
        : tr(`pocket ${rankEn}`, `口袋对 ${rankZh}`);
    }
    if (!holeRanks.includes(pr)) return tr(`board pair of ${rankEn}`, `牌面对子 ${rankZh}`);
    if (boardRanks.length === 0) return tr(`pair of ${rankEn}`, `对子 ${rankZh}`);
    if (pr === Math.max(...boardRanks)) return tr(`top pair of ${rankEn}`, `顶对 ${rankZh}`);
    if (pr === Math.min(...boardRanks)) return tr(`bottom pair of ${rankEn}`, `底对 ${rankZh}`);
    return tr(`middle pair of ${rankEn}`, `中对 ${rankZh}`);
  };

  const formatTrips = (pr: number, fallback: string): string => {
    const rankZh = pr >= 0 ? RANKS[pr]! : fallback;
    const rankEn = pr >= 0 ? EN_RANK_PLURAL[pr]! : fallback;
    const onBoard = boardRanks.filter((r) => r === pr).length;
    // 牌面自带三条时 pocket 也只是跟着用牌面三条（如口袋 9 在 555 面上）
    if (onBoard >= 3) return tr(`board trips (${rankEn})`, `牌面三条 ${rankZh}`);
    if (pocket) return tr(`set of ${rankEn}`, `暗三条 ${rankZh}`);
    if (onBoard === 2 && holeRanks.includes(pr)) return tr(`trips (${rankEn})`, `明三条 ${rankZh}`);
    return tr(`three of a kind, ${rankEn}`, `三条 ${rankZh}`);
  };

  const comma = label.indexOf("，");
  if (comma >= 0) {
    const kind = label.slice(0, comma);
    const rest = label.slice(comma + 1);
    switch (kind) {
      case "一对":
        return formatPair(RANK_INDEX.get(rest) ?? -1, rest);
      case "三条":
        return formatTrips(RANK_INDEX.get(rest) ?? -1, rest);
      case "高牌": {
        // "高牌，A 高" → "A 高" / "Ace high"
        const r = rest.split(/\s+/)[0] ?? rest;
        const pr = RANK_INDEX.get(r);
        return tr(pr !== undefined ? `${EN_RANK[pr]!} high` : rest, rest);
      }
      default:
        // "两对，A 和 8" → "两对 A 和 8"；"葫芦，A 满 5" → "葫芦 A 满 5"
        return rest ? `${kind} ${rest}` : kind;
    }
  }

  // English labels emitted by describeHand()
  const pairMatch = /^Pair of (\w+)$/.exec(label);
  if (pairMatch) {
    const name = pairMatch[1]!;
    return formatPair(EN_RANK_PLURAL_INDEX.get(name) ?? -1, name);
  }
  const tripsMatch = /^Three of a kind, (\w+)$/.exec(label);
  if (tripsMatch) {
    const name = tripsMatch[1]!;
    return formatTrips(EN_RANK_PLURAL_INDEX.get(name) ?? -1, name);
  }
  const highMatch = /^(\w+) high$/.exec(label);
  if (highMatch) {
    const name = highMatch[1]!;
    const pr = EN_RANK_INDEX.get(name);
    if (pr !== undefined) return tr(`${EN_RANK[pr]!} high`, `${RANKS[pr]!} 高`);
  }
  return label;
}

/** 把成牌名接进「是…」：牌名以字母/数字开头时补空格（"是 A 高" vs "是一对 A"）。 */
export function bePhrase(handText: string): string {
  if (getLocale() === "en") {
    const lowerFirst = handText.charAt(0).toLowerCase() + handText.slice(1);
    if (/^overpair\b/i.test(handText)) return `is an ${lowerFirst}`;
    if (/^(set|pair|board pair|straight|flush|full house|royal flush|straight flush)\b/i.test(handText)) {
      return `is a ${lowerFirst}`;
    }
    if (/^(top pair|middle pair|bottom pair|two pair|pocket|trips|board trips|four of a kind|three of a kind)\b/i.test(handText)) {
      return `is ${lowerFirst}`;
    }
    return `is ${handText}`;
  }
  return /^[A-Za-z0-9]/.test(handText) ? `是 ${handText}` : `是${handText}`;
}
