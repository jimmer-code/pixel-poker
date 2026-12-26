// 游戏控制器：纯 TS，不依赖 React / Pixi。异步主循环 + 可注入时钟，Node 里可单测。
// AI 公平性（PLAN 6.4.1）：Bot 只拿到 observe() 的 Observation，控制器从不把 TableState 传出去。
// 随机性同样分流（T-41）：发牌走 dealRng，Bot 每次决策只拿到由 decideRng 派生的只读子流。
import {
  botView,
  createNoviceBot,
  isLegalAction,
  type Bot,
  type BotDecision,
} from "@pp/bots";
import {
  applyAction,
  createTable,
  handHistory,
  legalActions,
  observe,
  sitDown,
  standUp,
  startHand,
  type Action,
  type LegalActions,
  type Observation,
  type PublicEvent,
  type SeatIndex,
  type Street,
  type TableState,
} from "@pp/engine";
import type { Advisor, Advice } from "@pp/advisor";
import type { DecisionReview, Explanation, ExplainMode } from "@pp/explain";
import { deriveRng, describeHand, splitRng, type Card, type Rng } from "@pp/evaluator";
import { DEFAULT_ROSTER, rosterBots, seatNickname } from "./roster";
import { browserGtoAdvisor } from "./gto";
import { explainForHud, reviewForHud } from "../hud/explain";
import { saveHandRecord, type DecisionRecord } from "../review/record";
import type { SeatStyle } from "../table/seatStyle";
import { makeSpotFromObs, noteTrainingDrop, recordDecision } from "../training/store";
import { autoAssistForDecision } from "../training/assist";
import type { AssistLevel } from "../settings";
import { tr } from "../i18n";

export type Speed = "slow" | "normal" | "fast" | "max";

export const SPEED_LABELS: Record<Speed, string> = {
  slow: tr("Slow", "慢"),
  normal: tr("Normal", "正常"),
  fast: tr("Fast", "快"),
  max: tr("Instant", "极速"),
};

/** 所有等待（思考、发牌、摊牌展示）都乘这个系数；极速 = 完全不等待。 */
export const SPEED_FACTOR: Record<Speed, number> = {
  slow: 1.6,
  normal: 1,
  fast: 0.45,
  max: 0,
};

/** Hero 弃牌后自动快进剩余动作的等待系数（仅缩短等待，不改决策和 RNG）。 */
export const FAST_FORWARD_FACTOR = 0.1;

// 一手结束停 6 秒展示结果（2026-11-15 试玩：2 秒太快，摊牌和「复盘这手」一闪而过）；
// 玩家可以点「下一手」提前继续。自动打牌仍按 2 秒。
const HAND_END_MS = 6000;
const HAND_END_AUTOPLAY_MS = 2000;
const DEAL_MS = 280;
const HERO_SEAT: SeatIndex = 0;
/** 异步 Bot（GTO）单次决策的墙钟上限：超时退回同步 decide（同 apps/server room.ts 契约）。 */
const ASYNC_DECIDE_TIMEOUT_MS = 10_000;

export interface SeatView {
  seat: SeatIndex;
  name: string;
  /**
   * 显式风格：本地自由桌由 Bot.kind（"novice" / "gto" / "style:rock"）解析而来；
   * 联机座位或旧复盘记录没有这个字段，界面退回按名字判断风格。
   */
  style?: SeatStyle;
  playerId: string;
  stack: number;
  committedThisStreet: number;
  folded: boolean;
  allIn: boolean;
  inHand: boolean;
  isHero: boolean;
  isButton: boolean;
  thinking: boolean;
  /** 已亮出的底牌：自己，或摊牌时亮出的对手。隐藏时为 null。 */
  holeCards: [Card, Card] | null;
  hasHoleCards: boolean;
  winnerAmount: number;
  /** 本手的盲注标记，来自公开的 post-blind 事件 */
  blind: "sb" | "bb" | null;
}

export interface ShowdownView {
  seat: SeatIndex;
  name: string;
  cards: [Card, Card];
  label: string;
}

export interface HandResult {
  handId: number;
  pot: number;
  bigBlind?: number;
  /** Hero 本手盈亏；筹码单位。 */
  heroProfit?: number;
  /** Hero 本手盈亏；bb 单位。 */
  heroProfitBb?: number;
  /** Hero 从本局开始累计盈亏；筹码单位。 */
  sessionProfit?: number;
  /** Hero 从本局开始累计盈亏；bb 单位。 */
  sessionProfitBb?: number;
  winners: { seat: SeatIndex; name: string; amount: number }[];
  showdowns: ShowdownView[];
  byFold: boolean;
}

export type GamePhase = "idle" | "running" | "hero" | "hand-end" | "rebuy" | "done" | "error";

export interface GameView {
  phase: GamePhase;
  handId: number;
  handsPlayed: number;
  autoplayTarget: number | null;
  errors: readonly string[];
  heroSeat: SeatIndex;
  seats: SeatView[];
  board: Card[];
  pot: number;
  street: Street;
  toAct: SeatIndex | null;
  waitingForHero: boolean;
  legal: LegalActions | null;
  button: SeatIndex | null;
  smallBlind: number;
  bigBlind: number;
  result: HandResult | null;
  heroStack: number;
  /** Hero 本局累计盈亏；筹码单位。 */
  sessionProfit?: number;
  /** Hero 本局累计盈亏；bb 单位。 */
  sessionProfitBb?: number;
  needsRebuy: boolean;
  /** Hero 已弃牌且本手仍在进行中；界面可显示跳过/快进按钮。 */
  heroOut?: boolean;
  done: boolean;
  /** 当前 hero 决策点的教学数据；UI 只读，建议异步返回前可能为空。 */
  advice?: Advice | null;
  explanation?: Explanation | null;
  coachObservation?: Observation | null;
  decisionReview?: DecisionReview | null;
  coachPending?: boolean;
  coachError?: string | null;
  coachMode?: ExplainMode;
  assistLevel?: AssistLevel;
  /** 辅助档位是否由能力模型自动决定。 */
  assistAuto?: boolean;
  /** 本手公开事件（hero 视角，牌桌组件用来显示每家本街最后的动作）。 */
  events?: readonly PublicEvent[];
}

export interface GameOptions {
  rng: Rng;
  /** 5 个对手 Bot（自由桌按选好的阵容创建）；不传就是 5 个 NoviceBot。 */
  bots?: Bot[];
  heroName?: string;
  startingStack?: number;
  /** 玩家座位的起始筹码，默认等于 startingStack（测试补码用）。 */
  heroStack?: number;
  /** 补码后的筹码，默认等于 startingStack。 */
  rebuyStack?: number;
  /** 每手开始前把所有座位补回起始筹码；训练标准局面默认可开启。 */
  resetStacksEachHand?: boolean;
  smallBlind?: number;
  bigBlind?: number;
  speed?: Speed;
  /** 自动打：玩家座位也交给 Bot，打满 hands 手后停下（调试参数 ?autoplay=）。 */
  autoplay?: { hands: number; bot?: Bot };
  /** 默认 true：Bot 输光自动补码，桌上始终 6 人。 */
  autoRebuyBots?: boolean;
  /** 截图调试：摊牌后停留更久，方便 Playwright 抓图。 */
  holdShowdownMs?: number | null;
  /** 测试注入的时钟，默认 setTimeout。 */
  sleep?: (ms: number) => Promise<void>;
  /**
   * 异步 Bot（GTO）单次决策的墙钟上限（毫秒），默认 10s。
   * 与 sleep 分离：它是安全兜底而不是动画节奏，注入的加速时钟不影响它。
   */
  asyncDecideTimeoutMs?: number;
  /** HUD advisor；浏览器未传时懒建，Node 单测不会创建 Worker。 */
  coachAdvisor?: Advisor | null;
  coachMode?: ExplainMode;
  assistLevel?: AssistLevel;
  coachEnabled?: boolean;
  /** 测试/诊断：每手正式发牌前回调所有座位的起始筹码。 */
  onHandStart?: (stacks: readonly number[]) => void;
}

/** 实现了可选异步接口的 Bot（GTO Bot 等），契约同 runner.ts / apps/server room.ts。 */
interface AsyncCapableBot extends Bot {
  decideAsync?(obs: Observation, rng: Rng): Promise<BotDecision>;
  onHandStart?(obs: Observation): void;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * 座位 → 兜底 Bot 的唯一工厂：始终是 NoviceBot（自动打的玩家座位也用它）。
 * 自由桌的真实阵容由 roster.ts 的 rosterBots() 按玩家选择创建。
 */
export function createSeatBot(seat: SeatIndex): Bot {
  const name = seat === HERO_SEAT ? tr("Autoplayer", "自动玩家") : seatNickname("novice", seat);
  return createNoviceBot({ name });
}

/** 没传 bots 时的默认自由桌：新手桌。 */
export function defaultBots(): Bot[] {
  return rosterBots(DEFAULT_ROSTER);
}

/** Bot.kind → 显式座位风格（自由桌传给牌桌做头像/标记）；认不出（测试注入的 Bot 等）返回 null。 */
export function seatStyleOfBot(bot: Bot): SeatStyle | null {
  if (bot.kind === "novice" || bot.kind === "gto") return bot.kind;
  const persona = bot.kind.startsWith("style:") ? bot.kind.slice("style:".length) : "";
  return persona === "rock" || persona === "maniac" || persona === "fish" || persona === "reg" ? persona : null;
}

export class GameController {
  readonly heroSeat = HERO_SEAT;
  readonly startingStack: number;
  readonly rebuyStack: number;
  /** 发牌流：只用于 startHand；Bot 永远拿不到（T-41）。 */
  private readonly dealRng: Rng;
  /** Bot 决策流：只用来派生每次决策的只读子流。 */
  private readonly decideRng: Rng;
  /** 决策序号，参与决策子流的派生 key（只影响 Bot 随机性，不影响牌）。 */
  private decideSeq = 0;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly bots = new Map<SeatIndex, Bot>();
  /** 座位 → 显式风格（只为牌桌展示，Bot 行为不读它）。 */
  private readonly seatStyles = new Map<SeatIndex, SeatStyle>();
  private readonly autoplayBot: Bot | null;
  private readonly autoplayHands: number | null;
  private readonly autoRebuyBots: boolean;
  private readonly heroAutoRebuy: boolean;
  private readonly resetStacksEachHand: boolean;
  private readonly onHandStartCallback: ((stacks: readonly number[]) => void) | null;
  private readonly holdShowdownMs: number | null;
  private readonly asyncDecideTimeoutMs: number;
  private readonly pendingAutoplayAdvice = new Set<Promise<void>>();
  private allowPendingTrainingRecords = false;
  private hudAdvisor: Advisor | null = null;
  private coachEnabled: boolean;
  private coachMode: ExplainMode;
  private assistLevel: AssistLevel;
  private assistAuto = true;
  private assistConfigured = false;
  private readonly autoAssistListener: (() => void) | null;
  private readonly manualAssistListener: (() => void) | null;
  private coachRequestId = 0;
  private coachObservation: Observation | null = null;
  private coachAdvice: Advice | null = null;
  private coachExplanation: Explanation | null = null;
  private coachDecisionReview: DecisionReview | null = null;
  private coachPending = false;
  private coachError: string | null = null;
  private coachLastAction: { handId: number; obs: Observation; action: Action; requestId: number } | null = null;
  private heroDecisions: DecisionRecord[] = [];
  private state: TableState;
  private speed: Speed;
  private running = false;
  private phase: GamePhase = "idle";
  private thinkingSeat: SeatIndex | null = null;
  private handsPlayed = 0;
  private errors: string[] = [];
  private result: HandResult | null = null;
  private sessionProfit = 0;
  private handStartHeroStack = 0;
  private done = false;
  private view: GameView;
  private listeners = new Set<() => void>();
  private heroResolve: ((a: Action | null) => void) | null = null;
  private rebuyResolve: (() => void) | null = null;

  constructor(opts: GameOptions) {
    const streams = splitRng(opts.rng);
    this.dealRng = streams.deal;
    this.decideRng = streams.decide;
    this.sleep = opts.sleep ?? defaultSleep;
    this.speed = opts.speed ?? "normal";
    this.startingStack = opts.startingStack ?? 100 * (opts.bigBlind ?? 2);
    this.rebuyStack = opts.rebuyStack ?? this.startingStack;
    this.autoRebuyBots = opts.autoRebuyBots ?? true;
    this.resetStacksEachHand = opts.resetStacksEachHand ?? false;
    this.onHandStartCallback = opts.onHandStart ?? null;
    this.autoplayHands = opts.autoplay?.hands ?? null;
    this.holdShowdownMs = opts.holdShowdownMs ?? null;
    this.asyncDecideTimeoutMs = opts.asyncDecideTimeoutMs ?? ASYNC_DECIDE_TIMEOUT_MS;
    // 自动打仍会在后台请求 advice 记录训练闭环，但不等待 HUD/solver 结果。
    this.coachEnabled = opts.coachEnabled ?? (typeof window !== "undefined" && opts.autoplay === undefined);
    this.hudAdvisor = opts.coachAdvisor ?? null;
    this.coachMode = opts.coachMode ?? "simple";
    this.assistLevel = opts.assistLevel ?? "L3";
    this.autoAssistListener = typeof globalThis.addEventListener === "function"
      ? () => {
          this.assistAuto = true;
          if (this.coachObservation && this.coachAdvice) void this.refreshAutoAssist(this.coachObservation, this.coachAdvice);
          this.emit();
        }
      : null;
    this.manualAssistListener = typeof globalThis.addEventListener === "function"
      ? () => {
          this.assistAuto = false;
          this.emit();
        }
      : null;
    if (this.autoAssistListener) globalThis.addEventListener("pixel-poker:coach-assist-auto", this.autoAssistListener);
    if (this.manualAssistListener) globalThis.addEventListener("pixel-poker:coach-assist-manual", this.manualAssistListener);
    if (this.manualAssistListener) globalThis.addEventListener("pixel-poker:coach-assist", this.manualAssistListener);
    this.autoplayBot = opts.autoplay
      ? (opts.autoplay.bot ?? createSeatBot(HERO_SEAT))
      : null;
    this.heroAutoRebuy = opts.autoplay != null;

    const bots = opts.bots ?? defaultBots();
    let table = createTable({
      maxSeats: 6,
      smallBlind: opts.smallBlind ?? 1,
      bigBlind: opts.bigBlind ?? 2,
    });
    table = sitDown(table, HERO_SEAT, {
      playerId: "hero",
      name: opts.heroName ?? tr("You", "玩家"),
      stack: opts.heroStack ?? this.startingStack,
    });
    for (let i = 0; i < 5; i++) {
      const bot = bots[i] ?? createSeatBot((i + 1) as SeatIndex);
      const seat = (i + 1) as SeatIndex;
      this.bots.set(seat, bot);
      const style = seatStyleOfBot(bot);
      if (style) this.seatStyles.set(seat, style);
      table = sitDown(table, seat, {
        playerId: `bot-${i + 1}`,
        name: bot.name,
        stack: this.startingStack,
      });
    }
    this.state = table;
    this.view = this.buildView();
  }

  // ---------- 外部接口 ----------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): GameView => this.view;

  getSpeed(): Speed {
    return this.speed;
  }

  setSpeed(speed: Speed): void {
    this.speed = speed;
    this.emit();
  }

  /** 设置 HUD 的显示层级；不重启牌局，当前决策点会按新模式重算讲解。 */
  configureCoach(opts: {
    enabled?: boolean;
    mode?: ExplainMode;
    assistLevel?: AssistLevel;
    advisor?: Advisor | null;
  }): void {
    if (opts.enabled !== undefined) this.coachEnabled = opts.enabled;
    if (opts.mode !== undefined) this.coachMode = opts.mode;
    if (opts.assistLevel !== undefined) {
      // TableScreen 首次同步本地默认值时不算一次新的手动选择；之后用户点档位才覆盖自动。
      if (this.assistConfigured && opts.assistLevel !== this.assistLevel) this.assistAuto = false;
      if (!this.assistConfigured && opts.assistLevel !== "L3") this.assistAuto = false;
      this.assistConfigured = true;
      this.assistLevel = opts.assistLevel;
    }
    if (opts.advisor !== undefined) this.hudAdvisor = opts.advisor;
    if (this.phase === "hero" && this.coachObservation && this.shouldRequestAdvice()) {
      this.coachRequestId += 1;
      this.coachAdvice = null;
      this.coachExplanation = null;
      this.coachPending = true;
      this.coachError = null;
      this.startCoachRequest(this.coachObservation, this.state.hand?.id ?? this.view.handId, this.coachRequestId);
    }
    this.emit();
  }

  getCoachSettings(): { enabled: boolean; mode: ExplainMode; assistLevel: AssistLevel } {
    return { enabled: this.coachEnabled, mode: this.coachMode, assistLevel: this.assistLevel };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.run();
  }

  stop(): void {
    this.running = false;
    if (this.autoAssistListener) globalThis.removeEventListener("pixel-poker:coach-assist-auto", this.autoAssistListener);
    if (this.manualAssistListener) globalThis.removeEventListener("pixel-poker:coach-assist-manual", this.manualAssistListener);
    if (this.manualAssistListener) globalThis.removeEventListener("pixel-poker:coach-assist", this.manualAssistListener);
    this.heroResolve?.(null);
    this.heroResolve = null;
    this.rebuyResolve?.();
    this.rebuyResolve = null;
    this.skippingHand = false;
    this.skipDelayResolve?.();
    this.skipDelayResolve = null;
    this.allowPendingTrainingRecords = false;
    this.thinkingSeat = null;
    this.emit();
  }

  /** 等待自动打牌期间尚未落库的 hero 训练记录。 */
  async waitForTrainingRecords(): Promise<void> {
    this.allowPendingTrainingRecords = true;
    await Promise.all([...this.pendingAutoplayAdvice]);
    this.allowPendingTrainingRecords = false;
  }

  /** 玩家动作。未轮到玩家或动作非法时返回 false，不改变状态。 */
  act(action: Action): boolean {
    if (this.phase !== "hero" || !this.heroResolve) return false;
    const la = legalActions(this.state);
    if (!la || la.seat !== HERO_SEAT) return false;
    if (!isLegalAction(action, la)) return false;
    const obs = this.coachObservation ?? observe(this.state, HERO_SEAT);
    const advice = this.coachAdvice;
    this.heroDecisions.push({ obs, advice, action });
    if (advice) {
      this.recordHeroDecision(obs, advice, action);
      try {
        this.coachDecisionReview = reviewForHud(advice, obs, action, this.coachMode);
      } catch {
        this.coachDecisionReview = null;
      }
    } else {
      this.coachDecisionReview = null;
    }
    this.coachPending = false;
    this.coachObservation = null;
    this.coachLastAction = { handId: obs.handId, obs, action, requestId: this.coachRequestId };
    this.coachError = advice ? null : this.coachError;
    const resolve = this.heroResolve;
    this.heroResolve = null;
    resolve(action);
    this.emit();
    return true;
  }

  /** 玩家输光后补码到起始筹码（100bb）。 */
  rebuy(): boolean {
    if (!this.running || this.state.hand?.finished === false) return false;
    const seat = this.state.seats[HERO_SEAT];
    if (!seat || seat.stack > 0) return false;
    this.state = sitDown(standUp(this.state, HERO_SEAT), HERO_SEAT, {
      playerId: seat.playerId,
      name: seat.name,
      stack: this.rebuyStack,
    });
    this.phase = "running";
    this.emit();
    const resolve = this.rebuyResolve;
    this.rebuyResolve = null;
    resolve?.();
    return true;
  }

  // ---------- 主循环 ----------

  private async run(): Promise<void> {
    try {
      while (this.running) {
        if (this.autoplayHands !== null && this.handsPlayed >= this.autoplayHands) {
          this.done = true;
          this.phase = "done";
          this.thinkingSeat = null;
          this.emit();
          break;
        }

        if (this.resetStacksEachHand) {
          this.resetAllStacks();
        } else if (this.heroStack() === 0) {
          if (this.heroAutoRebuy) {
            this.rebuySeat(HERO_SEAT);
          } else {
            this.phase = "rebuy";
            this.emit();
            await new Promise<void>((resolve) => {
              this.rebuyResolve = resolve;
            });
            if (!this.running) break;
            continue; // rebuy() 已补码，回到循环顶部重开
          }
        }

        if (!this.resetStacksEachHand && this.autoRebuyBots) {
          for (let seat = 1; seat < 6; seat++) {
            if ((this.state.seats[seat]?.stack ?? 0) === 0) this.rebuySeat(seat);
          }
        }

        this.result = null;
        this.handStartHeroStack = this.state.seats[HERO_SEAT]?.stack ?? this.startingStack;
        try {
          this.onHandStartCallback?.(this.state.seats.flatMap((seat) => seat ? [seat.stack] : []));
        } catch (err) {
          this.recordError(`每手重置回调失败：${messageOf(err)}`);
        }
        try {
          this.state = startHand(this.state, this.dealRng);
        } catch (err) {
          this.recordError(`无法开始下一手：${messageOf(err)}`);
          this.phase = "error";
          this.emit();
          break;
        }
        this.resetCoachForNewHand();
        this.phase = "running";
        this.emit();
        this.notifyHandStart();
        await this.delay(this.scaled(DEAL_MS));

        if (!(await this.playHand())) break;

        this.handsPlayed += 1;
        this.sessionProfit += (this.state.seats[HERO_SEAT]?.stack ?? 0) - this.handStartHeroStack;
        this.skippingHand = false;
        this.callHandEnd();
        this.result = this.buildResult((this.state.seats[HERO_SEAT]?.stack ?? 0) - this.handStartHeroStack);
        this.phase = "hand-end";
        this.thinkingSeat = null;
        this.emit();

        const showdownHold =
          this.holdShowdownMs !== null && (this.result?.showdowns.length ?? 0) > 0;
        await this.holdHandEnd(showdownHold ? this.holdShowdownMs! : this.scaled(this.autoplayHands !== null ? HAND_END_AUTOPLAY_MS : HAND_END_MS));
      }
    } finally {
      this.running = false;
      this.thinkingSeat = null;
      if (this.done) {
        this.phase = "done";
      } else if (this.phase !== "error") {
        this.phase = "idle";
      }
      this.emit();
    }
  }

  /** 推进一手牌。返回 false 表示被 stop 或出错，主循环应退出。 */
  private async playHand(): Promise<boolean> {
    let steps = 0;
    while (this.running) {
      const hand = this.state.hand;
      if (!hand || hand.finished) return true;
      if (hand.toAct === null) break;
      if (++steps > 500) {
        this.recordError(`第 ${hand.id} 手没有正常结束（超过 500 步）`);
        return false;
      }
      const seat = hand.toAct;
      const la = legalActions(this.state);
      if (!la) {
        this.recordError(`第 ${hand.id} 手座位 ${seat} 需要行动但没有合法动作`);
        return false;
      }
      const obs = observe(this.state, seat);
      const isHero = seat === HERO_SEAT;
      const manualHero = isHero && this.autoplayBot === null;

      if (manualHero) {
        const action = await this.waitHero(obs);
        if (!this.running || action === null) return false;
        if (!this.applySafely(seat, action)) return false;
      } else {
        const bot = isHero ? this.autoplayBot! : this.bots.get(seat);
        if (!bot) {
          this.recordError(`座位 ${seat} 没有 Bot`);
          return false;
        }
        // 自动打的 hero 也属于训练闭环：advisor 在后台计算，Bot 行动不等待它。
        const heroAdvicePromise = isHero && this.shouldRequestAdvice()
          ? this.scheduleBackgroundAdvice(obs)
          : null;
        const view = botView(obs);
        const asyncBot = bot as AsyncCapableBot;
        let decision: BotDecision | null;
        if (asyncBot.decideAsync) {
          decision = await this.decideAsyncSafely(bot, asyncBot, view, this.decisionRng(seat));
          // await 期间可能 stop()，或局面已被外部推进：迟到结果不得落到错误局面
          if (!this.running || this.state.hand !== hand) return false;
        } else {
          decision = this.syncDecide(bot, view, this.decisionRng(seat));
        }
        const chosenAction = decision?.action ?? fallbackAction(la);
        if (decision && !this.skippingHand) {
          this.thinkingSeat = seat;
          this.emit();
          await this.delay(this.scaledDelay(decision.thinkMs));
          this.thinkingSeat = null;
          if (!this.running) return false;
          if (!this.applySafely(seat, chosenAction)) return false;
        } else {
          if (!this.applySafely(seat, chosenAction)) return false;
        }
        if (heroAdvicePromise) {
          const recordTask = heroAdvicePromise.then((advice) => {
            if (!advice) return;
            if ((!this.running && !this.allowPendingTrainingRecords) || (!this.allowPendingTrainingRecords && this.state.hand?.id !== hand.id)) {
              noteTrainingDrop("late");
              return;
            }
            return this.recordHeroDecision(obs, advice, chosenAction);
          });
          this.pendingAutoplayAdvice.add(recordTask);
          void recordTask.finally(() => this.pendingAutoplayAdvice.delete(recordTask));
          // 让出一次事件循环给 L1/L4 等快速 advice；L3 慢算仍不会拖住自动牌局。
          await Promise.race([heroAdvicePromise, new Promise<void>((resolve) => setTimeout(resolve, 0))]);
        }
      }
      this.phase = "running";
      this.emit();
    }
    const hand = this.state.hand;
    if (hand && !hand.finished) {
      this.recordError(`第 ${hand.id} 手异常中断`);
      return false;
    }
    return this.running;
  }

  private waitHero(obs: Observation): Promise<Action | null> {
    return new Promise<Action | null>((resolve) => {
      this.heroResolve = resolve;
      this.phase = "hero";
      this.coachObservation = obs;
      this.coachAdvice = null;
      this.coachExplanation = null;
      this.coachError = null;
      this.coachLastAction = null;
      this.coachPending = this.coachEnabled;
      this.emit();
      if (this.shouldRequestAdvice()) {
        this.coachRequestId += 1;
        this.startCoachRequest(obs, obs.handId, this.coachRequestId);
      }
    });
  }

  /** 手牌开始即通知有 onHandStart 的 Bot（GTO Bot 用它预热解库/求解）。预热失败不影响牌局。 */
  private notifyHandStart(): void {
    const hand = this.state.hand;
    if (!hand) return;
    for (let seat = 0; seat < this.state.seats.length; seat++) {
      const s = seat as SeatIndex;
      if (!hand.holeCards[s]) continue;
      const bot = s === HERO_SEAT ? this.autoplayBot : this.bots.get(s);
      const onHandStart = (bot as AsyncCapableBot | null)?.onHandStart;
      if (!bot || !onHandStart) continue;
      try {
        onHandStart.call(bot, botView(observe(this.state, s)));
      } catch {
        /* Bot 的预热钩子失败不影响对局（契约同 runner.ts / room.ts） */
      }
    }
    if (this.coachEnabled && this.state.hand?.holeCards[HERO_SEAT]) {
      try {
        this.getHudAdvisor().prewarm(observe(this.state, HERO_SEAT));
      } catch {
        // HUD 预热尽力而为，不能让正式发牌失败。
      }
    }
  }

  /**
   * 异步 Bot 决策（GTO 完整 L1–L4 路径）：await decideAsync，带墙钟上限。
   * 失败/超时退回同步 decide（GTO 的同步路径有 Advice 缓存 + 翻前 L1 表兜底），
   * 仍拿不到时返回 null 交给外层合法动作兜底。
   */
  private async decideAsyncSafely(
    bot: Bot,
    asyncBot: AsyncCapableBot,
    view: Observation,
    rng: Rng,
  ): Promise<BotDecision | null> {
    let decision: BotDecision | null = null;
    const deadline = this.decideDeadline();
    try {
      decision = await Promise.race([
        asyncBot.decideAsync!(view, rng),
        deadline.promise,
      ]);
    } catch (err) {
      this.recordError(`${bot.name} 异步决策失败：${messageOf(err)}`);
      return this.syncDecide(bot, view, this.decisionRng(view.seat));
    } finally {
      deadline.cancel();
    }
    if (decision === null) {
      this.recordError(
        `${bot.name} 异步决策超时（${this.asyncDecideTimeoutMs}ms），退回同步决策`,
      );
      return this.syncDecide(bot, view, this.decisionRng(view.seat));
    }
    return decision;
  }

  /** 同步决策带错误兜底：抛错记可见错误并返回 null（外层用合法动作兜底）。 */
  private syncDecide(bot: Bot, view: Observation, rng: Rng): BotDecision | null {
    try {
      return bot.decide(view, rng);
    } catch (err) {
      this.recordError(`${bot.name} 决策失败：${messageOf(err)}`);
      return null;
    }
  }

  /** 每次 Bot 决策一条独立只读子流：按 handId/seat/决策序号派生，不碰发牌流。 */
  private decisionRng(seat: SeatIndex): Rng {
    const handId = this.state.hand?.id ?? this.state.handId;
    return deriveRng(this.decideRng, "hand", handId, "seat", seat, "decision", this.decideSeq++);
  }

  /** 异步决策的墙钟截止：故意不走注入的 sleep——它是安全兜底，不是动画节奏。 */
  private decideDeadline(): { promise: Promise<null>; cancel: () => void } {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const promise = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), this.asyncDecideTimeoutMs);
    });
    return {
      promise,
      cancel: () => {
        if (timer !== undefined) clearTimeout(timer);
      },
    };
  }

  // ---------- 工具 ----------

  private heroStack(): number {
    return this.state.seats[HERO_SEAT]?.stack ?? 0;
  }

  private rebuySeat(seat: SeatIndex): void {
    const st = this.state.seats[seat];
    if (!st || (this.state.hand && !this.state.hand.finished)) return;
    this.state = sitDown(standUp(this.state, seat), seat, {
      playerId: st.playerId,
      name: st.name,
      stack: this.startingStack,
    });
  }

  /** 每手标准局面：保留座位身份，重置所有座位到起始筹码。 */
  private resetAllStacks(): void {
    for (let seat = 0; seat < this.state.seats.length; seat++) {
      const current = this.state.seats[seat];
      if (!current || current.stack === this.startingStack) continue;
      this.state = sitDown(standUp(this.state, seat), seat, {
        playerId: current.playerId,
        name: current.name,
        stack: this.startingStack,
      });
    }
  }

  private isHeroOut(): boolean {
    const hand = this.state.hand;
    if (!hand || hand.finished) return false;
    return hand.holeCards[HERO_SEAT] != null && hand.folded[HERO_SEAT] === true;
  }

  private scaled(ms: number): number {
    return Math.round(ms * SPEED_FACTOR[this.speed]);
  }

  private scaledDelay(ms: number): number {
    if (this.skippingHand) return 0;
    const factor = this.isHeroOut()
      ? Math.min(SPEED_FACTOR[this.speed], FAST_FORWARD_FACTOR)
      : SPEED_FACTOR[this.speed];
    return Math.round(ms * factor);
  }

  private skipDelayResolve: (() => void) | null = null;
  private skippingHand = false;
  private skipHandEndResolve: (() => void) | null = null;

  private async delay(ms: number): Promise<void> {
    if (ms <= 0 || this.skippingHand) return;
    let resolveSkip!: () => void;
    const skipped = new Promise<void>((resolve) => {
      resolveSkip = resolve;
    });
    this.skipDelayResolve = resolveSkip;
    try {
      await Promise.race([this.sleep(ms), skipped]);
    } finally {
      if (this.skipDelayResolve === resolveSkip) this.skipDelayResolve = null;
    }
  }

  /** Hero 弃牌后立即快进本手剩余动作到结果展示阶段，不自动开始下一手。 */
  skipHand(): void {
    if (!this.running || !this.isHeroOut()) return;
    this.skippingHand = true;
    this.skipDelayResolve?.();
  }

  /** 一手结束的停顿：可以被 nextHand() 提前结束。 */
  private async holdHandEnd(ms: number): Promise<void> {
    if (ms <= 0) return;
    await Promise.race([
      this.sleep(ms),
      new Promise<void>((resolve) => {
        this.skipHandEndResolve = resolve;
      }),
    ]);
    this.skipHandEndResolve = null;
  }

  /** 结果展示期间玩家点「下一手」：立即发下一手。不在结果展示阶段时无效果。 */
  nextHand(): void {
    if (this.phase !== "hand-end") return;
    this.skipHandEndResolve?.();
  }

  private applySafely(seat: SeatIndex, action: Action): boolean {
    try {
      this.state = applyAction(this.state, seat, action);
      return true;
    } catch (err) {
      this.recordError(
        `座位 ${seat} 的非法动作 ${JSON.stringify(action)}：${messageOf(err)}`,
      );
      const la = legalActions(this.state);
      if (!la) return false;
      try {
        this.state = applyAction(this.state, seat, fallbackAction(la));
        return true;
      } catch (err2) {
        this.recordError(`兜底动作也失败：${messageOf(err2)}`);
        return false;
      }
    }
  }

  private callHandEnd(): void {
    const hand = this.state.hand;
    if (!hand || !hand.finished) return;
    try {
      saveHandRecord({
        v: 1,
        savedAt: Date.now(),
        heroSeat: HERO_SEAT,
        history: handHistory(this.state),
        decisions: this.heroDecisions.map((decision) => ({
          obs: decision.obs,
          advice: decision.advice,
          action: decision.action,
        })),
      });
    } catch {
      // 记录失败不能影响牌局结算（saveHandRecord 自身也会降级到内存）。
    }
    for (const st of this.state.seats) {
      if (!st) continue;
      const bot = st.seat === HERO_SEAT ? this.autoplayBot : this.bots.get(st.seat);
      if (!bot?.onHandEnd) continue;
      try {
        bot.onHandEnd(botView(observe(this.state, st.seat)));
      } catch (err) {
        this.recordError(`${bot.name} onHandEnd 失败：${messageOf(err)}`);
      }
    }
  }

  private resetCoachForNewHand(): void {
    this.skippingHand = false;
    this.coachRequestId += 1;
    this.coachObservation = null;
    this.coachAdvice = null;
    this.coachExplanation = null;
    this.coachDecisionReview = null;
    this.coachPending = false;
    this.coachError = null;
    this.coachLastAction = null;
    this.heroDecisions = [];
  }

  private getHudAdvisor(): Advisor {
    this.hudAdvisor ??= browserGtoAdvisor();
    return this.hudAdvisor;
  }

  /** 异步建议只接受同一手、同一决策点的结果；hero 先行动时旧结果直接丢弃。 */
  private startCoachRequest(obs: Observation, handId: number, requestId: number): void {
    void (async () => {
      try {
        const advice = await this.getHudAdvisor().advise(obs, HERO_SEAT);
        if (!this.running || this.state.hand?.id !== handId || requestId !== this.coachRequestId) {
          noteTrainingDrop("late");
          return;
        }
        this.coachAdvice = advice;
        if (this.assistAuto) void this.refreshAutoAssist(obs, advice);
        const last = this.coachLastAction;
        const actedForRequest = last?.handId === handId && last.requestId === requestId && last.obs === obs;
        if (actedForRequest && last) {
          // advice 晚到但仍对应同一个 obs：补写训练记录，不能因用户秒点而丢失。
          this.recordHeroDecision(obs, advice, last.action);
          try {
            this.coachDecisionReview = reviewForHud(advice, last.obs, last.action, this.coachMode);
            const latest = this.heroDecisions[this.heroDecisions.length - 1];
            if (latest && latest.obs.handId === handId && latest.advice === null) latest.advice = advice;
          } catch {
            this.coachDecisionReview = null;
          }
          this.coachPending = false;
          this.coachError = null;
          this.emit();
          return;
        }
        if (!this.coachEnabled) {
          this.coachPending = false;
          this.coachExplanation = null;
          this.coachError = null;
          this.emit();
          return;
        }
        this.coachExplanation = await explainForHud(advice, obs, this.coachMode);
        if (!this.running || this.state.hand?.id !== handId || requestId !== this.coachRequestId) return;
        this.coachPending = false;
        this.coachError = null;
        this.emit();
      } catch {
        noteTrainingDrop("failed");
        if (!this.running || this.state.hand?.id !== handId || this.state.hand.toAct !== HERO_SEAT || requestId !== this.coachRequestId) return;
        this.coachPending = false;
        this.coachAdvice = null;
        this.coachExplanation = null;
        this.coachError = tr("No advice for this spot", "这一步暂无建议");
        this.emit();
      }
    })();
  }

  private async refreshAutoAssist(obs: Observation, advice: Advice): Promise<void> {
    if (!this.assistAuto) return;
    const result = await autoAssistForDecision(obs, advice);
    if (!this.assistAuto || this.coachObservation !== obs) return;
    this.assistLevel = result.tier;
    this.emit();
  }

  private shouldRequestAdvice(): boolean {
    return this.coachEnabled || this.hudAdvisor !== null || typeof window !== "undefined";
  }

  private recordHeroDecision(obs: Observation, advice: Advice, action: Action): Promise<void> {
    const spot = makeSpotFromObs(obs, HERO_SEAT, "hand");
    return recordDecision({ kind: "table", spot, advice, action }).then(() => undefined).catch(() => {
      // 存储故障降级后仍不应卡住牌局；统计仅用于诊断。
      noteTrainingDrop("failed");
    });
  }

  /** 把 advisor 的同步准备阶段推到下一次任务，避免自动打主循环被同步计算卡住。 */
  private scheduleBackgroundAdvice(obs: Observation): Promise<Advice | null> {
    return new Promise((resolve) => {
      const run = (): void => {
        void this.getHudAdvisor().advise(obs, HERO_SEAT).then(resolve).catch(() => {
          noteTrainingDrop("failed");
          resolve(null);
        });
      };
      if (typeof window !== "undefined") window.setTimeout(run, 0);
      else queueMicrotask(run);
    });
  }

  private recordError(message: string): void {
    this.errors = [...this.errors.slice(-49), message];
  }

  private nameOf(seat: SeatIndex): string {
    return this.state.seats[seat]?.name ?? tr(`Seat ${seat}`, `座位 ${seat}`);
  }

  /** 只从 Observation / 公开事件取底池：进行中用 observe，结束后用 award 之和。 */
  private currentPot(): number {
    const hand = this.state.hand;
    if (!hand) return 0;
    if (!hand.finished) return observe(this.state, HERO_SEAT).pot;
    let pot = 0;
    for (const event of hand.events) {
      if (event.type === "award") pot += event.amount;
    }
    return pot;
  }

  private buildResult(heroProfit = 0): HandResult | null {
    const hand = this.state.hand;
    if (!hand || !hand.finished) return null;
    const showdowns: ShowdownView[] = [];
    const awarded = new Map<SeatIndex, number>();
    for (const event of hand.events) {
      if (event.type === "showdown") {
        const label =
          hand.board.length >= 5
            ? describeHand([...event.cards, ...hand.board]).label
            : "";
        showdowns.push({
          seat: event.seat,
          name: this.nameOf(event.seat),
          cards: event.cards,
          label,
        });
      } else if (event.type === "award") {
        awarded.set(event.seat, (awarded.get(event.seat) ?? 0) + event.amount);
      }
    }
    const winners = [...awarded.entries()]
      .map(([seat, amount]) => ({ seat, name: this.nameOf(seat), amount }))
      .sort((a, b) => b.amount - a.amount);
    return {
      handId: hand.id,
      pot: this.currentPot(),
      bigBlind: this.state.config.bigBlind,
      heroProfit,
      heroProfitBb: heroProfit / Math.max(1, this.state.config.bigBlind),
      sessionProfit: this.sessionProfit,
      sessionProfitBb: this.sessionProfit / Math.max(1, this.state.config.bigBlind),
      winners,
      showdowns,
      byFold: showdowns.length === 0,
    };
  }

  private buildView(): GameView {
    const hand = this.state.hand;
    const obs = hand ? observe(this.state, HERO_SEAT) : null;
    const revealed = new Map<SeatIndex, [Card, Card]>();
    if (hand) {
      for (const event of hand.events) {
        if (event.type === "showdown") revealed.set(event.seat, event.cards);
      }
    }
    const winnerAmount = new Map<SeatIndex, number>();
    for (const w of this.result?.winners ?? []) winnerAmount.set(w.seat, w.amount);
    const blindBySeat = new Map<SeatIndex, "sb" | "bb">();
    if (hand) {
      for (const event of hand.events) {
        if (event.type === "post-blind") blindBySeat.set(event.seat, event.kind);
      }
    }

    const seats: SeatView[] = [];
    if (obs) {
      for (const s of obs.seats) {
        const hole =
          s.seat === HERO_SEAT ? obs.holeCards : (revealed.get(s.seat) ?? null);
        seats.push({
          seat: s.seat,
          name: s.name,
          style: this.seatStyles.get(s.seat),
          playerId: s.playerId,
          stack: s.stack,
          committedThisStreet: s.committedThisStreet,
          folded: s.folded,
          allIn: s.allIn,
          inHand: s.inHand,
          isHero: s.seat === HERO_SEAT,
          isButton: obs.button === s.seat,
          thinking: this.thinkingSeat === s.seat,
          holeCards: hole,
          hasHoleCards: s.inHand && (s.seat === HERO_SEAT ? obs.holeCards !== null : true),
          winnerAmount: winnerAmount.get(s.seat) ?? 0,
          blind: blindBySeat.get(s.seat) ?? null,
        });
      }
    } else {
      for (const st of this.state.seats) {
        if (!st) continue;
        seats.push({
          seat: st.seat,
          name: st.name,
          style: this.seatStyles.get(st.seat),
          playerId: st.playerId,
          stack: st.stack,
          committedThisStreet: 0,
          folded: false,
          allIn: false,
          inHand: false,
          isHero: st.seat === HERO_SEAT,
          isButton: this.state.button === st.seat,
          thinking: false,
          holeCards: null,
          hasHoleCards: false,
          winnerAmount: 0,
          blind: null,
        });
      }
    }

    const heroSeatView = seats.find((s) => s.seat === HERO_SEAT);
    return {
      phase: this.phase,
      handId: obs?.handId ?? this.state.handId,
      handsPlayed: this.handsPlayed,
      autoplayTarget: this.autoplayHands,
      errors: this.errors,
      heroSeat: HERO_SEAT,
      seats,
      board: obs?.board ?? [],
      pot: this.currentPot(),
      street: obs?.street ?? "preflop",
      toAct: obs?.toAct ?? null,
      waitingForHero: this.phase === "hero",
      legal: obs?.legal ?? null,
      button: obs?.button ?? this.state.button,
      smallBlind: this.state.config.smallBlind,
      bigBlind: this.state.config.bigBlind,
      result: this.result,
      heroStack: heroSeatView?.stack ?? 0,
      sessionProfit: this.sessionProfit,
      sessionProfitBb: this.sessionProfit / Math.max(1, this.state.config.bigBlind),
      needsRebuy: this.phase === "rebuy",
      heroOut: this.isHeroOut(),
      done: this.done,
      advice: this.coachAdvice,
      explanation: this.coachExplanation,
      coachObservation: this.coachObservation,
      decisionReview: this.coachDecisionReview,
      coachPending: this.coachPending,
      coachError: this.coachError,
      coachMode: this.coachMode,
      assistLevel: this.assistLevel,
      assistAuto: this.assistAuto,
      events: obs?.events ?? [],
    };
  }

  private emit(): void {
    this.view = this.buildView();
    for (const listener of this.listeners) listener();
  }
}

function fallbackAction(la: LegalActions): Action {
  if (la.canCheck) return { type: "check" };
  if (la.callAmount > 0) return { type: "call" };
  return { type: "fold" };
}
