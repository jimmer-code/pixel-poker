// 共享约定（由 Claude 定义）：翻前范围表的数据结构和查询接口。T-4 实现，已有签名不要改，可以新增。
import type { HandClass } from "@pp/evaluator";

/** 6 人桌位置。人数不足 6 时从最早的位置开始去掉（5 人没有 UTG，4 人没有 UTG/HJ……） */
export type Position6 = "UTG" | "HJ" | "CO" | "BTN" | "SB" | "BB";

/** 翻前局面。只覆盖单挑主线：开池、面对开池、面对 3bet、面对 4bet、面对 5bet */
export type PreflopSpot =
  | { kind: "rfi"; hero: Position6 }                                     // 前面全弃牌，hero 首个入池
  | { kind: "vs-rfi"; hero: Position6; opener: Position6 }               // hero 面对 opener 的开池加注
  | { kind: "vs-3bet"; hero: Position6; threeBettor: Position6 }         // hero 开池后被 3bet
  // hero 3bet 后被 4bet；facing 缺省 = 面对定尺 4bet（兼容旧调用方），"allin" = 面对 4bet 全下
  | { kind: "vs-4bet"; hero: Position6; fourBettor: Position6; facing?: "sized" | "allin" }
  | { kind: "vs-5bet"; hero: Position6; fiveBettor: Position6 };         // hero 4bet 后被 5bet

export type PreflopActionName = "fold" | "call" | "raise" | "allin";

/** 某个起手牌类别在该局面下各动作的频率，和为 1 */
export type ActionFrequencies = Partial<Record<PreflopActionName, number>>;

export interface PreflopSource {
  title: string;
  url: string;
  /** 资料的许可/使用条款说明（例如 "CC BY 4.0"、"作者允许引用，注明出处"） */
  terms: string;
  /** 我们怎么用它的：原样、按 xx 方法整理、取整到 x% 等 */
  note: string;
}

export interface PreflopTable {
  id: string;                    // 例如 "6max-100bb/rfi/CO"
  game: "6max-cash-100bb";
  spot: PreflopSpot;
  /** 加注尺度，单位 bb（加到多少）；没有加注选项时省略 */
  raiseSizeBb?: number;
  /**
   * 该类别到达这个决策节点的概率：它自己在本局面之前的动作频率的乘积
   * （例如 vs-4bet 表里 BB 的 A5s reach=0.25，表示 BB 面对开池时用 A5s 做 3bet 的频率是 25%）。
   * RFI 和 vs-rfi 局面下所有类别的 reach 都是 1（hero 之前没有主动动作）。
   * 只存 ≠1 的项；strategy 里出现但 reach 未出现的类别视为 1。
   * rangeOf 返回的组合权重 = reach × 该动作频率。
   */
  reach?: Partial<Record<HandClass, number>>;
  /** 169 个类别中出现的项给出频率；未出现的类别 = 100% fold */
  strategy: Record<HandClass, ActionFrequencies>;
  /**
   * 合成兜底表标记：上游缺该条 line 时由查询层按近似规则生成
   * （目前只有 vs-4bet 全下的 BTN-vs-UTG / BTN-vs-CO 两张）。
   * 真实转换数据不带此字段；可用 isSyntheticPreflopTable 判定。
   */
  synthetic?: boolean;
  source: PreflopSource;
}
