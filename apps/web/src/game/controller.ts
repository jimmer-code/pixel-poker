// 游戏控制器：纯 TS，不依赖 React / Pixi。异步主循环 + 可注入时钟，Node 里可单测。
// AI 公平性（PLAN 6.4.1）：Bot 只拿到 observe() 的 Observation，控制器从不把 TableState 传出去。
import type { Bot, BotDecision } from "@pp/bots";
import {
  applyAction,
  createTable,
  legalActions,
  observe,
  sitDown,
  standUp,
  startHand,
  type Action,
  type LegalActions,
  type SeatIndex,
  type Street,
  type TableState,
} from "@pp/engine";
import { describeHand, type Card, type Rng } from "@pp/evaluator";
import { PlaceholderBot } from "./placeholderBot";

export type Speed = "slow" | "normal" | "fast" | "max";

export const SPEED_LABELS: Record<Speed, string> = {
  slow: "慢",
  normal: "正常",
  fast: "快",
  max: "极速",
};

/** 所有等待（思考、发牌、摊牌展示）都乘这个系数；极速 = 完全不等待。 */
export const SPEED_FACTOR: Record<Speed, number> = {
  slow: 1.6,
  normal: 1,
  fast: 0.45,
  max: 0,
};

const HAND_END_MS = 2000; // 一手结束停 2 秒展示结果（任务要求）
const DEAL_MS = 280;
const HERO_SEAT: SeatIndex = 0;
const BOT_NAMES = ["岩石张", "疯子杰", "跟注鱼", "老手陈", "新手林"] as const;
const BOT_AGGRESSION = [0.75, 1.3, 0.95, 1.05, 0.85] as const;

export interface SeatView {
  seat: SeatIndex;
  name: string;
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
  needsRebuy: boolean;
  done: boolean;
}

export interface GameOptions {
  rng: Rng;
  /** 5 个对手 Bot；不传就用占位 Bot，以后换 NoviceBot 只改这里。 */
  bots?: Bot[];
  heroName?: string;
  startingStack?: number;
  /** 玩家座位的起始筹码，默认等于 startingStack（测试补码用）。 */
  heroStack?: number;
  /** 补码后的筹码，默认等于 startingStack。 */
  rebuyStack?: number;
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
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function defaultBots(): Bot[] {
  return BOT_NAMES.map(
    (name, i) => new PlaceholderBot(name, { aggression: BOT_AGGRESSION[i] ?? 1 }),
  );
}

export class GameController {
  readonly heroSeat = HERO_SEAT;
  readonly startingStack: number;
  readonly rebuyStack: number;
  private readonly rng: Rng;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly bots = new Map<SeatIndex, Bot>();
  private readonly autoplayBot: Bot | null;
  private readonly autoplayHands: number | null;
  private readonly autoRebuyBots: boolean;
  private readonly heroAutoRebuy: boolean;
  private readonly holdShowdownMs: number | null;
  private state: TableState;
  private speed: Speed;
  private running = false;
  private phase: GamePhase = "idle";
  private thinkingSeat: SeatIndex | null = null;
  private handsPlayed = 0;
  private errors: string[] = [];
  private result: HandResult | null = null;
  private done = false;
  private view: GameView;
  private listeners = new Set<() => void>();
  private heroResolve: ((a: Action | null) => void) | null = null;
  private rebuyResolve: (() => void) | null = null;

  constructor(opts: GameOptions) {
    this.rng = opts.rng;
    this.sleep = opts.sleep ?? defaultSleep;
    this.speed = opts.speed ?? "normal";
    this.startingStack = opts.startingStack ?? 100 * (opts.bigBlind ?? 2);
    this.rebuyStack = opts.rebuyStack ?? this.startingStack;
    this.autoRebuyBots = opts.autoRebuyBots ?? true;
    this.autoplayHands = opts.autoplay?.hands ?? null;
    this.holdShowdownMs = opts.holdShowdownMs ?? null;
    this.autoplayBot = opts.autoplay
      ? (opts.autoplay.bot ?? new PlaceholderBot("自动玩家", { aggression: 1.1 }))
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
      name: opts.heroName ?? "玩家",
      stack: opts.heroStack ?? this.startingStack,
    });
    for (let i = 0; i < 5; i++) {
      const bot = bots[i] ?? new PlaceholderBot(BOT_NAMES[i] ?? `Bot ${i}`);
      const seat = (i + 1) as SeatIndex;
      this.bots.set(seat, bot);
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

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.run();
  }

  stop(): void {
    this.running = false;
    this.heroResolve?.(null);
    this.heroResolve = null;
    this.rebuyResolve?.();
    this.rebuyResolve = null;
    this.thinkingSeat = null;
    this.emit();
  }

  /** 玩家动作。未轮到玩家或动作非法时返回 false，不改变状态。 */
  act(action: Action): boolean {
    if (this.phase !== "hero" || !this.heroResolve) return false;
    const la = legalActions(this.state);
    if (!la || la.seat !== HERO_SEAT) return false;
    if (!isLegalChoice(la, action)) return false;
    const resolve = this.heroResolve;
    this.heroResolve = null;
    resolve(action);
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

        if (this.heroStack() === 0) {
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

        if (this.autoRebuyBots) {
          for (let seat = 1; seat < 6; seat++) {
            if ((this.state.seats[seat]?.stack ?? 0) === 0) this.rebuySeat(seat);
          }
        }

        this.result = null;
        try {
          this.state = startHand(this.state, this.rng);
        } catch (err) {
          this.recordError(`无法开始下一手：${messageOf(err)}`);
          this.phase = "error";
          this.emit();
          break;
        }
        this.phase = "running";
        this.emit();
        await this.delay(this.scaled(DEAL_MS));

        if (!(await this.playHand())) break;

        this.handsPlayed += 1;
        this.callHandEnd();
        this.result = this.buildResult();
        this.phase = "hand-end";
        this.thinkingSeat = null;
        this.emit();

        const showdownHold =
          this.holdShowdownMs !== null && (this.result?.showdowns.length ?? 0) > 0;
        await this.delay(showdownHold ? this.holdShowdownMs! : this.scaled(HAND_END_MS));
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
        const action = await this.waitHero();
        if (!this.running || action === null) return false;
        if (!this.applySafely(seat, action)) return false;
      } else {
        const bot = isHero ? this.autoplayBot! : this.bots.get(seat);
        if (!bot) {
          this.recordError(`座位 ${seat} 没有 Bot`);
          return false;
        }
        let decision: BotDecision | null = null;
        try {
          decision = bot.decide(obs, this.rng);
        } catch (err) {
          this.recordError(`${bot.name} 决策失败：${messageOf(err)}`);
        }
        if (decision) {
          this.thinkingSeat = seat;
          this.emit();
          await this.delay(this.scaled(decision.thinkMs));
          this.thinkingSeat = null;
          if (!this.running) return false;
          if (!this.applySafely(seat, decision.action)) return false;
        } else {
          if (!this.applySafely(seat, fallbackAction(la))) return false;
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

  private waitHero(): Promise<Action | null> {
    return new Promise<Action | null>((resolve) => {
      this.heroResolve = resolve;
      this.phase = "hero";
      this.emit();
    });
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

  private scaled(ms: number): number {
    return Math.round(ms * SPEED_FACTOR[this.speed]);
  }

  private async delay(ms: number): Promise<void> {
    if (ms > 0) await this.sleep(ms);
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
    for (const st of this.state.seats) {
      if (!st) continue;
      const bot = st.seat === HERO_SEAT ? this.autoplayBot : this.bots.get(st.seat);
      if (!bot?.onHandEnd) continue;
      try {
        bot.onHandEnd(observe(this.state, st.seat));
      } catch (err) {
        this.recordError(`${bot.name} onHandEnd 失败：${messageOf(err)}`);
      }
    }
  }

  private recordError(message: string): void {
    this.errors = [...this.errors.slice(-49), message];
  }

  private nameOf(seat: SeatIndex): string {
    return this.state.seats[seat]?.name ?? `座位 ${seat}`;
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

  private buildResult(): HandResult | null {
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
      needsRebuy: this.phase === "rebuy",
      done: this.done,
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

/** 玩家 UI 传进来的动作先按 legal 校验，避免把非法动作送进引擎。 */
export function isLegalChoice(la: LegalActions, action: Action): boolean {
  switch (action.type) {
    case "fold":
      return la.canFold;
    case "check":
      return la.canCheck;
    case "call":
      return la.callAmount > 0;
    case "bet":
    case "raise": {
      const range = la.betRange;
      return (
        range !== null &&
        range.kind === action.type &&
        Number.isInteger(action.to) &&
        action.to >= range.min &&
        action.to <= range.max
      );
    }
    default:
      return false;
  }
}
