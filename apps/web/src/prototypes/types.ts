// 原型固定局面的数据形状。由 fixtures/gen.ts 生成 fixtures.json，运行时只读。
// 所有数字都来自 @pp/strategy 的公式、@pp/evaluator 的胜率/牌力，或 @pp/solver 的 WASM 求解结果。

export type ActionKind = "fold" | "check" | "call" | "bet" | "raise" | "allin";

export interface ActionDef {
  kind: ActionKind;
  amount?: number;
}

/** 单个具体组合的策略（solver 输出）。 */
export interface SolverHand {
  /** 四字符牌面，例如 "Kd8d" */
  hand: string;
  /** 起手牌类别，例如 "K8s" */
  cls: string;
  freqs: number[];
  evs: number[];
  ev: number;
}

/** 同一类别的多个组合聚合后的策略。 */
export interface ClassAgg {
  /** 该类别在当前节点还剩几个组合（被牌面挡掉的组合不计） */
  combos: number;
  freqs: number[];
  evs: number[];
  /** 期望值（筹码） */
  ev: number;
}

export interface SolverNode {
  player: "oop" | "ip";
  actions: ActionDef[];
  /** 具体组合，点击热力图格子时展示 */
  hands: SolverHand[];
  /** 类别 → 聚合策略 */
  classes: Record<string, ClassAgg>;
}

export interface Mix {
  fold?: number;
  check?: number;
  call?: number;
  bet?: number;
  raise?: number;
  allin?: number;
}

/** 一个强度档的汇总，用于简明的档位条形图和范围对比。 */
export interface TierAgg {
  key: string;
  label: string;
  /** 该档里的加权组合数（可能是小数，按范围权重算） */
  combos: number;
  /** 该档里的起手牌类别数 */
  classes: number;
  /** 该档的动作配比（已归一化） */
  mix: Mix;
}

/** 一段范围快照：热力图 / 范围对比 / 复盘共用。 */
export interface RangeSnapshot {
  label: string;
  /** 数据来源说明，界面上会显示在角标里 */
  source: string;
  actions: ActionDef[];
  classes: Record<string, ClassAgg>;
  tiers: TierAgg[];
  /** 加权组合总数 */
  combos: number;
}

export interface EquityDist {
  /** 20 个 5% 宽的分桶，从左到右 0%..100% */
  bins: number[];
  mean: number;
  samples: number;
  labelA: string;
  labelB: string;
  /** 抽样方式（显示在"怎么算"里） */
  method: string;
}

export interface HeroFreq {
  kind: ActionKind;
  amount?: number;
  freq: number;
  /** 该动作的 EV（筹码）；翻前表没有 EV 时为 null */
  ev: number | null;
}

export interface OutsGroup {
  key: "flush" | "straight";
  label: string;
  cards: string[];
  dirty: string[];
}

export interface Ledger {
  trials: number;
  equity: number;
  wins: number;
  losses: number;
  winAmount: number;
  loseAmount: number;
  plus: number;
  minus: number;
  net: number;
  perHand: number;
}

export interface SolverMeta {
  tree: string;
  pot: number;
  stack: number;
  iterations: number;
  exploitabilityPct: number;
  /** 范围说明 */
  ranges: string;
}

export interface FixtureA {
  kind: "A";
  title: string;
  hero: [string, string];
  board: string[];
  riverCard: string;
  pot: number;
  bet: number;
  stack: number;
  bb: number;
  unseen: number;
  outs: number;
  cleanOuts: number;
  dirtyOuts: number;
  outGroups: OutsGroup[];
  outsGrid: { known: string[]; out: string[]; dirty: string[] };
  equityOuts: number;
  potOdds: number;
  ruleOf24: number;
  ruleOf24Diff: number;
  ledger: Ledger;
  equityVsBetRange: number;
  equityVsRange: number;
  node: SolverNode;
  opponentNode: SolverNode;
  heroFreqs: HeroFreq[];
  tiersHero: TierAgg[];
  tiersOpp: TierAgg[];
  rangeEquity: EquityDist;
  solver: SolverMeta;
  counterfactual: {
    noFlushOuts: number;
    noFlushEquity: number;
    noFlushVerdict: string;
    bigBet: number;
    bigBetNeeded: number;
    bigBetVerdict: string;
    criticalBet: number;
  };
}

export interface PreflopCell {
  fold: number;
  call: number;
  raise: number;
}

export interface FixtureB {
  kind: "B";
  title: string;
  hero: [string, string];
  heroClass: string;
  board: string[];
  pot: number;
  openSize: number;
  callSize: number;
  threeBetSize: number;
  bb: number;
  tableId: string;
  source: string;
  heroEquity: number;
  /** 整张 169 类别的 Leakproof 表（vs-rfi BB vs BTN） */
  table: Record<string, PreflopCell>;
  heroFreqs: HeroFreq[];
  /** 全表按组合加权的动作配比 */
  rangeMix: { fold: number; call: number; raise: number };
  tiers: TierAgg[];
  compareA: TierAgg[];
  compareB: TierAgg[];
  rangeEquity: EquityDist;
  openSizeBb: number;
  threeBetBb: number;
}

export interface FixtureC {
  kind: "C";
  title: string;
  hero: [string, string];
  board: string[];
  pot: number;
  stack: number;
  bb: number;
  node: SolverNode;
  opponentNode: SolverNode;
  heroFreqs: HeroFreq[];
  equityVsRange: number;
  tiersHero: TierAgg[];
  tiersOpp: TierAgg[];
  rangeEquity: EquityDist;
  solver: SolverMeta;
}

export interface DecisionPoint {
  key: string;
  street: string;
  actor: "hero" | "villain";
  title: string;
  action: string;
  amount?: number;
  available: boolean;
  gto: HeroFreq[];
  evLossChips: number | null;
  evLossBb100: number | null;
  rating: "最佳" | "可接受" | "失误" | "大错" | null;
  mixed: boolean;
  note: string;
}

export interface StreetReplay {
  key: string;
  label: string;
  board: string[];
  potBefore: number;
  potAfter: number;
  equity: number;
  equityExact: boolean;
  events: { actor: "hero" | "villain"; text: string }[];
  range: RangeSnapshot;
  /** 同一街的另一方范围（有求解数据时显示「我 / 对手」切换） */
  rangeAlt?: RangeSnapshot;
  decisions: DecisionPoint[];
}

export interface ReplayCounterfactual {
  pot: number;
  equity: number;
  minBet: number;
  maxBet: number;
  step: number;
  criticalBet: number;
  currentBet: number;
}

export interface ReplayFixture {
  hero: [string, string];
  bb: number;
  streets: StreetReplay[];
  counterfactual: ReplayCounterfactual;
  note: string;
}

export type AnyFixture = FixtureA | FixtureB | FixtureC;

export interface Fixtures {
  generatedBy: string;
  a: FixtureA;
  b: FixtureB;
  c: FixtureC;
  replay: ReplayFixture;
}
