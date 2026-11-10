// 牌面纹理分类（PLAN 6.3 / 6.2 第 5 章）：A 高干燥、连张湿润、对子面、单色面……
// classifyTexture 返回结构化特征 + 一个主标签 label + 便于打概念标签的 tags。
import { RANKS, rankIndex, type Card, type Rank } from "@pp/evaluator";

/** 花色结构：rainbow 无同花听牌面 / two-tone 有两张同花 / monotone 三张及以上同花。 */
export type SuitPattern = "rainbow" | "two-tone" | "monotone";

/** 主标签。 */
export type TextureLabel =
  | "trips"           // 三条面（公共牌里有三条）
  | "paired-wet"      // 对子面且带同花听牌/连张
  | "paired-dry"      // 对子干燥面
  | "monotone"        // 单色面（≥3 同花）
  | "connected-wet"   // 连张湿润（有听牌面 + 顺子可能）
  | "flushy-wet"      // 有同花听牌的湿润面（连张性一般）
  | "ace-high-dry"    // A 高干燥
  | "high-dry"        // K/Q 高干燥
  | "mid-dry"         // J–8 高干燥
  | "low-dry";        // 7 及以下高的干燥面

export interface BoardTexture {
  /** 公共牌张数（3=翻牌 4=转牌 5=河牌）。 */
  n: number;
  /** 有对子（或更好）的公共牌面。 */
  paired: boolean;
  /** 公共牌里有三条。 */
  trips: boolean;
  suitPattern: SuitPattern;
  /** 最高 / 最低点数（A=12）。 */
  highRank: number;
  lowRank: number;
  /** 最高点数是否为 A。 */
  aceHigh: boolean;
  /** 任两张牌的点数跨度 ≤4（玩家两手牌有机会补成顺子的粗略条件）。 */
  straightPossible: boolean;
  /** 已可能有同花（≥3 同花在公共牌上 = 单色面）。 */
  flushPossible: boolean;
  /** 有同花听牌面（two-tone 或更强，翻牌圈语境）。 */
  flushDrawPossible: boolean;
  /** 干燥面：rainbow 且 straightPossible 为假。 */
  dry: boolean;
  label: TextureLabel;
  /** 便于概念标签使用的特征列表，例如 ["paired","two-tone","wet"]。 */
  tags: string[];
}

/**
 * 分类一张公共牌（3～5 张）。少于 3 张抛错。
 * 干燥/湿润判定：dry = 无同花听牌面（rainbow）且任两张点数跨度 >4；
 * 连张湿润 = 有同花听牌面或单色之外的连通面（straightPossible）。
 */
export function classifyTexture(board: readonly Card[]): BoardTexture {
  if (board.length < 3 || board.length > 5) {
    throw new Error(`classifyTexture: need 3-5 board cards, got ${board.length}`);
  }
  const ranks = board.map((c) => rankIndex(c)).sort((a, b) => a - b);
  const suitCount = new Map<string, number>();
  const rankCount = new Map<number, number>();
  for (const c of board) {
    suitCount.set(c[1]!, (suitCount.get(c[1]!) ?? 0) + 1);
    rankCount.set(rankIndex(c), (rankCount.get(rankIndex(c)) ?? 0) + 1);
  }
  const maxSuit = Math.max(...suitCount.values());
  const suitPattern: SuitPattern = maxSuit >= 3 ? "monotone" : maxSuit === 2 ? "two-tone" : "rainbow";
  const counts = [...rankCount.values()];
  const trips = counts.some((n) => n >= 3);
  const paired = counts.some((n) => n >= 2);

  // 连张性：存在某个 5 连点窗口含 ≥3 种公共牌点数 → 两手牌有机会补成顺子。
  // A 也算 -1（轮子 A-2-3-4-5）。
  const rankSet = new Set(ranks);
  for (const r of ranks) if (r === 12) rankSet.add(-1);
  let straightPossible = false;
  for (let lo = -1; lo <= 8 && !straightPossible; lo++) {
    let inWindow = 0;
    for (const r of rankSet) if (r >= lo && r <= lo + 4) inWindow++;
    if (inWindow >= 3) straightPossible = true;
  }
  const highRank = ranks[ranks.length - 1]!;
  const lowRank = ranks[0]!;
  const aceHigh = highRank === 12;
  const flushPossible = suitPattern === "monotone";
  const flushDrawPossible = suitPattern !== "rainbow";
  const dry = suitPattern === "rainbow" && !straightPossible;

  let label: TextureLabel;
  if (trips) {
    label = "trips";
  } else if (paired) {
    label = flushDrawPossible || straightPossible ? "paired-wet" : "paired-dry";
  } else if (suitPattern === "monotone") {
    label = "monotone";
  } else if (straightPossible) {
    label = "connected-wet";
  } else if (suitPattern === "two-tone") {
    label = "flushy-wet";
  } else if (aceHigh) {
    label = "ace-high-dry";
  } else if (highRank >= 10 /* Q */) {
    label = "high-dry";
  } else if (highRank >= 6 /* 8 */) {
    label = "mid-dry";
  } else {
    label = "low-dry";
  }

  const tags: string[] = [label];
  if (paired) tags.push("paired");
  if (trips) tags.push("trips");
  tags.push(suitPattern);
  if (dry) tags.push("dry");
  else tags.push("wet");
  if (aceHigh) tags.push("ace-high");
  if (straightPossible) tags.push("connected");

  return {
    n: board.length,
    paired,
    trips,
    suitPattern,
    highRank,
    lowRank,
    aceHigh,
    straightPossible,
    flushPossible,
    flushDrawPossible,
    dry,
    label,
    tags,
  };
}

/** 便于日志/测试：最高点数符号。 */
export function highCardOf(board: readonly Card[]): Rank {
  const hi = Math.max(...board.map((c) => rankIndex(c)));
  return RANKS[hi]!;
}
