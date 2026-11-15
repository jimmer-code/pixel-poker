// 房间：服务器权威的牌局（PLAN 9.2）。核心不变量——
// - 每个客户端只能收到自己座位的 observe()；别人的底牌在摊牌前绝不下发；
// - 客户端只发「意图」，服务器校验合法后才改状态；
// - AI 补位只通过 @pp/bots 的 Bot 接口，喂给它 observe() 的深拷贝；
// - 随机性分流（T-41）：发牌走 dealRng，Bot 每次决策只拿到由 decideRng 派生的只读子流。
import * as crypto from "node:crypto";
import {
  applyAction,
  createTable,
  handHistory,
  IllegalActionError,
  legalActions,
  observe,
  setSittingOut,
  sitDown,
  standUp,
  startHand,
  type Action,
  type HandHistory,
  type Observation,
  type SeatIndex,
  type TableState,
} from "@pp/engine";
import type { Bot, BotDecision } from "@pp/bots";
import { deriveRng, splitRng, type Rng } from "@pp/evaluator";
import type {
  BotDifficulty,
  BotStyle,
  ClientMessage,
  ErrorCode,
  RoomConfig,
  RoomSnapshot,
  ServerMessage,
} from "@pp/protocol";
import type { Clock, TimerHandle } from "./clock";
import { Semaphore } from "./bots/slots";

/** 实现了可选异步接口的 Bot（GTO Bot）：decideAsync 是完整路径，onHandStart 预热。 */
interface AsyncCapableBot extends Bot {
  decideAsync?(obs: Observation, rng: Rng): Promise<BotDecision>;
  onHandStart?(obs: Observation): void;
}

/** Room 不直接碰 WebSocket，便于测试；由 server 实现。 */
export interface RoomIO {
  sendTo(playerId: string, msg: ServerMessage): void;
  /** 发给房间内所有在线真人（入座与否都发） */
  broadcast(msg: ServerMessage): void;
  /** 主动断开某玩家的连接（踢人时） */
  disconnect(connId: number): void;
}

export interface RoomDefaults {
  reconnectGraceMs: number;
  roomIdleMs: number;
  nextHandDelayMs: number;
  botThinkScale: number;
  /** 异步 Bot 决策的等待上限（毫秒），超时走同步 decide 兜底；缺省 8000 */
  botThinkLimitMs?: number;
  /** 进程内共享的异步决策槽（PLAN 9.3：L3 求解 CPU 密集，默认容量 1）；缺省每房间自建 */
  thinkSlots?: Semaphore;
}

export type BotFactory = (style: BotStyle, difficulty: BotDifficulty, roomId?: string) => Bot;

export interface Player {
  playerId: string;
  name: string;
  sessionToken: string;
  connId: number | null;
  connected: boolean;
  isHost: boolean;
  joinedSeq: number;
  seat: SeatIndex | null;
  /** 标记本手结束后让座：自愿离座 / 断线宽限到期 / 被踢 */
  pendingRemoval: "stand" | "timeout" | "kick" | null;
  reconnectTimer: TimerHandle | null;
}

interface BotSeat {
  playerId: string;
  bot: Bot;
  style: BotStyle;
  difficulty: BotDifficulty;
  seat: SeatIndex;
  pendingRemoval: boolean;
}

export class RoomError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RoomError";
  }
}
function fail(code: ErrorCode, msg: string): never {
  throw new RoomError(code, msg);
}

const rand = (bytes: number) => crypto.randomBytes(bytes).toString("base64url");

export class Room {
  private state: TableState;
  private players = new Map<string, Player>();
  private tokens = new Map<string, Player>();
  private bots = new Map<SeatIndex, BotSeat>();
  private running = false;
  private seq = 0;
  private actionSeq = 0;
  private turn: {
    key: string;
    seat: SeatIndex;
    timer: TimerHandle;
    deadlineAt: number;
    pending: boolean;
  } | null = null;
  private nextHandTimer: TimerHandle | null = null;
  private idleTimer: TimerHandle | null = null;
  private hostCreated = false;
  private botSeq = 0;
  private chipsIssued = 0;
  private chipsRemoved = 0;
  private handEndHandled = 0;
  private lastHistory: HandHistory | null = null;
  private destroyed = false;
  /** 异步 Bot 决策等待上限（超时走同步 decide 兜底）。 */
  private readonly thinkLimitMs: number;
  /** 进程内共享的异步决策槽。 */
  private readonly thinkSlots: Semaphore;
  /** 发牌流：只用于 startHand；Bot 永远拿不到（T-41）。 */
  private readonly dealRng: Rng;
  /** Bot 决策流：只用来派生每次决策的只读子流。 */
  private readonly decideRng: Rng;
  /** 决策序号，参与决策子流的派生 key（只影响 Bot 随机性，不影响牌）。 */
  private decideSeq = 0;

  constructor(
    readonly id: string,
    readonly config: RoomConfig,
    readonly hostToken: string,
    private readonly clock: Clock,
    private readonly io: RoomIO,
    rng: Rng,
    private readonly defaults: RoomDefaults,
    private readonly botFactory: BotFactory,
    private readonly onDestroyed: (room: Room) => void,
  ) {
    this.state = createTable({
      maxSeats: 6,
      smallBlind: config.smallBlind,
      bigBlind: config.bigBlind,
    });
    this.thinkLimitMs = Math.max(0, defaults.botThinkLimitMs ?? 8_000);
    this.thinkSlots = defaults.thinkSlots ?? new Semaphore(1);
    const streams = splitRng(rng);
    this.dealRng = streams.deal;
    this.decideRng = streams.decide;
    // 建房后若房主一直不进来，房间也要能回收
    this.scheduleIdleDestroy();
  }

  // ---------- 查询（测试/审计用） ----------

  get tableState(): TableState {
    return this.state;
  }
  /** 筹码守恒自检：桌上筹码（含池中与本街已下注）应恒等于 已发筹码 − 已回收筹码 */
  chipAudit(): { inPlay: number; issued: number; removed: number } {
    const h = this.state.hand;
    const live = h != null && !h.finished;
    let inPlay = live ? h!.pot : 0;
    for (let i = 0; i < this.state.seats.length; i++) {
      const st = this.state.seats[i];
      if (!st) continue;
      inPlay += st.stack + (live ? (h!.streetBet[i] ?? 0) : 0);
    }
    return { inPlay, issued: this.chipsIssued, removed: this.chipsRemoved };
  }
  playerCount(): number {
    return this.players.size;
  }
  playerById(playerId: string): Player | undefined {
    return this.players.get(playerId);
  }
  /** 最近一手的完整记录（含所有底牌）——只供同进程测试做审计真值，绝不下发 */
  get lastHandHistory(): HandHistory | null {
    return this.lastHistory;
  }
  connectedHumans(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.connected) n++;
    return n;
  }

  // ---------- 玩家进出 ----------

  /** join 意图。token 存在 → 找回会话；token === hostToken → 首次激活房主；否则新建。 */
  join(name: string | undefined, token: string | undefined): Player {
    if (this.destroyed) fail("bad-room", "room is closed");
    if (token !== undefined) {
      const existing = this.tokens.get(token);
      if (existing) {
        if (name && name !== existing.name) existing.name = name;
        return existing;
      }
      if (token === this.hostToken && !this.hostCreated) {
        if (!name) fail("bad-message", "name required");
        this.hostCreated = true;
        return this.addPlayer(name, token, true);
      }
      fail("bad-token", "unknown session token");
    }
    if (!name) fail("bad-message", "name required");
    for (const p of this.players.values()) {
      if (p.name === name) fail("name-taken", "display name already in use");
    }
    if (this.players.size >= this.config.seats * 4) fail("room-full", "too many players");
    return this.addPlayer(name, rand(18), false);
  }

  private addPlayer(name: string, sessionToken: string, isHost: boolean): Player {
    const p: Player = {
      playerId: `p${rand(9)}`,
      name,
      sessionToken,
      connId: null,
      connected: false,
      isHost,
      joinedSeq: this.seq++,
      seat: null,
      pendingRemoval: null,
      reconnectTimer: null,
    };
    this.players.set(p.playerId, p);
    this.tokens.set(sessionToken, p);
    return p;
  }

  /** 新连接绑定到玩家。同一会话重复连接时旧连接被顶掉。 */
  attach(p: Player, connId: number): void {
    if (p.connId !== null && p.connId !== connId) this.io.disconnect(p.connId);
    p.connId = connId;
    p.connected = true;
    if (p.reconnectTimer) {
      this.clock.clearTimeout(p.reconnectTimer);
      p.reconnectTimer = null;
    }
    if (this.idleTimer) {
      this.clock.clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    // 重连时补发当前行动点（含剩余时限），否则对方不知道自己还在计时
    if (this.turn) {
      this.io.sendTo(p.playerId, {
        type: "turn",
        seat: this.turn.seat,
        deadlineMs: Math.max(0, Math.round(this.turn.deadlineAt - this.clock.now())),
      });
    }
    this.sync();
  }

  /** 连接断开。保留座位 reconnectGraceMs，期间行动超时自动处理；之后让座。 */
  detach(p: Player, connId: number): void {
    if (p.connId !== connId) return; // 旧连接的迟到 close 事件
    p.connId = null;
    p.connected = false;
    if (p.seat !== null && p.pendingRemoval === null) {
      p.reconnectTimer = this.clock.setTimeout(() => {
        p.reconnectTimer = null;
        p.pendingRemoval ??= "timeout";
        this.sync();
      }, this.defaults.reconnectGraceMs);
    }
    if (p.isHost) this.transferHost();
    if (this.connectedHumans() === 0) this.scheduleIdleDestroy();
    this.sync();
  }

  private transferHost(): void {
    let best: Player | null = null;
    for (const q of this.players.values()) {
      if (!q.connected || q.pendingRemoval === "kick") continue;
      if (!best) best = q;
      else if (q.seat !== null && (best.seat === null || q.seat < best.seat)) best = q;
      else if (q.seat === best.seat && q.joinedSeq < best.joinedSeq) best = q;
    }
    for (const q of this.players.values()) q.isHost = q === best;
  }

  // ---------- 消息分发 ----------

  handle(p: Player, msg: ClientMessage): void {
    try {
      this.dispatch(p, msg);
    } catch (e) {
      if (e instanceof RoomError) {
        this.io.sendTo(p.playerId, { type: "error", code: e.code, message: e.message });
      } else if (e instanceof IllegalActionError) {
        this.io.sendTo(p.playerId, {
          type: "error",
          code: "illegal-action",
          message: e.message,
        });
      } else {
        throw e;
      }
    }
  }

  private dispatch(p: Player, msg: ClientMessage): void {
    switch (msg.type) {
      case "sit":
        this.sit(p, msg.seat);
        break;
      case "stand":
        this.stand(p);
        break;
      case "sitout": {
        const seat = this.needSeat(p);
        this.state = setSittingOut(this.state, seat, msg.sittingOut);
        this.sync();
        break;
      }
      case "start":
        this.needHost(p);
        this.running = true;
        if (!this.handLive()) this.tryStartHand();
        this.sync();
        break;
      case "pause":
        this.needHost(p);
        this.running = false;
        if (this.nextHandTimer) {
          this.clock.clearTimeout(this.nextHandTimer);
          this.nextHandTimer = null;
        }
        this.sync();
        break;
      case "kick":
        this.needHost(p);
        this.kickSeat(msg.seat);
        this.sync();
        break;
      case "add-bot":
        this.needHost(p);
        this.addBot(msg.style, msg.difficulty, msg.seat);
        this.sync();
        break;
      case "remove-bot":
        this.needHost(p);
        this.removeBot(msg.seat);
        this.sync();
        break;
      case "action": {
        const seat = this.needSeat(p);
        const h = this.state.hand;
        if (!h || h.finished) fail("illegal-action", "no hand in progress");
        if (msg.handId !== undefined && msg.handId !== h.id) {
          fail("stale-hand", "action for an old hand");
        }
        this.applyAndSync(seat, msg.action);
        break;
      }
      case "rebuy":
        this.rebuy(p, msg.amount);
        this.sync();
        break;
      case "ping":
        this.io.sendTo(p.playerId, { type: "pong", t: msg.t });
        break;
      default:
        fail("bad-message", "unknown message");
    }
  }

  private needSeat(p: Player): SeatIndex {
    if (p.seat === null) fail("no-seat", "not seated");
    return p.seat;
  }
  private needHost(p: Player): void {
    if (!p.isHost) fail("not-host", "host only");
  }
  private handLive(): boolean {
    return this.state.hand !== null && !this.state.hand.finished;
  }

  // ---------- 座位 ----------

  private sit(p: Player, seat: SeatIndex): void {
    if (p.seat !== null) fail("bad-message", "already seated");
    if (seat >= this.config.seats) fail("bad-message", "bad seat");
    if (this.state.seats[seat] !== null) fail("seat-taken", "seat occupied");
    this.state = sitDown(this.state, seat, {
      playerId: p.playerId,
      name: p.name,
      stack: this.config.startStack,
    });
    p.seat = seat;
    p.pendingRemoval = null;
    this.chipsIssued += this.config.startStack;
    this.sync();
  }

  private stand(p: Player): void {
    const seat = this.needSeat(p);
    p.pendingRemoval = "stand";
    if (!this.handLive()) this.flushRemovals();
    this.sync();
  }

  private kickSeat(seat: SeatIndex): void {
    const st = this.state.seats[seat];
    if (!st) fail("no-seat", "empty seat");
    const bot = this.bots.get(seat);
    if (bot) {
      bot.pendingRemoval = true;
      if (!this.handLive()) this.flushRemovals();
      return;
    }
    const target = [...this.players.values()].find((q) => q.playerId === st!.playerId);
    if (!target) return; // 已被清理的占位座位
    target.pendingRemoval = "kick";
    if (target.connId !== null) {
      this.io.sendTo(target.playerId, { type: "kicked" });
      this.io.disconnect(target.connId);
    }
    target.connected = false;
    this.tokens.delete(target.sessionToken);
    if (target.isHost) this.transferHost();
    if (!this.handLive()) this.flushRemovals();
  }

  private addBot(style: BotStyle, difficulty: BotDifficulty, seatOpt?: SeatIndex): void {
    let seat = seatOpt;
    if (seat === undefined) {
      seat = this.state.seats.findIndex((s) => s === null);
      if (seat === -1) fail("room-full", "no empty seat");
    }
    if (seat >= this.config.seats) fail("bad-message", "bad seat");
    if (this.state.seats[seat] !== null) fail("seat-taken", "seat occupied");
    const bot = this.botFactory(style, difficulty, this.id);
    const b: BotSeat = {
      playerId: `bot${++this.botSeq}`,
      bot,
      style,
      difficulty,
      seat,
      pendingRemoval: false,
    };
    this.bots.set(seat, b);
    this.state = sitDown(this.state, seat, {
      playerId: b.playerId,
      name: `${bot.name}·${seat}`,
      stack: this.config.startStack,
    });
    this.chipsIssued += this.config.startStack;
  }

  private removeBot(seat: SeatIndex): void {
    const bot = this.bots.get(seat);
    if (!bot) fail("no-seat", "no bot on that seat");
    bot.pendingRemoval = true;
    if (!this.handLive()) this.flushRemovals();
  }

  /** 手不在进行时才可真正让座；把 pendingRemoval 的座位清掉。 */
  private flushRemovals(): void {
    if (this.handLive()) return;
    for (const p of this.players.values()) {
      if (!p.pendingRemoval || p.seat === null) continue;
      this.removeSeatChips(p.seat);
      p.seat = null;
      if (p.pendingRemoval === "kick") {
        this.players.delete(p.playerId);
        this.tokens.delete(p.sessionToken);
      }
      p.pendingRemoval = null;
    }
    for (const [seat, b] of [...this.bots]) {
      if (!b.pendingRemoval) continue;
      this.removeSeatChips(seat);
      this.bots.delete(seat);
    }
  }

  private removeSeatChips(seat: SeatIndex): void {
    const st = this.state.seats[seat];
    if (!st) return;
    this.chipsRemoved += st.stack + (this.state.hand ? (this.state.hand.streetBet[seat] ?? 0) : 0);
    this.state = standUp(this.state, seat);
  }

  private rebuy(p: Player, amount: number): void {
    if (!this.config.allowRebuy) fail("rebuy-off", "rebuy disabled in this room");
    const seat = this.needSeat(p);
    const st = this.state.seats[seat]!;
    const h = this.state.hand;
    if (h && !h.finished && h.holeCards[seat]) {
      fail("illegal-action", "cannot rebuy during a hand you are in");
    }
    if (this.config.maxStack > 0 && st.stack + amount > this.config.maxStack) {
      fail("rebuy-cap", `stack would exceed cap ${this.config.maxStack}`);
    }
    const seats = this.state.seats.slice();
    seats[seat] = { ...st, stack: st.stack + amount };
    this.state = { ...this.state, seats };
    this.chipsIssued += amount;
  }

  // ---------- 牌局推进 ----------

  private participants(): SeatIndex[] {
    const out: SeatIndex[] = [];
    for (let i = 0; i < this.state.seats.length; i++) {
      const st = this.state.seats[i];
      if (st && st.stack > 0 && !st.sittingOut) out.push(i);
    }
    return out;
  }

  private tryStartHand(): boolean {
    if (this.handLive() || this.participants().length < 2) return false;
    this.state = startHand(this.state, this.dealRng);
    // 手牌开始即通知有 onHandStart 的 Bot（GTO Bot 用它预热解库/求解）。
    const h = this.state.hand;
    for (const [seat, b] of this.bots) {
      if (!h?.holeCards[seat]) continue;
      const bot = b.bot as AsyncCapableBot;
      if (!bot.onHandStart) continue;
      try {
        bot.onHandStart(structuredClone(observe(this.state, seat)));
      } catch {
        /* Bot 内部错误不影响牌局 */
      }
    }
    return true;
  }

  private applyAndSync(seat: SeatIndex, action: Action): void {
    this.state = applyAction(this.state, seat, action);
    this.actionSeq++;
    if (this.turn) {
      this.clock.clearTimeout(this.turn.timer);
      this.turn = null;
    }
    this.sync();
  }

  /** 行动超时/AI 到时后的统一下手点：能过牌就过牌，否则弃牌（PLAN 9.2）。 */
  private playAuto(seat: SeatIndex, handId: number, action: Action | null): void {
    if (this.destroyed) return;
    const h = this.state.hand;
    if (!h || h.finished || h.id !== handId || h.toAct !== seat) return;
    const la = legalActions(this.state);
    let a = action;
    if (!a) a = la?.canCheck ? { type: "check" } : { type: "fold" };
    try {
      this.applyAndSync(seat, a);
    } catch {
      // Bot 返回了非法动作：退回保守动作，保证牌局推进
      try {
        this.applyAndSync(seat, la?.canCheck ? { type: "check" } : { type: "fold" });
      } catch {
        /* 局面已变化，交给下一轮 */
      }
    }
  }

  private scheduleTurn(): void {
    const h = this.state.hand;
    if (!h || h.finished || h.toAct === null) return;
    const seat = h.toAct;
    const key = `${h.id}:${seat}:${this.actionSeq}`;
    const pending = this.seatGone(seat);
    // pending 变化时同一回合也要重排：离场者的行动不再等满行动时限
    if (this.turn?.key === key && this.turn.pending === pending) return;
    if (this.turn) this.clock.clearTimeout(this.turn.timer);
    const bot = this.bots.get(seat);
    let delay: number;
    let timer: TimerHandle;
    if (bot && !pending) {
      // AI 只能看 observe() 的深拷贝（PLAN 6.4.1）
      const obs = structuredClone(observe(this.state, seat));
      const asyncBot = bot.bot as AsyncCapableBot;
      if (asyncBot.decideAsync) {
        // 异步 Bot（GTO）：先经共享求解槽 await 结果，再按 thinkMs 行动。
        // 等待上限 thinkLimitMs——超时/出错走同步 decide 兜底，绝不卡住牌桌。
        const handId = h.id;
        delay = this.thinkLimitMs;
        timer = this.clock.setTimeout(
          () => this.asyncBotFallback(bot, seat, handId, key, timer, obs),
          delay,
        );
        void this.runAsyncBot(bot, seat, handId, key, timer, obs).catch(() => {});
      } else {
        let action: Action | null = null;
        let think = 0;
        try {
          const d = bot.bot.decide(obs, this.decisionRng(h.id, seat));
          action = d.action;
          think = d.thinkMs;
        } catch {
          action = null;
        }
        delay = Math.max(0, Math.round(think * this.defaults.botThinkScale));
        const handId = h.id;
        timer = this.clock.setTimeout(() => this.playAuto(seat, handId, action), delay);
      }
    } else {
      delay = pending ? 0 : this.config.actionTimeoutMs;
      const handId = h.id;
      timer = this.clock.setTimeout(() => this.playAuto(seat, handId, null), delay);
    }
    this.turn = { key, seat, timer, deadlineAt: this.clock.now() + delay, pending };
    this.io.broadcast({ type: "turn", seat, deadlineMs: delay });
  }

  /**
   * 异步 Bot 决策：排队拿共享求解槽后 await decideAsync。
   * await 回来后必须重新确认还是同一个回合——期间玩家可能离开、房间可能销毁、
   * 超时兜底可能已经行动、同一决策点也可能因 pending 变化被重排过；
   * 用「key 相同 + 计时器还是原来那个」判定没动过，否则丢弃结果。
   */
  private async runAsyncBot(
    b: BotSeat,
    seat: SeatIndex,
    handId: number,
    key: string,
    turnTimer: TimerHandle,
    obs: Observation,
  ): Promise<void> {
    const decide = (b.bot as AsyncCapableBot).decideAsync!;
    let d: BotDecision;
    try {
      d = await this.thinkSlots.run(() =>
        decide.call(b.bot, obs, this.decisionRng(handId, seat)),
      );
    } catch {
      this.asyncBotFallback(b, seat, handId, key, turnTimer, obs);
      return;
    }
    const t = this.turn;
    const h = this.state.hand;
    if (this.destroyed || !t || t.key !== key || t.timer !== turnTimer) return;
    if (!h || h.finished || h.id !== handId || h.toAct !== seat) return;
    this.clock.clearTimeout(t.timer);
    const delay = Math.max(0, Math.round(d.thinkMs * this.defaults.botThinkScale));
    const timer = this.clock.setTimeout(() => this.playAuto(seat, handId, d.action), delay);
    this.turn = { ...t, timer, deadlineAt: this.clock.now() + delay };
    this.io.broadcast({ type: "turn", seat, deadlineMs: delay });
  }

  /** 异步决策超时/失败的兜底：同步 decide（GTO 有 Advice 缓存与翻前 L1 表）。 */
  private asyncBotFallback(
    b: BotSeat,
    seat: SeatIndex,
    handId: number,
    key: string,
    turnTimer: TimerHandle,
    obs: Observation,
  ): void {
    const t = this.turn;
    if (this.destroyed || !t || t.key !== key || t.timer !== turnTimer) return;
    const h = this.state.hand;
    if (!h || h.finished || h.id !== handId || h.toAct !== seat) return;
    let action: Action | null = null;
    try {
      action = b.bot.decide(obs, this.decisionRng(handId, seat)).action;
    } catch {
      action = null;
    }
    this.playAuto(seat, handId, action);
  }

  /** 该座位的行动者已离场（被踢/宽限到期/待移除 bot）——回合由服务器立即代打 */
  private seatGone(seat: SeatIndex): boolean {
    const bot = this.bots.get(seat);
    if (bot) return bot.pendingRemoval;
    const pr = this.ownerPlayer(seat)?.pendingRemoval;
    return pr === "kick" || pr === "timeout";
  }

  private ownerPlayer(seat: SeatIndex): Player | undefined {
    const st = this.state.seats[seat];
    if (!st) return undefined;
    return [...this.players.values()].find((q) => q.playerId === st.playerId);
  }

  /** 每次 Bot 决策一条独立只读子流：按 handId/seat/决策序号派生，不碰发牌流。 */
  private decisionRng(handId: number, seat: SeatIndex): Rng {
    return deriveRng(this.decideRng, "hand", handId, "seat", seat, "decision", this.decideSeq++);
  }

  private maybeScheduleNextHand(): void {
    if (!this.running || this.handLive() || this.nextHandTimer) return;
    if (this.participants().length < 2) return;
    this.nextHandTimer = this.clock.setTimeout(() => {
      this.nextHandTimer = null;
      this.tryStartHand();
      this.sync();
    }, this.defaults.nextHandDelayMs);
  }

  /** 手结束后的收尾：通知 Bot（深拷贝的终局视图）、广播 turn:null */
  private handEndIfNeeded(): void {
    const h = this.state.hand;
    if (!h || !h.finished || this.handEndHandled === h.id) return;
    this.handEndHandled = h.id;
    this.lastHistory = handHistory(this.state);
    for (const [seat, b] of this.bots) {
      if (h.holeCards[seat]) {
        try {
          b.bot.onHandEnd?.(structuredClone(observe(this.state, seat)));
        } catch {
          /* Bot 内部错误不影响牌局 */
        }
      }
    }
    this.io.broadcast({ type: "turn", seat: null, deadlineMs: null });
  }

  // ---------- 同步下发 ----------

  private sync(): void {
    if (this.destroyed) return;
    this.handEndIfNeeded();
    if (!this.handLive()) this.flushRemovals();
    this.io.broadcast({ type: "room", snapshot: this.snapshot() });
    this.sendObservations();
    if (this.handLive()) this.scheduleTurn();
    else this.maybeScheduleNextHand();
  }

  private sendObservations(): void {
    if (!this.state.hand) return;
    for (const p of this.players.values()) {
      if (!p.connected || p.seat === null) continue;
      const st = this.state.seats[p.seat];
      if (!st || st.playerId !== p.playerId) continue;
      this.io.sendTo(p.playerId, {
        type: "obs",
        seat: p.seat,
        observation: observe(this.state, p.seat),
      });
    }
  }

  private snapshot(): RoomSnapshot {
    const h = this.state.hand;
    const live = h != null && !h.finished;
    const seats = this.state.seats.map((st, i) => {
      if (!st) return null;
      const bot = this.bots.get(i);
      const owner = bot ? undefined : this.ownerPlayer(i);
      const pending = bot?.pendingRemoval === true || owner?.pendingRemoval != null;
      return {
        seat: i,
        playerId: st.playerId,
        name: st.name,
        stack: st.stack,
        sittingOut: st.sittingOut || pending,
        connected: bot ? true : (owner?.connected ?? false),
        kind: bot ? ("bot" as const) : ("human" as const),
        style: bot?.style,
        difficulty: bot?.difficulty,
        inHand: live && h!.holeCards[i] != null,
        folded: live ? (h!.folded[i] ?? false) : false,
        allIn: live && h!.holeCards[i] != null && st.stack === 0,
        committedThisStreet: live ? (h!.streetBet[i] ?? 0) : 0,
      };
    });
    const unseated = [...this.players.values()]
      .filter((p) => p.seat === null)
      .map((p) => ({
        playerId: p.playerId,
        name: p.name,
        connected: p.connected,
        kind: "human" as const,
        seat: null,
      }));
    const host = [...this.players.values()].find((p) => p.isHost);
    return {
      roomId: this.id,
      status: this.running ? "running" : this.state.handId > 0 ? "paused" : "lobby",
      reconnectGraceMs: this.defaults.reconnectGraceMs,
      hostId: host?.playerId ?? null,
      config: this.config,
      seats,
      unseated,
      hand:
        live && h
          ? {
              handId: h.id,
              street: h.street,
              board: [...h.board],
              pot: h.pot + h.streetBet.reduce((a, b) => a + b, 0),
              toAct: h.toAct,
            }
          : null,
    };
  }

  // ---------- 销毁 ----------

  private scheduleIdleDestroy(): void {
    if (this.idleTimer || this.destroyed) return;
    this.idleTimer = this.clock.setTimeout(() => this.destroy("idle"), this.defaults.roomIdleMs);
  }

  destroy(reason: string): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.turn) this.clock.clearTimeout(this.turn.timer);
    if (this.nextHandTimer) this.clock.clearTimeout(this.nextHandTimer);
    if (this.idleTimer) this.clock.clearTimeout(this.idleTimer);
    for (const p of this.players.values()) {
      if (p.reconnectTimer) this.clock.clearTimeout(p.reconnectTimer);
      if (p.connId !== null) {
        this.io.sendTo(p.playerId, { type: "closed", reason });
        this.io.disconnect(p.connId);
      }
    }
    this.onDestroyed(this);
  }
}
