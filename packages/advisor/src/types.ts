// @pp/advisor 公开类型：策略调度层（PLAN 7.1）的输入输出与注入接口。
// 四层来源：L1 翻前表 / L2 翻牌解库 / L3 转河实时求解 / L4 启发式。
// 解库与求解器都通过这里的接口注入（测试可用假实现；默认实现见 advisor.ts 里
// 对 @pp/solver 的 loadFlopSolution / solve 的薄封装）。
import type { Observation, SeatIndex } from "@pp/engine";
import type { Card, Rng, WeightedCombo } from "@pp/evaluator";
import type { CoachData, SpotStrategy, StrategyActionView, StrategySource } from "@pp/coach";
import type {
  FlopSolution,
  LoadSolutionOptions,
  SessionStatus,
  SolveInput,
  SolveResult,
  SolveSpec,
} from "@pp/solver";
import type { Position6 } from "@pp/strategy";

/** 组合级加权范围（与 @pp/evaluator 的 WeightedCombo 一致：weight ∈ (0,1]）。 */
export type WeightedRange = WeightedCombo[];

/** 解库查询结果（对应 loadFlopSolution 的返回）。 */
export interface FlopSolutionHit {
  /** 翻牌与代表翻牌同构（花色置换即精确解）；false 为近似翻牌。 */
  exact: boolean;
  /** 代表翻牌的具体花色（库文件名）。 */
  flop: Card[];
  solution: FlopSolution;
}

/** 翻牌解库访问接口（PLAN 7.3：静态文件 / IndexedDB 缓存 / 测试注入）。 */
export interface SolveLibLike {
  load(scenarioId: string, flop: readonly Card[]): Promise<FlopSolutionHit>;
}

/**
 * 渐进求解会话（@pp/solver SolverSession 的同形接口；假实现可注入）。
 * 快照在未收敛时 evs 为空、ev 为 0（只有频率）。
 */
export interface SolverSessionLike {
  step(iters: number): Promise<SessionStatus>;
  snapshot(): Promise<SolveResult>;
  dispose(): void | Promise<void>;
}

/** 实时求解器接口（PLAN 7.2：postflop-solver WASM；测试注入假实现）。 */
export interface SolverLike {
  solve(input: SolveInput): Promise<SolveResult>;
  /** 可选：按显式规格求解（含 expandDepth/compression）；缺省时用 solve()。 */
  solveSpec?(spec: SolveSpec): Promise<SolveResult>;
  /**
   * 可选：开渐进求解会话（T-19：发牌即预热 + 后台持续迭代）。
   * 缺省时调度层走一次性 solve/solveSpec 路径。
   */
  startSession?(spec: SolveSpec): Promise<SolverSessionLike>;
  /**
   * 可选：预估本次求解将分配的存储内存（字节）。
   * 不提供时调度层用内置的按组合数估算模型（见 ranges.ts estimateSolveBytes）。
   */
  estimateMemory?(input: SolveInput): number | Promise<number>;
}

/** data/scenarios/6max-100bb.yaml 中一个翻后单挑场景（解库/求解的模板）。 */
export interface ScenarioSpec {
  id: string;
  /** srp = 单次加注底池；3bet = 3bet 底池。 */
  kind: "srp" | "3bet";
  /** 翻牌圈开始时的底池与有效筹码（整数筹码）。 */
  pot: number;
  effectiveStack: number;
  betTree?: string;
  /** 翻后先行动方（小位先动）与其翻前角色（"raise"=进攻方/"call"=跟注方）。 */
  oop: { pos: Position6; action: string };
  /** 翻后后行动方。 */
  ip: { pos: Position6; action: string };
}

export interface AdvisorLimits {
  /** L3 单次求解的预估内存上限（字节），默认 1 GiB；超限降级 lite 树或 L4。 */
  maxMemoryBytes?: number;
  /** L3 双方范围组合数之和的硬上限（兜底阈值），默认 3000。 */
  maxCombosTotal?: number;
  /** 场景匹配的 pot 相对容差（|pot−scen.pot|/scen.pot），默认 0.15。 */
  scenarioPotTolerance?: number;
  /** 场景匹配的有效筹码相对容差，默认 0.15。 */
  scenarioStackTolerance?: number;
  /** 传给求解器的参数（默认 target 0.5%pot、maxIterations 600、expandDepth 2）。 */
  solve?: {
    targetExploitabilityPct?: number;
    maxIterations?: number;
    expandDepth?: number;
    /** 转牌单次求解时间预算（毫秒，默认 5000）：advise 最多再等这么久后取当前快照。 */
    turnMsBudget?: number;
    /** 河牌单次求解时间预算（毫秒，默认 800）。 */
    riverMsBudget?: number;
    /**
     * 渐进会话每批连续迭代数（默认 4）：批与批之间让出事件循环。
     * 批越大可剥削度检查越稀、收敛越快，但单批阻塞越久；反之响应越平滑。
     */
    stepBatchIters?: number;
  };
  /** L4 权益蒙特卡洛迭代数（默认 4000）。 */
  equityIterations?: number;
}

export interface AdvisorDeps {
  /** 解库接口；缺省用 @pp/solver loadFlopSolution（配 solveLibOptions）。 */
  solveLib?: SolveLibLike;
  /**
   * 求解器接口；缺省用 @pp/solver solve/solveSpec。
   * 显式传 null = 本部署不跑实时求解（PLAN 9.3 服务端约束），转/河一律 L4。
   */
  solver?: SolverLike | null;
  limits?: AdvisorLimits;
  /** 场景清单；缺省读 data/scenarios/6max-100bb.yaml（可用 registerScenarios 预注册）。 */
  scenarios?: ScenarioSpec[];
  /** 默认解库实现的参数（库名 "main"/"sample"、自定义 baseDir）。 */
  solveLibOptions?: LoadSolutionOptions;
  /** 点评数据（L4 启发式的规则表与理由表）；缺省 loadCoachData()。 */
  coachData?: CoachData;
  /** L4 权益计算的随机源；缺省 cryptoRng()。 */
  rng?: Rng;
}

export interface AdviceTiming {
  /** advise() 总耗时（毫秒）。 */
  totalMs: number;
  /** 其中等待求解器的耗时。 */
  solveMs: number;
}

/** advise() 的返回：当前决策点的统一策略视图 + 来源层 + 双方当前加权范围。 */
export interface Advice {
  spot: SpotStrategy;
  /** = spot.source。 */
  layer: StrategySource;
  /** spot.approximate || offGtoLine。 */
  approx: boolean;
  /** 近似原因列表（= spot.approximations + 偏离线说明）。 */
  approximations: string[];
  /** 仅命中固定兜底（无解库/范围表/具体规则）：UI 应隐藏频率百分比、不评级、不计 EV。 */
  fallback?: boolean;
  /** 兜底局面的经验参考文案（fallback 为 true 时给出）。 */
  ruleOfThumb?: string;
  /** 行动历史里出现过策略树外的动作/尺度兜底（偏离 GTO 线）。 */
  offGtoLine: boolean;
  /** 每个仍在牌局中的座位的当前加权范围（已扣公共牌；对手范围另扣 hero 底牌）。 */
  ranges: Record<SeatIndex, WeightedCombo[]>;
  /** L3 实时求解的当前可剥削度（底池 %）；非 L3 结果无此字段。 */
  exploitabilityPct?: number;
  /** L3 实时求解已跑的迭代数；非 L3 结果无此字段。 */
  iterations?: number;
  /** 翻后场景追踪信息；用于训练诊断。 */
  scenarioId?: string;
  headsUp?: boolean;
  libHit?: boolean;
  timing: AdviceTiming;
  /**
   * 当前决策点上「行动方整个范围」每个组合的策略（热力图/范围对比用，2026-11-14 约定，T-28 填）。
   * L1（翻前表）/L2/L3 给出；L4 没有 → 省略。
   */
  rangeStrategy?: RangeStrategy;
}

/** 行动方整段范围在当前节点的策略（与 Advice.spot.actions 同一组动作、同一顺序）。 */
export interface RangeStrategy {
  actions: StrategyActionView[];
  hands: {
    /** 四字符组合，例如 "Kd8d"。 */
    combo: string;
    /** 该组合在到达此节点时的范围权重 (0,1]。 */
    weight: number;
    /** 与 actions 对齐的频率。 */
    freqs: number[];
    /** 与 actions 对齐的 EV（筹码）；L1 无 EV → null。 */
    evs: number[] | null;
  }[];
}

export interface Advisor {
  /**
   * 对 heroSeat 的当前决策点给出策略。要求 obs 是 heroSeat 视角、
   * 且轮到他行动（obs.legal 非空）；否则抛错。
   */
  advise(obs: Observation, heroSeat?: SeatIndex): Promise<Advice>;
  /**
   * 预热：把当前局面需要的解库文件/L3 子博弈求解在后台跑起来（命中缓存后
   *  advise 立即返回）。牌一发下来就调用（PLAN 7.2）。尽力而为，不抛错。
   */
  prewarm(obs: Observation): void;
  /** 释放本 advisor 持有的渐进求解会话和缓存；服务端销毁房间时调用。 */
  dispose?(): void;
}
