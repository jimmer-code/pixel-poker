// 风格 Bot（PLAN 6.4）：四个像素角色在 GTO 策略上叠加角色化偏离。
//   rock（紧弱岩石）/ maniac（松凶疯子）/ fish（跟注站鱼）/ reg（紧凶老手）
//   × easy / normal / hard 三档难度（偏离幅度、是否针对玩家调整、破绽深浅）。
//
// 翻前 = @pp/strategy 范围表 + 按角色改范围（放宽/收紧/动作转换），同一局面同一手牌
// 倾向一致：随机只在表本身的混合频率和相近选项间抖动。表覆盖不到的局面（溜入池、
// 有人跟注后的多人路径、不在单挑主线的加注序列）走明确的兜底规则（见 fallbackPreflop）。
//
// 翻后 = 牌型分档 + 对随机手胜率采样（@pp/evaluator）定强度，按角色参数决定
// 下注/跟注/加注/诈唬。角色绑定的错误：鱼高估顶对、不看赔率追听牌；岩石河牌几乎不诈唬；
// 疯子在湿润牌面过度诈唬；老手接近平衡。
//
// PLAN 6.4.1 机制：
//   - 对玩家建模：本局内用 StatsTracker 统计每个对手的公开数据，hard 据此调整
//     （对手弃牌多 → 多偷/多诈唬；对手跟注多 → 少诈唬多价值），easy 不调整。
//   - tilt：输掉 ≥ N bb 后按角色概率进入，若干手内范围变松更凶，逐手恢复。
//   - 下注尺度：鱼/岩石/easy 尺度跟牌力走；老手和 hard 尺度与牌力无关。
//   - 思考时间：0.5–4s 由决策难度决定；低水平泄露牌力，老手/hard 刻意不带信息。
import {
  describeHand,
  evaluate,
  HAND_CLASSES,
  handClassOf,
  rankIndex,
  type Card,
  type HandCategory,
  type HandClass,
  type Rng,
} from "@pp/evaluator";
import type { Action, LegalActions, Observation, SeatIndex, Street } from "@pp/engine";
import { tr } from "@pp/i18n";
import {
  classifyPreflopSpot,
  getPreflopTable,
  preflopFrequencies,
  type ActionFrequencies,
  type Position6,
  type PreflopSpot,
} from "@pp/strategy";
import { preflopTier, type Tier } from "./novice";
import { StatsTracker } from "./stats";
import type { Bot, BotDecision, PublicHandRecord } from "./types";

export type Persona = "rock" | "maniac" | "fish" | "reg";
export type Difficulty = "easy" | "normal" | "hard";

// ---------- 起手牌强度排序（由 GTO 表本身推出，保证「前 N%」的口径一致） ----------

const RFI_POSITIONS: Position6[] = ["UTG", "HJ", "CO", "BTN", "SB"];
/** 位置越紧权重越大：到处都加注的牌才是真的好牌 */
const POS_W: Record<Position6, number> = { UTG: 5, HJ: 4, CO: 3, BTN: 2, SB: 1, BB: 0 };

const SCORES: Map<HandClass, number> = (() => {
  const m = new Map<HandClass, number>();
  return m;
})();

/** GTO 分：各位置 RFI 频率（raise+allin）按位置加权和；表里完全没有的给结构分兜底 */
function gtoScore(hc: HandClass): number {
  const cached = SCORES.get(hc);
  if (cached !== undefined) return cached;
  let s = 0;
  for (const pos of RFI_POSITIONS) {
    const f = preflopFrequencies({ kind: "rfi", hero: pos }, hc);
    s += POS_W[pos] * ((f.raise ?? 0) + (f.allin ?? 0));
  }
  if (s === 0) {
    // 结构分兜底：对子/同花/连张/高牌给一点点分，让排序在垃圾堆里也有序
    const hi = rankIndex((hc[0]! + "c") as Card);
    const lo = rankIndex((hc[1]! + "c") as Card);
    if (hc.length === 2) s = 0.05 + hi * 0.005;
    else {
      s = hi * 0.004 + lo * 0.002;
      if (hc[2] === "s") s += 0.02;
      if (hi - lo <= 2) s += 0.01;
    }
  }
  SCORES.set(hc, s);
  return s;
}

function comboCount(hc: HandClass): number {
  return hc.length === 2 ? 6 : hc[2] === "s" ? 4 : 12;
}

const ALL_CLASSES: readonly HandClass[] = HAND_CLASSES;

const CUTOFF_CACHE = new Map<number, number>();

/** 分排名前 topPct 的最低 GTO 分（按 1326 个组合加权）；带缓存 */
function scoreCutoff(topPct: number): number {
  const hit = CUTOFF_CACHE.get(topPct);
  if (hit !== undefined) return hit;
  const classes = [...ALL_CLASSES].sort((a, b) => gtoScore(b) - gtoScore(a));
  const target = 1326 * topPct;
  let acc = 0;
  let cut = Infinity;
  for (const hc of classes) {
    acc += comboCount(hc);
    cut = gtoScore(hc);
    if (acc >= target) break;
  }
  CUTOFF_CACHE.set(topPct, cut);
  return cut;
}

// ---------- 翻前偏离 ----------

type SpotKind = PreflopSpot["kind"];

/** 一个 spot 上的范围变换：先硬切（topPct 门槛），再做频率转换 */
export interface PreflopRule {
  /** 非 fold 只留 GTO 分前 x% 的类（其余全 fold）：整体收紧 */
  playTopPct?: number;
  /** raise/allin 只留前 x%：收紧加注范围（rock 只 3bet 顶级牌） */
  raiseTopPct?: number;
  /** call 只留前 x%：收紧跟注范围 */
  callTopPct?: number;
  /** fold 频率 → raise（放宽加注/诈唬 3bet） */
  foldToRaise?: number;
  /** fold → call（放宽跟注：鱼的宽跟注范围） */
  foldToCall?: number;
  /** call → raise（更凶） */
  callToRaise?: number;
  /** raise/allin → call（被动化：鱼用跟注代替 3bet） */
  raiseToCall?: number;
}

interface Probs {
  raise: number;
  call: number; // fold = 剩余
}

/** 兜底规则：表覆盖不到的翻前局面（limp 池、有人跟注过的加注池、非主线加注序列） */
interface FallbackPreflop {
  /** 无人加注（前面全是 limp / 自己是 BB 面对 limp）：各档 raise/call */
  limp: Record<Tier, Probs>;
  /** 面对加注（含前面有人 call 的加注池、冷对 3bet+ 等非主线局面）：各档 reraise/call */
  vsAction: Record<Tier, Probs>;
  /**
   * 面对加注时只允许 GTO 分前 x% 的类执行 vsAction 里的加注：
   * 范围式约束（与主路径同一套 scoreCutoff），低于门槛的档位加注概率清零，
   * 消灭「每个档位都给一点散点诈唬」造成的计划外 3bet。tilt 的凶化不受此限。
   */
  raiseTopPct: number;
}

type Strength = "monster" | "strong" | "medium" | "weak" | "air";
const STRENGTH_IDX: Record<Strength, number> = { air: 0, weak: 1, medium: 2, strong: 3, monster: 4 };
/** tell 尺度的反尺度映射：强牌小注、诈唬大注（中等牌保持原尺度） */
const REVERSE_SIZING: Record<Strength, Strength> = {
  monster: "air",
  strong: "weak",
  medium: "medium",
  weak: "strong",
  air: "monster",
};

interface PostflopCfg {
  /** 没人下注时各强度主动下注概率（含诈唬） */
  betProb: Record<Strength, number>;
  /**
   * 翻牌圈 c-bet 加成：自己是翻前最后加注者、且前面没人下注时，各强度下注概率额外加这么多。
   * 只作用在翻牌圈，把「翻前加注者不持续下注」的整体被动感拉回真人区间（见 T-40 校准）。
   */
  cbetBoost: number;
  /** 面对下注时各强度的 raise/call */
  facing: Record<Strength, Probs>;
  /** 河牌诈唬系数：weak/air 的河牌下注概率乘上它（岩石 ≈0.1 几乎不诈唬） */
  riverBluff: number;
  /** 湿润牌面诈唬加成（疯子专属） */
  wetBluff: number;
  /** 河牌跟注加成（鱼跟到底 → WTSD 高）；加在 riverCall 上。 */
  callDown: number;
  /**
   * 河牌面对下注时各强度的跟注率（单独建模，不再借用转牌系数）。
   * monster 永远不弃（跟注 = 1 − 加注），大注折扣也不作用于 monster。
   */
  riverCall: Record<Strength, number>;
  /** 河牌纯空气跟注上限（再鱼也不会拿空气一直跟大注）。 */
  riverAirCap: number;
  /**
   * 河牌面对 ≥ 半池的大注时，非 monster 的额外跟注折扣。
   * 跟注站也要在「大注」面前收敛，否则河牌大注跟注率过高（T-40 问题 3）。
   */
  riverBigCallFactor: number;
  /** 转牌圈跟注系数（翻牌没弃、转牌顶不住就丢：控 WTSD） */
  turnCallFactor: number;
  /** 鱼：顶对当强牌打 */
  topPairOvervalue: boolean;
  /** 鱼：追听牌不看赔率（跟注加成不受大注折扣影响） */
  chaseDraws: boolean;
  /** 过牌加注系数（先 check 后面对下注时 raise 的折扣） */
  checkRaise: number;
  /** 大注（>= pot×bigBet）时非 monster 的 call/raise 折扣 */
  bigBet: number;
  bigBetFactor: number;
  /** 下注尺度破绽："tell" 尺度跟牌力走；"clean" 与牌力无关 */
  sizingTell: boolean;
  /** tell 模式下各强度的 pot 倍率 */
  sizing: Record<Strength, number>;
  /**
   * tell 尺度下的「反尺度」概率：约这么多比例的注故意反着打（强牌小注、诈唬大注），
   * 把一眼能看穿的尺度破绽打散成需要观察才能学的规律（T-40 问题 4）。
   */
  reverseSizingProb: number;
  /** clean 模式下可选的 pot 倍率（只由 rng 选） */
  cleanSizes: number[];
  /** 加注尺度 = 当前最高注 × 倍数 */
  raiseMult: number;
  /** 超池下注概率（疯子偶尔 1.3x pot） */
  overbetProb: number;
}

interface ThinkCfg {
  fastMs: number;
  baseMs: number;
  slowMs: number;
  jitterMs: number;
  /** 牌力泄露系数：>0 时 thinkMs 随强度分档递增（鱼 600+，老手 0） */
  leakPerTier: number;
}

export interface PersonaConfig {
  label: string;
  preflop: Partial<Record<SpotKind | "*", PreflopRule>>;
  fallback: FallbackPreflop;
  postflop: PostflopCfg;
  think: ThinkCfg;
  tilt: {
    /** 单手净输 >= 这么多 bb 触发判定 */
    lossBb: number;
    /** 进入 tilt 的基础概率（再乘难度系数） */
    prob: number;
    /** 持续手数 */
    hands: number;
  };
  /** 对手建模的利用强度基数（乘难度系数） */
  exploit: number;
}

// ---------- 角色配置（每角色一个对象；数值经 10 万手校准） ----------

const ALL_PROBS = (raise: number, call: number): Record<Tier, Probs> => ({
  premium: { raise, call },
  strong: { raise, call },
  playable: { raise, call },
  marginal: { raise, call },
  trash: { raise, call },
});

export const PERSONAS: Record<Persona, PersonaConfig> = {
  rock: {
    get label() {
      return tr("Rock", "岩石");
    },
    preflop: {
      // 紧弱：只打最好的牌，开池只留前 ~13%；面对加注轻易不玩
      rfi: { playTopPct: 0.115 },
      // 紧弱：连 AA/KK 面对加注也有三成选择平跟（raiseToCall 把真实 3bet 压到目标带）
      "vs-rfi": { raiseTopPct: 0.008, callTopPct: 0.04, raiseToCall: 0.3 },
      "vs-3bet": { raiseTopPct: 0.01, callTopPct: 0.03 },
      "vs-4bet": { raiseTopPct: 0.008, callTopPct: 0.018 },
      "vs-5bet": { raiseTopPct: 0.008, callTopPct: 0.012 },
    },
    fallback: {
      // limp 池：只用很紧的范围加注，偶尔跟注好牌；BB 能过牌就过
      limp: {
        premium: { raise: 0.9, call: 0.1 },
        strong: { raise: 0.7, call: 0.25 },
        playable: { raise: 0.15, call: 0.3 },
        marginal: { raise: 0.03, call: 0.1 },
        trash: { raise: 0, call: 0.02 },
      },
      vsAction: {
        premium: { raise: 0.4, call: 0.45 },
        strong: { raise: 0.04, call: 0.5 },
        playable: { raise: 0.02, call: 0.2 },
        marginal: { raise: 0, call: 0.06 },
        trash: { raise: 0, call: 0.01 },
      },
      raiseTopPct: 0.015, // 岩石只用 AA/KK 级牌做 3bet
    },
    postflop: {
      betProb: { monster: 0.8, strong: 0.6, medium: 0.24, weak: 0.1, air: 0.05 },
      cbetBoost: 0.24, // 紧弱也要持续下注：目标 c-bet 45–60%
      facing: {
        monster: { raise: 0.15, call: 0.82 },
        strong: { raise: 0.06, call: 0.7 },
        medium: { raise: 0.02, call: 0.63 },
        weak: { raise: 0.02, call: 0.43 },
        air: { raise: 0.02, call: 0.06 },
      },
      riverBluff: 0.12, // 河牌几乎不诈唬（角色绑定错误）
      wetBluff: 0,
      callDown: 0,
      riverCall: { monster: 1, strong: 0.62, medium: 0.3, weak: 0.08, air: 0.01 },
      riverAirCap: 0.03,
      riverBigCallFactor: 1,
      turnCallFactor: 0.27,
      topPairOvervalue: false,
      chaseDraws: false,
      checkRaise: 0.1,
      bigBet: 0.9,
      bigBetFactor: 0.65, // 大注折扣放轻：foldToCbet 少受对手尺度影响，波动收窄
      sizingTell: true,
      sizing: { monster: 0.9, strong: 0.6, medium: 0.45, weak: 0.3, air: 0.28 },
      reverseSizingProb: 0.2,
      cleanSizes: [0.6],
      raiseMult: 2.5,
      overbetProb: 0,
    },
    think: { fastMs: 500, baseMs: 900, slowMs: 2000, jitterMs: 300, leakPerTier: 320 },
    tilt: { lossBb: 25, prob: 0.25, hands: 4 },
    exploit: 1.0,
  },
  maniac: {
    get label() {
      return tr("Maniac", "疯子");
    },
    preflop: {
      // 松凶：到处加注，GTO fold 里也挖出大量加注和跟注
      rfi: { foldToRaise: 0.05, foldToCall: 0.04 },
      "vs-rfi": { foldToRaise: 0.02, foldToCall: 0.02, callToRaise: 0.06 },
      "vs-3bet": { foldToRaise: 0.02, foldToCall: 0.12, callToRaise: 0.05 },
      "vs-4bet": { foldToRaise: 0.05, foldToCall: 0.18 },
      "vs-5bet": { foldToCall: 0.12 },
    },
    fallback: {
      limp: {
        premium: { raise: 0.95, call: 0.05 },
        strong: { raise: 0.85, call: 0.15 },
        playable: { raise: 0.62, call: 0.35 },
        marginal: { raise: 0.48, call: 0.3 },
        trash: { raise: 0.2, call: 0.12 },
      },
      vsAction: {
        premium: { raise: 0.7, call: 0.25 },
        strong: { raise: 0.1, call: 0.5 },
        playable: { raise: 0.06, call: 0.5 },
        marginal: { raise: 0.05, call: 0.22 },
        trash: { raise: 0.04, call: 0.1 },
      },
      raiseTopPct: 0.08, // 疯子挤压宽但仍按范围打：只 top 8% 能 raise
    },
    postflop: {
      betProb: { monster: 0.9, strong: 0.8, medium: 0.62, weak: 0.52, air: 0.42 },
      cbetBoost: 0.16, // 松凶：目标 c-bet 65–80%
      facing: {
        monster: { raise: 0.4, call: 0.6 },
        strong: { raise: 0.15, call: 0.72 },
        medium: { raise: 0.12, call: 0.82 },
        weak: { raise: 0.12, call: 0.66 },
        air: { raise: 0.12, call: 0.4 },
      },
      riverBluff: 0.75,
      wetBluff: 0.3, // 湿面过度诈唬（角色绑定错误）
      callDown: 0,
      riverCall: { monster: 1, strong: 0.72, medium: 0.48, weak: 0.28, air: 0.12 },
      riverAirCap: 0.18,
      riverBigCallFactor: 1,
      turnCallFactor: 0.45,
      topPairOvervalue: false,
      chaseDraws: false,
      checkRaise: 0.9,
      bigBet: 1.2,
      bigBetFactor: 0.68,
      sizingTell: false,
      sizing: { monster: 0.75, strong: 0.75, medium: 0.75, weak: 0.75, air: 0.75 },
      reverseSizingProb: 0,
      cleanSizes: [0.6, 0.85, 1.1],
      raiseMult: 2.6,
      overbetProb: 0.15,
    },
    think: { fastMs: 400, baseMs: 700, slowMs: 1500, jitterMs: 350, leakPerTier: 220 },
    tilt: { lossBb: 18, prob: 0.7, hands: 7 },
    exploit: 0.6,
  },
  fish: {
    get label() {
      return tr("Fish", "鱼");
    },
    preflop: {
      // 跟注站：什么牌都想看看，但几乎不加注
      rfi: { foldToCall: 0.34, raiseToCall: 0.68, raiseTopPct: 0.05 },
      "vs-rfi": { foldToCall: 0.42, raiseToCall: 0.9, raiseTopPct: 0.003 },
      "vs-3bet": { foldToCall: 0.38, raiseToCall: 0.8, raiseTopPct: 0.012 },
      "vs-4bet": { foldToCall: 0.28, raiseToCall: 0.85, raiseTopPct: 0.01 },
      "vs-5bet": { foldToCall: 0.2, raiseToCall: 0.85, raiseTopPct: 0.008 },
    },
    fallback: {
      limp: {
        premium: { raise: 0.55, call: 0.45 },
        strong: { raise: 0.28, call: 0.7 },
        playable: { raise: 0.17, call: 0.76 },
        marginal: { raise: 0.09, call: 0.66 },
        trash: { raise: 0.02, call: 0.35 },
      },
      vsAction: {
        premium: { raise: 0.25, call: 0.7 },
        strong: { raise: 0.015, call: 0.8 },
        playable: { raise: 0.01, call: 0.6 },
        marginal: { raise: 0.01, call: 0.42 },
        trash: { raise: 0, call: 0.15 },
      },
      raiseTopPct: 0.006, // 鱼的 3bet 几乎只有 AA
    },
    postflop: {
      betProb: { monster: 0.75, strong: 0.6, medium: 0.25, weak: 0.12, air: 0.06 },
      cbetBoost: 0.1, // 被动跟注站：目标 c-bet 30–45%
      facing: {
        monster: { raise: 0.2, call: 0.8 },
        strong: { raise: 0.22, call: 0.85 },
        medium: { raise: 0.15, call: 0.88 }, // 高估顶对：中强度也当宝跟到底
        weak: { raise: 0.06, call: 0.92 },
        air: { raise: 0.02, call: 0.4 },
      },
      riverBluff: 0.15,
      wetBluff: 0,
      callDown: 0.05, // 河牌跟注站：WTSD 高
      riverCall: { monster: 1, strong: 0.82, medium: 0.68, weak: 0.45, air: 0.1 },
      riverAirCap: 0.04, // 纯空气对大注上限（T-40：≤8%）
      riverBigCallFactor: 0.6, // 河牌 ≥ 半池大注收敛：跟注站也要怕大注
      turnCallFactor: 0.6,
      topPairOvervalue: true, // 角色绑定错误：顶对当强牌
      chaseDraws: true, // 角色绑定错误：不看赔率追听牌
      checkRaise: 0.05,
      bigBet: 1.1,
      bigBetFactor: 0.7, // 大注也不太会弃（追听牌）
      sizingTell: true,
      sizing: { monster: 0.85, strong: 0.6, medium: 0.4, weak: 0.3, air: 0.25 },
      reverseSizingProb: 0.2,
      cleanSizes: [0.6],
      raiseMult: 2.5,
      overbetProb: 0,
    },
    think: { fastMs: 500, baseMs: 1300, slowMs: 2100, jitterMs: 400, leakPerTier: 480 },
    tilt: { lossBb: 20, prob: 0.38, hands: 6 },
    exploit: 0.8,
  },
  reg: {
    get label() {
      return tr("Reg", "老手");
    },
    preflop: {
      // 接近 GTO，略多 3bet、跟注范围略收（校准用）
      rfi: { foldToRaise: 0.07 },
      "vs-rfi": { foldToRaise: 0.06, callTopPct: 0.32, callToRaise: 0.18 },
      "vs-3bet": { callTopPct: 0.8 },
    },
    fallback: {
      limp: {
        premium: { raise: 0.9, call: 0.1 },
        strong: { raise: 0.6, call: 0.35 },
        playable: { raise: 0.25, call: 0.35 },
        marginal: { raise: 0.08, call: 0.2 },
        trash: { raise: 0.02, call: 0.05 },
      },
      vsAction: {
        premium: { raise: 0.45, call: 0.4 },
        strong: { raise: 0.08, call: 0.55 },
        playable: { raise: 0.05, call: 0.3 },
        marginal: { raise: 0.02, call: 0.12 },
        trash: { raise: 0.01, call: 0.03 },
      },
      raiseTopPct: 0.06, // 老手按标准 top 6% 继续范围挤压
    },
    postflop: {
      betProb: { monster: 0.82, strong: 0.7, medium: 0.42, weak: 0.24, air: 0.2 },
      cbetBoost: 0.22, // 紧凶：目标 c-bet 55–65%
      facing: {
        monster: { raise: 0.32, call: 0.68 },
        strong: { raise: 0.19, call: 0.75 },
        medium: { raise: 0.16, call: 0.74 },
        weak: { raise: 0.1, call: 0.52 },
        air: { raise: 0.12, call: 0.18 },
      },
      riverBluff: 0.4, // 接近平衡的河牌诈唬
      wetBluff: 0.1,
      callDown: 0,
      riverCall: { monster: 1, strong: 0.72, medium: 0.42, weak: 0.16, air: 0.03 },
      riverAirCap: 0.06,
      riverBigCallFactor: 1,
      turnCallFactor: 0.36,
      topPairOvervalue: false,
      chaseDraws: false,
      checkRaise: 0.5,
      bigBet: 0.9,
      bigBetFactor: 0.5, // 同 rock：降低对手尺度差异带来的 foldToCbet 波动
      sizingTell: false,
      sizing: { monster: 0.66, strong: 0.66, medium: 0.66, weak: 0.66, air: 0.66 },
      reverseSizingProb: 0,
      cleanSizes: [0.5, 0.66, 0.85, 1.1],
      raiseMult: 2.6,
      overbetProb: 0.05,
    },
    think: { fastMs: 600, baseMs: 1200, slowMs: 2200, jitterMs: 500, leakPerTier: 0 },
    tilt: { lossBb: 30, prob: 0.15, hands: 3 },
    exploit: 1.0,
  },
};

interface DiffCfg {
  /** 偏离/破绽放大倍数（easy 更夸张更可利用） */
  leakScale: number;
  /** 对手建模利用强度 0..1 */
  exploit: number;
  /** 强制尺度破绽 / 强制干净尺度 */
  sizingTell: boolean;
  /** 强制时间泄露系数（覆盖角色值）；null = 用角色值 */
  leakPerTier: number | null;
  /** tilt 概率倍数 */
  tiltProb: number;
}

const DIFFICULTY: Record<Difficulty, DiffCfg> = {
  easy: { leakScale: 1.25, exploit: 0, sizingTell: true, leakPerTier: 450, tiltProb: 1.3 },
  normal: { leakScale: 1.0, exploit: 0.5, sizingTell: false, leakPerTier: null, tiltProb: 1.0 },
  hard: { leakScale: 0.85, exploit: 1.0, sizingTell: false, leakPerTier: 0, tiltProb: 0.8 },
};

// ---------- 对局上下文 ----------

interface Ctx {
  street: Street;
  callAmount: number;
  facingBet: boolean;
  canCheck: boolean;
  preflopRaises: number;
  limpers: number;
  /** 翻前在我们之前 call 过加注的人数（squeeze 局面） */
  callersVsRaise: number;
  checkedEarlier: boolean;
  /** 河牌圈之前的总加注次数（翻后激进度） */
  pot: number;
  bb: number;
  /** 本手还活着的对手座位 */
  liveOpponents: SeatIndex[];
  /** 本街最后一个攻击者（bet/raise）的座位，无则 -1 */
  lastAggressor: SeatIndex;
  /** 自己是否是翻前最后加注者（c-bet 机会的判断依据，纯公开信息） */
  isPfr: boolean;
}

function makeCtx(obs: Observation): Ctx {
  let preflopRaises = 0;
  let limpers = 0;
  let callersVsRaise = 0;
  let checkedEarlier = false;
  let lastAggressor = -1;
  let preflopAggressor = -1;
  for (const e of obs.events) {
    if (e.type !== "action") continue;
    if (e.street === "preflop") {
      if (e.action.type === "raise" || e.action.type === "bet") {
        preflopRaises++;
        lastAggressor = e.seat;
        preflopAggressor = e.seat;
      } else if (e.action.type === "call" && e.seat !== obs.seat) {
        if (preflopRaises === 0) limpers++;
        else callersVsRaise++;
      }
    } else {
      if (e.action.type === "bet" || e.action.type === "raise") lastAggressor = e.seat;
      if (e.street === obs.street && e.seat === obs.seat && e.action.type === "check") {
        checkedEarlier = true;
      }
    }
  }
  const la = obs.legal!;
  const liveOpponents = obs.seats
    .filter((s) => s.seat !== obs.seat && s.inHand && !s.folded)
    .map((s) => s.seat);
  return {
    street: obs.street,
    callAmount: la.callAmount,
    facingBet: la.callAmount > 0,
    canCheck: la.canCheck,
    preflopRaises,
    limpers,
    callersVsRaise,
    checkedEarlier,
    pot: obs.pot,
    bb: obs.bigBlind,
    liveOpponents,
    lastAggressor,
    isPfr: preflopAggressor === obs.seat,
  };
}

// ---------- 翻后牌力 ----------

interface Postflop {
  strength: Strength;
  /** 2=大听牌（同花听/两头顺以上），1=小听牌，0=无 */
  draw: 0 | 1 | 2;
  /** 是否顶对（鱼高估它用） */
  topPair: boolean;
}

function straightOuts(ranks: Set<number>): number {
  const windows: number[][] = [];
  for (let top = 4; top <= 12; top++) windows.push([top - 4, top - 3, top - 2, top - 1, top]);
  windows.push([12, 0, 1, 2, 3]);
  const outs = new Set<number>();
  for (const w of windows) {
    const missing = w.filter((r) => !ranks.has(r));
    if (missing.length === 1) outs.add(missing[0]!);
  }
  return outs.size;
}

function ranksOfCount(cards: Card[], n: number): number[] {
  const cnt = new Map<number, number>();
  for (const c of cards) {
    const r = rankIndex(c);
    cnt.set(r, (cnt.get(r) ?? 0) + 1);
  }
  return [...cnt.entries()].filter(([, v]) => v >= n).map(([k]) => k).sort((a, b) => b - a);
}

function pairStrength(hole: [Card, Card], board: Card[], used: number, topPairOut: { v: boolean }): Strength {
  const boardRanks = board.map(rankIndex).sort((a, b) => b - a);
  const h0 = rankIndex(hole[0]);
  const h1 = rankIndex(hole[1]);
  if (h0 === h1) {
    if (h0 > boardRanks[0]!) return "strong";
    if (h0 >= boardRanks[1]!) return "medium";
    return "weak";
  }
  if (used === 0) return "weak";
  const boardSet = new Set(boardRanks);
  const hit = [h0, h1].find((r) => boardSet.has(r));
  if (hit === undefined) return "weak";
  const kick = h0 === hit ? h1 : h0;
  if (hit === boardRanks[0]) {
    topPairOut.v = true;
    return kick >= 9 ? "strong" : "medium";
  }
  if (hit >= (boardRanks[1] ?? 0)) return "medium";
  return "weak";
}

/** 牌型分档：category + 洞牌参与度 + 听牌（与新手版同口径，另给出 topPair 标记） */
function analyze(hole: [Card, Card], board: Card[]): Postflop {
  const all = [...hole, ...board];
  const ev = describeHand(all);
  const used = hole.filter((c) => ev.best5.includes(c)).length;
  const cat: HandCategory = ev.category;
  const tp = { v: false };

  let strength: Strength;
  if (cat === "straight-flush" || cat === "quads") {
    strength = "monster";
  } else if (cat === "full-house" || cat === "flush" || cat === "straight") {
    strength = used >= 1 ? "monster" : "medium";
  } else if (cat === "trips") {
    const tripsRank = ranksOfCount(all, 3)[0] ?? null;
    strength = tripsRank !== null && hole.some((c) => rankIndex(c) === tripsRank) ? "strong" : "medium";
  } else if (cat === "two-pair") {
    const pairRanks = ranksOfCount(all, 2);
    strength = hole.some((c) => pairRanks.includes(rankIndex(c))) ? "strong" : "medium";
  } else if (cat === "pair") {
    strength = pairStrength(hole, board, used, tp);
  } else {
    strength = "air";
  }

  const suitCnt = [0, 0, 0, 0];
  for (const c of all) suitCnt["cdhs".indexOf(c[1]!)]!++;
  const holeSuits = new Set(hole.map((c) => "cdhs".indexOf(c[1]!)));
  const flushDraw = [...holeSuits].some((s) => suitCnt[s] === 4);
  const sOuts = straightOuts(new Set(all.map(rankIndex)));
  let draw: 0 | 1 | 2 = 0;
  // 河牌（5 张公共牌）没有后续牌，不算听牌：避免「幽灵听牌」把高牌升级去抓诈
  if (board.length < 5) {
    if (flushDraw || sOuts >= 7) draw = 2;
    else if (sOuts >= 4) draw = 1;
  }

  if (strength === "air" && draw === 2) strength = "medium";
  else if (strength === "air" && draw === 1) strength = "weak";
  else if (strength === "weak" && draw === 2) strength = "medium";

  return { strength, draw, topPair: tp.v };
}

/** 牌面湿润度 0..1：同花可能 + 连张程度。疯子在湿面过度诈唬 */
function wetness(board: Card[]): number {
  const suitCnt = [0, 0, 0, 0];
  for (const c of board) suitCnt["cdhs".indexOf(c[1]!)]!++;
  const maxSuit = Math.max(...suitCnt);
  const ranks = new Set(board.map(rankIndex));
  let connect = 0;
  for (const r of ranks) {
    if (ranks.has(r + 1)) connect++;
    if (ranks.has(r + 1) && ranks.has(r + 2)) connect++;
  }
  const suitPart = maxSuit >= 4 ? 1 : maxSuit === 3 ? 0.6 : maxSuit === 2 ? 0.25 : 0;
  const connPart = Math.min(1, connect / 3);
  return Math.min(1, suitPart * 0.6 + connPart * 0.5);
}

/** 对随机一手牌的胜率采样（蒙特卡洛）；只用于边缘决策，不打断强牌快打 */
function equityVsRandom(hole: [Card, Card], board: Card[], rng: Rng, iters: number): number {
  const dead = new Set<Card>([...hole, ...board]);
  const deck: Card[] = [];
  for (const r of "AKQJT98765432") for (const s of "cdhs") {
    const c = (r + s) as Card;
    if (!dead.has(c)) deck.push(c);
  }
  const need = 5 - board.length;
  let win = 0;
  for (let i = 0; i < iters; i++) {
    // 从剩余牌里无放回抽 2+need 张
    const idx = new Set<number>();
    while (idx.size < 2 + need) idx.add(Math.floor(rng.next() * deck.length));
    const drawn = [...idx].map((j) => deck[j]!);
    const v: [Card, Card] = [drawn[0]!, drawn[1]!];
    const full = [...board, ...drawn.slice(2)];
    const a = evaluate([...hole, ...full]);
    const b = evaluate([...v, ...full]);
    win += a > b ? 1 : a === b ? 0.5 : 0;
  }
  return win / iters;
}

// ---------- 决策辅助 ----------

function pick(rng: Rng, items: [string, number][]): string {
  let total = 0;
  for (const [, w] of items) total += w;
  if (total <= 0) return items[items.length - 1]![0];
  let x = rng.next() * total;
  for (const [k, w] of items) {
    x -= w;
    if (x <= 0) return k;
  }
  return items[items.length - 1]![0];
}

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));

function maxCommitted(obs: Observation): number {
  let m = 0;
  for (const s of obs.seats) m = Math.max(m, s.committedThisStreet);
  return m;
}

function toAmount(la: LegalActions, want: number): number {
  const br = la.betRange!;
  return Math.max(br.min, Math.min(br.max, Math.round(want)));
}

/** 合并 spot 专属规则到通用规则上（具体值覆盖/相加转换率） */
function mergeRule(base: PreflopRule | undefined, over: PreflopRule | undefined): PreflopRule {
  if (!base) return over ?? {};
  if (!over) return base;
  return {
    playTopPct: over.playTopPct ?? base.playTopPct,
    raiseTopPct: over.raiseTopPct ?? base.raiseTopPct,
    callTopPct: over.callTopPct ?? base.callTopPct,
    foldToRaise: (base.foldToRaise ?? 0) + (over.foldToRaise ?? 0),
    foldToCall: (base.foldToCall ?? 0) + (over.foldToCall ?? 0),
    callToRaise: (base.callToRaise ?? 0) + (over.callToRaise ?? 0),
    raiseToCall: (base.raiseToCall ?? 0) + (over.raiseToCall ?? 0),
  };
}

/** GTO 频率 + 角色变换 → 本局面本手牌的最终动作频率。确定性，同局面同牌结果一致 */
function adjustedFreqs(
  spot: PreflopSpot,
  hc: HandClass,
  persona: PersonaConfig,
  mods: { foldToCall: number; foldToRaise: number; raiseToCall: number },
  leakScale: number,
): ActionFrequencies {
  const base = preflopFrequencies(spot, hc);
  let f = base.fold ?? 0;
  let c = base.call ?? 0;
  let r = (base.raise ?? 0) + (base.allin ?? 0);
  const allinShare = r > 0 ? (base.allin ?? 0) / r : 0;
  const rule = mergeRule(persona.preflop["*"], persona.preflop[spot.kind]);
  const score = gtoScore(hc);

  // —— 硬切范围：低于门槛的类直接全 fold / 取消该动作 ——
  if (rule.playTopPct !== undefined && score < scoreCutoff(rule.playTopPct)) {
    return { fold: 1 };
  }
  if (rule.raiseTopPct !== undefined && score < scoreCutoff(rule.raiseTopPct)) {
    f += r;
    r = 0;
  }
  if (rule.callTopPct !== undefined && score < scoreCutoff(rule.callTopPct)) {
    f += c;
    c = 0;
  }

  // —— 频率转换（放宽/凶化/被动化），leakScale 放大非 GTO 部分 ——
  const fr = clamp01((rule.foldToRaise ?? 0) * leakScale + mods.foldToRaise);
  r += f * fr;
  f *= 1 - fr;
  const fc = clamp01((rule.foldToCall ?? 0) * leakScale + mods.foldToCall);
  c += f * fc;
  f *= 1 - fc;
  const cr = clamp01((rule.callToRaise ?? 0) * leakScale);
  r += c * cr;
  c *= 1 - cr;
  const rc = clamp01((rule.raiseToCall ?? 0) * leakScale + mods.raiseToCall);
  c += r * rc;
  r *= 1 - rc;

  const total = f + c + r;
  if (total <= 0) return { fold: 1 };
  return { fold: f / total, call: c / total, raise: (r / total) * (1 - allinShare), allin: (r / total) * allinShare };
}

/** 表覆盖不到的翻前局面兜底：limp 池 / 有跟注者的加注池 / 非主线加注序列，按角色 TierProbs */
function fallbackPreflop(
  ctx: Ctx,
  tier: Tier,
  hc: HandClass,
  fb: FallbackPreflop,
  rng: Rng,
  tiltBoost: number,
): string {
  const facingRaise = ctx.preflopRaises > 0;
  const table = facingRaise ? fb.vsAction : fb.limp;
  const p = table[tier];
  // 面对加注：范围约束——GTO 分不在角色加注范围顶部的手不能 raise
  const raiseAllowed = !facingRaise || gtoScore(hc) >= scoreCutoff(fb.raiseTopPct);
  // tilt 的凶化加成减半：tilt 让边缘牌变凶，但不会把垃圾牌变 3bet 机器
  const raise = clamp01((raiseAllowed ? p.raise : 0) + tiltBoost * 0.5);
  const call = clamp01(p.call + tiltBoost * 0.7);
  if (!ctx.facingBet && ctx.canCheck) {
    // 能免费看牌（BB 面对 limp）：check 代替 fold
    return pick(rng, [
      ["raise", raise],
      ["check", call + Math.max(0, 1 - raise - call)],
    ]);
  }
  return pick(rng, [
    ["raise", raise],
    ["call", call],
    ["fold", Math.max(0, 1 - raise - call)],
  ]);
}

// ---------- Bot 本体 ----------

interface OppMods {
  foldToCall: number;
  foldToRaise: number;
  raiseToCall: number;
  /** 翻后诈唬概率加成（对手弃牌多 → 正） */
  bluffAdd: number;
  /** 价值下注放宽（对手跟注多 → 正） */
  valueAdd: number;
}

export function createStyleBot(opts: {
  persona: Persona;
  difficulty: Difficulty;
  name?: string;
}): Bot {
  const persona = PERSONAS[opts.persona];
  const diff = DIFFICULTY[opts.difficulty];
  const exploit = persona.exploit * diff.exploit;
  // 尺度破绽：easy 全泄露；hard 全干净；normal 看角色
  const sizingTell =
    opts.difficulty === "easy" ? true : opts.difficulty === "hard" ? false : persona.postflop.sizingTell;
  const leakPerTier = diff.leakPerTier ?? persona.think.leakPerTier;

  // —— 跨手状态（只用 onHandEnd 的公开 Observation 更新）——
  const oppTrackers = new Map<SeatIndex, StatsTracker>();
  let tiltHands = 0;
  let tiltLevel = 0; // 0..1，逐手线性恢复
  let tiltPending = 0; // onHandEnd 里记下的待判定 tilt 强度

  function feedOpponents(obs: Observation): void {
    const rec: PublicHandRecord = {
      handId: obs.handId,
      button: obs.button,
      bigBlind: obs.bigBlind,
      events: [...obs.events],
    };
    const start = obs.events.find((e) => e.type === "hand-start");
    if (!start || start.type !== "hand-start") return;
    for (const s of start.seats) {
      if (s.seat === obs.seat) continue;
      let t = oppTrackers.get(s.seat);
      if (!t) {
        t = new StatsTracker(s.seat);
        oppTrackers.set(s.seat, t);
      }
      t.add(rec);
    }
  }

  /** 本手净输赢（bb 数），只用公开事件：投入 − award − 退回 */
  function ownNetBb(obs: Observation): number {
    let invested = 0;
    let ret = 0;
    let award = 0;
    const streetCommitted = new Map<Street, number>();
    for (const e of obs.events) {
      if (e.type === "post-blind" && e.seat === obs.seat) invested += e.amount;
      else if (e.type === "action" && e.seat === obs.seat && e.action.type !== "fold" && e.action.type !== "check") {
        const prev = streetCommitted.get(e.street) ?? 0;
        invested += e.committed - prev;
        streetCommitted.set(e.street, e.committed);
      } else if (e.type === "uncalled-return" && e.seat === obs.seat) ret += e.amount;
      else if (e.type === "award" && e.seat === obs.seat) award += e.amount;
    }
    return (award + ret - invested) / obs.bigBlind;
  }

  /** 对手建模 → 本决策的修正项（exploit=0 时全零：easy 不调整） */
  function opponentMods(obs: Observation, ctx: Ctx): OppMods {
    const zero: OppMods = { foldToCall: 0, foldToRaise: 0, raiseToCall: 0, bluffAdd: 0, valueAdd: 0 };
    if (exploit <= 0) return zero;
    const m: OppMods = { ...zero };
    // 翻前：面对加注时看开池者的 foldToThreeBet / 整体紧度
    if (obs.street === "preflop" && ctx.lastAggressor >= 0) {
      const t = oppTrackers.get(ctx.lastAggressor)?.stats();
      if (t && t.hands >= 20) {
        const f3 = t.foldToThreeBet.value;
        if (f3 !== null && t.foldToThreeBet.den >= 4) {
          // 对手被 3bet 弃牌多 → 多诈唬 3bet；弃牌少 → 少偷
          m.foldToRaise += exploit * 0.25 * (f3 - 0.55);
          m.raiseToCall += exploit * 0.2 * Math.max(0, 0.45 - f3);
        }
        // 对手整体越紧（VPIP 低），我们的跟注越收
        const v = t.vpip.value;
        if (v !== null) m.foldToCall += exploit * 0.1 * (v - 0.3);
      }
    }
    // 翻后：活着对手的平均 foldToCbet → 诈唬/价值修正
    if (obs.street !== "preflop" && ctx.liveOpponents.length > 0) {
      let sum = 0;
      let n = 0;
      for (const s of ctx.liveOpponents) {
        const t = oppTrackers.get(s)?.stats();
        if (t && t.hands >= 15 && t.foldToCbet.den >= 3 && t.foldToCbet.value !== null) {
          sum += t.foldToCbet.value;
          n++;
        }
      }
      if (n > 0) {
        const avg = sum / n;
        m.bluffAdd += exploit * 0.5 * (avg - 0.45); // 弃牌多 → 多诈唬
        m.valueAdd += exploit * 0.4 * Math.max(0, 0.4 - avg); // 跟注多 → 多价值少诈唬已含
      }
    }
    return m;
  }

  // —— 翻前 ——

  function decidePreflop(obs: Observation, ctx: Ctx, rng: Rng, mods: OppMods, tiltBoost: number): { kind: string; allin: boolean; hc: HandClass; spotKnown: boolean } {
    const hole = obs.holeCards!;
    const hc = handClassOf(hole[0], hole[1]);
    const spot = classifyPreflopSpot(obs);
    if (spot) {
      const freqs = adjustedFreqs(spot, hc, persona, mods, diff.leakScale);
      // tilt：范围变松更凶
      if (tiltBoost > 0) {
        const f = freqs.fold ?? 0;
        const addR = f * 0.35 * tiltBoost;
        const addC = (f - addR) * 0.45 * tiltBoost;
        freqs.raise = (freqs.raise ?? 0) + addR;
        freqs.call = (freqs.call ?? 0) + addC;
        freqs.fold = Math.max(0, f - addR - addC);
      }
      const kind = pick(rng, [
        ["raise", freqs.raise ?? 0],
        ["allin", freqs.allin ?? 0],
        ["call", freqs.call ?? 0],
        ["fold", freqs.fold ?? 0],
      ]);
      return { kind: kind === "allin" ? "raise" : kind, allin: kind === "allin", hc, spotKnown: true };
    }
    const kind = fallbackPreflop(ctx, preflopTier(hole), hc, persona.fallback, rng, tiltBoost);
    return { kind, allin: false, hc, spotKnown: false };
  }

  function preflopSize(obs: Observation, ctx: Ctx, kind: string, allin: boolean, spotKnown: boolean): number {
    const la = obs.legal!;
    if (allin) return la.betRange!.max;
    const spot = spotKnown ? classifyPreflopSpot(obs) : null;
    const table = spot ? getPreflopTable(spot) : null;
    if (table?.raiseSizeBb !== undefined) {
      // 表里的绝对 bb 数；有人 limp/跟注时每多一人 +1bb
      const extra = ctx.limpers + ctx.callersVsRaise;
      return toAmount(la, (table.raiseSizeBb + extra) * ctx.bb);
    }
    // 兜底：开池 3bb（每 limper +1bb），再加注按最高注倍数
    if (ctx.preflopRaises === 0) return toAmount(la, 3 * ctx.bb + ctx.limpers * ctx.bb);
    return toAmount(la, maxCommitted(obs) * 2.4);
  }

  // —— 翻后 ——

  function decidePostflop(obs: Observation, ctx: Ctx, rng: Rng, mods: OppMods, tiltBoost: number): { action: Action; strength: Strength } {
    const hole = obs.holeCards!;
    const pf = analyze(hole, obs.board);
    let strength = pf.strength;
    const cfg = persona.postflop;

    // 角色绑定错误：鱼高估顶对（中踢脚顶对当强牌打）
    if (cfg.topPairOvervalue && pf.topPair && strength === "medium") strength = "strong";
    // tilt：自我感觉强度上调一档（更凶）
    if (tiltBoost > 0.5 && strength !== "monster" && strength !== "air") {
      strength = strength === "weak" ? "medium" : strength === "medium" ? "strong" : strength;
    }

    const la = obs.legal!;
    const wet = wetness(obs.board);
    const isRiver = obs.street === "river";

    // 诈唬概率：weak/air 主动下注时的基础值 + 角色修正
    let bluffAdd = mods.bluffAdd;
    if (wet > 0.4) bluffAdd += cfg.wetBluff * wet; // 湿面加成（疯子）
    if (isRiver) bluffAdd += cfg.riverBluff - 0.3; // 河牌系数：rock -0.18, maniac +0.45, reg +0.1
    bluffAdd += tiltBoost * 0.15;

    // 边缘决策的胜率修正：老手和 hard 看赔率，鱼不看（追听牌）
    let equity: number | null = null;
    const needEquity = ctx.facingBet ? ctx.callAmount / (ctx.pot + ctx.callAmount) : 0;
    const borderline = ctx.facingBet && (strength === "weak" || strength === "medium" || strength === "air");
    // 老手和 hard 难度用胜率校验赔率；鱼/岩石/easy 凭感觉打（错误是画像的一部分）
    const useEquity = opts.persona === "reg" || opts.difficulty === "hard";
    if (borderline && useEquity && !cfg.chaseDraws) {
      equity = equityVsRandom(hole, obs.board, rng, 28);
    }

    if (!ctx.facingBet) {
      let p = cfg.betProb[strength];
      if (strength === "weak" || strength === "air") p += bluffAdd;
      if (strength === "medium" || strength === "strong") p += mods.valueAdd + tiltBoost * 0.1;
      if (isRiver && (strength === "weak" || strength === "air")) {
        // 河牌诈唬率单独受 riverBluff 控制
        p = cfg.betProb[strength] * (cfg.riverBluff / 0.4) + mods.bluffAdd + tiltBoost * 0.1;
      }
      // 翻牌圈 c-bet：翻前最后加注者、前面没人下注时整体更愿意持续下注
      if (obs.street === "flop" && ctx.isPfr) p += cfg.cbetBoost;
      p = clamp01(p);
      const kind = pick(rng, [
        ["bet", p],
        ["check", 1 - p],
      ]);
      if (kind === "bet" && la.betRange) {
        const want = postflopBetSize(ctx, strength, cfg, rng);
        return { action: { type: la.betRange.kind, to: toAmount(la, want) }, strength };
      }
      return {
        action: la.canCheck ? { type: "check" } : ctx.callAmount > 0 ? { type: "call" } : { type: "fold" },
        strength,
      };
    }

    // 面对下注
    const f = cfg.facing[strength];
    let raise = f.raise;
    let call = f.call;
    if (pf.draw > 0 && strength !== "monster") {
      // 听牌：鱼不看赔率硬追；其他人按普通加成
      call = clamp01(call + (cfg.chaseDraws ? 0.28 : 0.1) * pf.draw);
    }
    // 转牌顶不住就丢（坚果不丢；强牌只打一半折扣）
    if (obs.street === "turn" && strength !== "monster") call *= strength === "strong" ? (1 + cfg.turnCallFactor) / 2 : cfg.turnCallFactor;
    if (isRiver) {
      // 河牌单独建模：按牌力分档；坚果不弃（跟注 = 1 − 加注）
      call = strength === "monster"
        ? 1 - raise
        : clamp01(cfg.riverCall[strength] + cfg.callDown + tiltBoost * 0.1);
      const faceFrac = ctx.callAmount / Math.max(1, ctx.pot - ctx.callAmount);
      if (strength !== "monster") {
        // 尺度越大越不敢跟：半池以上每多 1 倍底池跟注率降约 35%
        call *= Math.max(0.35, 1 - 0.35 * Math.max(0, faceFrac - 0.5));
        // 半池以上的大注再额外收敛（跟注站也会尊重大注）
        if (faceFrac >= 0.5) call *= cfg.riverBigCallFactor;
      }
      if (strength === "air") call = Math.min(call, cfg.riverAirCap);
    }
    // 大注折扣（chaseDraws 的鱼对听牌部分不折扣）
    if (ctx.callAmount >= cfg.bigBet * ctx.pot && strength !== "monster" && !isRiver) {
      const factor = cfg.chaseDraws && pf.draw > 0 ? Math.max(cfg.bigBetFactor, 0.85) : cfg.bigBetFactor;
      call *= factor;
      raise *= cfg.bigBetFactor;
    }
    // 胜率校验：老手/hard 用胜率砍不划算的跟注
    if (equity !== null && equity + 0.06 < needEquity) {
      call *= 0.25;
      raise *= 0.5;
    }
    // 对手跟注多 → 少诈唬加注
    if (strength === "weak" || strength === "air") raise = clamp01(raise + mods.bluffAdd * 0.5);
    if (ctx.checkedEarlier) raise *= cfg.checkRaise;

    const kind = pick(rng, [
      ["raise", raise],
      ["call", call],
      ["fold", Math.max(0, 1 - raise - call)],
    ]);
    if (kind === "raise" && la.betRange) {
      const want = maxCommitted(obs) * cfg.raiseMult;
      return { action: { type: la.betRange.kind, to: toAmount(la, want) }, strength };
    }
    if (kind === "call") return { action: { type: "call" }, strength };
    if (kind === "raise") return { action: { type: "call" }, strength }; // 不能加注就跟
    return { action: { type: "fold" }, strength };
  }

  /** 翻后下注尺度：tell 跟牌力走（含反尺度打散），clean 由 rng 从固定档选（与牌力无关） */
  function postflopBetSize(ctx: Ctx, strength: Strength, cfg: PostflopCfg, rng: Rng): number {
    if (cfg.overbetProb > 0 && rng.next() < cfg.overbetProb) return ctx.pot * 1.3;
    let sizeKey = strength;
    if (sizingTell && cfg.reverseSizingProb > 0 && rng.next() < cfg.reverseSizingProb) {
      sizeKey = REVERSE_SIZING[sizeKey];
    }
    const mult = sizingTell
      ? cfg.sizing[sizeKey]
      : cfg.cleanSizes[Math.floor(rng.next() * cfg.cleanSizes.length)]!;
    return Math.max(ctx.bb, ctx.pot * mult);
  }

  // —— 思考时间 ——

  function thinkMs(ctx: Ctx, hard: boolean, easyDecision: boolean, strengthIdx: number, rng: Rng): number {
    const t = persona.think;
    let ms: number;
    if (leakPerTier > 0) {
      // 泄露牌力：强牌想得久（怎么多赢点），垃圾牌秒弃
      ms = easyDecision ? t.fastMs : hard ? t.slowMs : t.baseMs;
      ms += strengthIdx * leakPerTier;
    } else {
      // 刻意不带信息：时间只跟局面复杂度（底池、是否面临加注）走
      ms = t.baseMs + Math.min(700, (ctx.pot / ctx.bb) * 18) + (ctx.facingBet ? 300 : 0);
    }
    ms += rng.next() * t.jitterMs;
    return Math.round(Math.max(500, Math.min(4000, ms)));
  }

  return {
    kind: `style:${opts.persona}`,
    name: opts.name ?? persona.label,
    decide(obs: Observation, rng: Rng): BotDecision {
      const la = obs.legal;
      if (!la || !obs.holeCards) return { action: { type: "fold" }, thinkMs: 500 };
      // tilt 判定在进入本手第一个决策时掷骰（rng 只在这里有）
      if (tiltPending > 0) {
        if (rng.next() < persona.tilt.prob * diff.tiltProb * Math.min(1, tiltPending)) {
          tiltHands = persona.tilt.hands;
          tiltLevel = Math.min(1, tiltPending);
        }
        tiltPending = 0;
      }
      const tiltBoost = tiltHands > 0 ? tiltLevel : 0;

      const ctx = makeCtx(obs);
      const mods = opponentMods(obs, ctx);

      if (obs.street === "preflop") {
        const d = decidePreflop(obs, ctx, rng, mods, tiltBoost);
        const kind = d.kind === "raise" && !la.betRange ? "call" : d.kind; // 加注被锁就退成跟注
        let action: Action;
        if (kind === "raise" && la.betRange) {
          action = { type: la.betRange.kind, to: preflopSize(obs, ctx, kind, d.allin, d.spotKnown) };
        } else if (kind === "call") {
          action = ctx.callAmount > 0 ? { type: "call" } : la.canCheck ? { type: "check" } : { type: "fold" };
        } else if (kind === "check") {
          action = la.canCheck ? { type: "check" } : ctx.callAmount > 0 ? { type: "call" } : { type: "fold" };
        } else {
          action = la.canCheck && ctx.callAmount === 0 ? { type: "check" } : { type: "fold" };
        }
        const score = gtoScore(d.hc);
        const easyDecision = action.type === "fold" || action.type === "check" || score > 8;
        const hard = action.type === "call" || (action.type === "raise" && score < 5);
        return { action, thinkMs: thinkMs(ctx, hard, easyDecision, scoreIdx(score), rng) };
      }

      const d = decidePostflop(obs, ctx, rng, mods, tiltBoost);
      const sIdx = STRENGTH_IDX[d.strength];
      const easyDecision = d.action.type === "fold" || d.strength === "monster";
      const hard = d.strength === "medium" || (d.strength === "weak" && ctx.callAmount < ctx.pot * 0.5);
      return { action: d.action, thinkMs: thinkMs(ctx, hard, easyDecision, sIdx, rng) };
    },

    onHandEnd(obs: Observation): void {
      feedOpponents(obs);
      if (tiltHands > 0) {
        tiltHands--;
        tiltLevel = tiltHands / persona.tilt.hands; // 线性恢复
      }
      const net = ownNetBb(obs);
      if (net <= -persona.tilt.lossBb) {
        tiltPending = Math.max(tiltPending, Math.min(1.5, -net / (persona.tilt.lossBb * 2)));
      }
    },
  };
}

/** GTO 分 → 0..4 档（思考时间泄露用；不是牌力分档） */
function scoreIdx(score: number): number {
  if (score >= 10) return 4;
  if (score >= 6) return 3;
  if (score >= 3) return 2;
  if (score >= 1) return 1;
  return 0;
}
