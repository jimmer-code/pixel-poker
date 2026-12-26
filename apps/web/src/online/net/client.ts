// 联机 WebSocket 客户端（PLAN 9.2）：
// - 客户端只发「意图」，所有消息收发都过 @pp/protocol 的 zod schema；
// - 心跳 ping/pong + 静默超时检测；
// - 断线自动重连（指数退避），用按房间存在 localStorage 的 sessionToken 找回座位；
// - 把 joined/room/obs/turn 合成一个可订阅的 OnlineView，UI 不直接碰 socket。
import {
  clientMessageSchema,
  serverMessageSchema,
  type Action,
  type BotDifficulty,
  type BotStyle,
  type ClientMessage,
  type ErrorCode,
  type ServerMessage,
} from "@pp/protocol";
import {
  readStored,
  removeStored,
  sessionKey,
  writeStored,
  type StorageLike,
} from "./storage";
import { initialOnlineView, type OnlineView } from "./types";
import { tr } from "../../i18n";

const HEARTBEAT_MS = 15_000;
/** 这么久没收到任何服务器消息就判定连接已死，主动重连。 */
const STALE_MS = 45_000;
/** TCP/WS 握手超时：长时间停在 CONNECTING 也要重试，不能卡死在某个状态。 */
const CONNECT_TIMEOUT_MS = 10_000;
/** 服务器 join 超时是 10s，这里稍长一点做兜底。 */
const JOIN_TIMEOUT_MS = 12_000;
const MAX_BACKOFF_MS = 8_000;
const BASE_BACKOFF_MS = 300;
const ERROR_TOAST_MS = 5_000;

export type WebSocketCtor = new (url: string) => WebSocket;

export interface OnlineClientOptions {
  roomId: string;
  /** 首次 join 用的显示名（有 token 时可省略） */
  name?: string;
  /** 房主 token（建房接口返回），首次 join 用 */
  token?: string;
  /** 覆盖 ws 地址；默认同源 /ws（开发时 vite 代理） */
  wsUrl?: string;
  storage?: StorageLike | null;
  /** 单测可注入；默认用全局 WebSocket（Node 24 / 浏览器都有） */
  WebSocketImpl?: WebSocketCtor;
}

function defaultWsUrl(): string {
  const loc = globalThis.location;
  if (!loc) return "ws://127.0.0.1:8791/ws";
  const proto = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${loc.host}/ws`;
}

export class OnlineClient {
  readonly roomId: string;
  private readonly name: string | null;
  private readonly initialToken: string | null;
  private readonly wsUrl: string;
  private readonly storage: StorageLike | null;
  private readonly WebSocketImpl: WebSocketCtor;

  private socket: WebSocket | null = null;
  private view: OnlineView = initialOnlineView();
  private listeners = new Set<() => void>();
  private sessionToken: string | null = null;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private errorTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose = false;
  private stopped = false;
  /** 成功 join 过一次之后，任何重连都显示「正在重连…」，不再回到 connecting。 */
  private hasJoined = false;

  constructor(opts: OnlineClientOptions) {
    this.roomId = opts.roomId;
    this.name = opts.name ?? null;
    this.initialToken = opts.token ?? null;
    this.wsUrl = opts.wsUrl ?? defaultWsUrl();
    this.storage = opts.storage ?? null;
    this.WebSocketImpl = opts.WebSocketImpl ?? (globalThis.WebSocket as WebSocketCtor);
    this.sessionToken = readStored(this.storage, sessionKey(this.roomId));
  }

  // ---------- 订阅接口（React useSyncExternalStore） ----------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): OnlineView => this.view;

  // ---------- 生命周期 ----------

  start(): void {
    if (this.stopped || this.socket !== null) return;
    this.connect();
  }

  /** 主动离开：不再重连。 */
  close(): void {
    this.intentionalClose = true;
    this.stopped = true;
    this.clearTimers();
    const ws = this.socket;
    this.socket = null;
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) {
      try {
        ws.close(1000, "leave");
      } catch {
        // 已关闭
      }
    }
    this.set({ status: "closed" });
  }

  /** 单测/e2e 用：模拟网络中断（不是主动离开，会自动重连）。 */
  dropForTest(): void {
    const ws = this.socket;
    if (!ws) return;
    try {
      ws.close(4009, "test-drop");
    } catch {
      // 已关闭
    }
  }

  // ---------- 发送意图 ----------

  send(msg: ClientMessage): boolean {
    const parsed = clientMessageSchema.safeParse(msg);
    if (!parsed.success) {
      this.showError({
        code: "bad-message",
        message: tr("Invalid client message format.", "客户端消息格式不正确"),
      });
      return false;
    }
    const ws = this.socket;
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(parsed.data));
    return true;
  }

  act(action: Action, handId?: number): boolean {
    return this.send({
      type: "action",
      action,
      ...(handId !== undefined ? { handId } : {}),
    });
  }
  sit(seat: number): boolean {
    return this.send({ type: "sit", seat });
  }
  stand(): boolean {
    return this.send({ type: "stand" });
  }
  sitout(sittingOut: boolean): boolean {
    return this.send({ type: "sitout", sittingOut });
  }
  startGame(): boolean {
    return this.send({ type: "start" });
  }
  pause(): boolean {
    return this.send({ type: "pause" });
  }
  kick(seat: number): boolean {
    return this.send({ type: "kick", seat });
  }
  addBot(style: BotStyle, difficulty: BotDifficulty, seat?: number): boolean {
    return this.send({
      type: "add-bot",
      style,
      difficulty,
      ...(seat !== undefined ? { seat } : {}),
    });
  }
  removeBot(seat: number): boolean {
    return this.send({ type: "remove-bot", seat });
  }
  rebuy(amount: number): boolean {
    return this.send({ type: "rebuy", amount });
  }

  // ---------- 连接 ----------

  private connect(): void {
    if (this.stopped) return;
    // 防止上一个连接还挂着（CONNECTING 超时/手动重连）时又新建一个。
    if (this.socket) this.closeSocketQuietly();
    const reconnecting = this.hasJoined || this.attempt > 0;
    this.set({ status: reconnecting ? "reconnecting" : "connecting" });
    let ws: WebSocket;
    try {
      ws = new this.WebSocketImpl(this.wsUrl);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = ws;
    this.connectTimer = setTimeout(
      () => this.failConnection(ws, "connect-timeout"),
      CONNECT_TIMEOUT_MS,
    );

    ws.onopen = () => {
      if (this.socket !== ws) return;
      this.clearConnectTimer();
      this.lastMessageAt = Date.now();
      const token = this.sessionToken ?? this.initialToken;
      const sent = this.send({
        type: "join",
        roomId: this.roomId,
        ...(token ? { token } : {}),
        // 房主首次 join 时服务器要求同时带名字；老玩家重连时名字可选（相同会被忽略）。
        ...(this.name ? { name: this.name } : {}),
      });
      if (!sent) {
        this.failConnection(ws, "join-send-failed");
        return;
      }
      // 服务器 10s 内没回 joined 就主动换一条连接，避免永远停在半连接状态。
      this.connectTimer = setTimeout(
        () => this.failConnection(ws, "join-timeout"),
        JOIN_TIMEOUT_MS,
      );
    };

    ws.onmessage = (event: MessageEvent) => {
      if (this.socket !== ws) return;
      this.onRawMessage(event.data);
    };

    ws.onerror = () => {
      // 错误之后浏览器会再发 close；重连统一在 onclose/failConnection 处理。
    };

    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.socket = null;
      this.clearConnectTimer();
      this.stopHeartbeat();
      if (this.stopped || this.intentionalClose) {
        this.set({ status: "closed" });
        return;
      }
      if (this.view.fatal || this.view.joinError) {
        this.stopped = true;
        this.set({ status: "closed" });
        return;
      }
      this.scheduleReconnect();
    };
  }

  /** 单条连接失败（握手/join 超时、发送失败、心跳判定死亡）的统一出口。 */
  private failConnection(ws: WebSocket, reason: string): void {
    if (this.socket !== ws) return;
    // 先解绑，随后浏览器触发的 onclose 不会重复排重连。
    this.socket = null;
    this.clearConnectTimer();
    this.stopHeartbeat();
    try {
      ws.close(4008, reason);
    } catch {
      // 已关闭 / 还在 CONNECTING
    }
    if (this.stopped || this.intentionalClose) {
      this.set({ status: "closed" });
      return;
    }
    this.scheduleReconnect();
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  /** 关掉当前 socket 但不改状态（用于 join 失败等不再重连的场景）。 */
  private closeSocketQuietly(): void {
    this.clearConnectTimer();
    const ws = this.socket;
    this.socket = null;
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) {
      try {
        ws.close(1000, "leave");
      } catch {
        // 已关闭
      }
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    this.attempt += 1;
    const delay = Math.min(
      MAX_BACKOFF_MS,
      BASE_BACKOFF_MS * 2 ** Math.min(this.attempt - 1, 5),
    );
    this.set({ status: "reconnecting", reconnectAttempt: this.attempt });
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private lastMessageAt = 0;

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      const ws = this.socket;
      if (!ws || ws.readyState !== 1) return;
      if (Date.now() - this.lastMessageAt > STALE_MS) {
        this.failConnection(ws, "stale");
        return;
      }
      this.send({ type: "ping", t: Date.now() });
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopHeartbeat();
    this.clearConnectTimer();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.errorTimer) {
      clearTimeout(this.errorTimer);
      this.errorTimer = null;
    }
  }

  // ---------- 消息 ----------

  private onRawMessage(data: unknown): void {
    this.lastMessageAt = Date.now();
    let raw: unknown;
    try {
      raw = JSON.parse(String(data));
    } catch {
      this.showError({
        code: "bad-message",
        message: tr("Server sent a non-JSON message.", "服务器发来非 JSON 消息"),
      });
      return;
    }
    const parsed = serverMessageSchema.safeParse(raw);
    if (!parsed.success) {
      this.showError({
        code: "bad-message",
        message: tr("Server message failed protocol validation.", "服务器消息未通过协议校验"),
      });
      return;
    }
    this.handleMessage(parsed.data);
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case "joined": {
        this.hasJoined = true;
        this.clearConnectTimer();
        this.sessionToken = msg.sessionToken;
        writeStored(this.storage, sessionKey(this.roomId), msg.sessionToken);
        this.attempt = 0;
        this.startHeartbeat();
        this.set({
          status: "online",
          playerId: msg.playerId,
          seat: msg.seat,
          error: null,
          joinError: null,
          reconnectAttempt: 0,
          lastMessageAt: Date.now(),
        });
        return;
      }
      case "room": {
        const snapshot = msg.snapshot;
        const playerId = this.view.playerId;
        const index = playerId
          ? snapshot.seats.findIndex((s) => s?.playerId === playerId)
          : -1;
        this.set({
          room: snapshot,
          seat: index === -1 ? null : index,
          lastMessageAt: Date.now(),
        });
        return;
      }
      case "obs": {
        this.set({ obs: msg.observation, seat: msg.seat, lastMessageAt: Date.now() });
        return;
      }
      case "turn": {
        this.set({
          turn: { seat: msg.seat, deadlineMs: msg.deadlineMs, receivedAt: Date.now() },
          lastMessageAt: Date.now(),
        });
        return;
      }
      case "kicked": {
        this.intentionalClose = true;
        this.stopped = true;
        this.clearTimers();
        this.set({
          status: "closed",
          fatal: {
            kind: "kicked",
            message: msg.reason ?? tr("The host removed you from the room.", "你被房主移出了房间"),
          },
          lastMessageAt: Date.now(),
        });
        return;
      }
      case "closed": {
        this.intentionalClose = true;
        this.stopped = true;
        this.clearTimers();
        this.set({
          status: "closed",
          fatal: {
            kind: "closed",
            message: msg.reason ?? tr("Room closed.", "房间已关闭"),
          },
          lastMessageAt: Date.now(),
        });
        return;
      }
      case "pong": {
        // lastMessageAt 已在 onRawMessage 更新，这里只需要保持在线状态
        return;
      }
      case "error": {
        this.onServerError(msg.code, msg.message);
        return;
      }
      default:
        return;
    }
  }

  private onServerError(code: ErrorCode, message: string): void {
    if (code === "bad-room") {
      this.intentionalClose = true;
      this.stopped = true;
      this.clearTimers();
      this.closeSocketQuietly();
      this.set({
        status: "closed",
        fatal: {
          kind: "not-found",
          message: tr("This room does not exist or has already closed.", "房间不存在，或已经被销毁了"),
        },
      });
      return;
    }
    // bad-token 只可能是 join 失败（服务器重启/座位被清理/伪造 token）：
    // 即使本地还留着旧的 playerId，也不能继续重试，否则状态会卡在“掉线但永远回不来”。
    if (code === "bad-token" || this.view.playerId === null) {
      if (code === "bad-token") {
        this.sessionToken = null;
        removeStored(this.storage, sessionKey(this.roomId));
      }
      this.intentionalClose = true;
      this.stopped = true;
      this.clearTimers();
      this.closeSocketQuietly();
      this.set({
        status: "closed",
        joinError: joinErrorText(code, message),
      });
      return;
    }
    this.showError({ code, message: joinErrorText(code, message) });
  }

  private showError(error: { code: ErrorCode; message: string }): void {
    if (this.errorTimer) clearTimeout(this.errorTimer);
    this.set({ error });
    this.errorTimer = setTimeout(() => {
      this.errorTimer = null;
      if (this.view.error === error) this.set({ error: null });
    }, ERROR_TOAST_MS);
  }

  private set(patch: Partial<OnlineView>): void {
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }
}

function joinErrorText(code: ErrorCode, message: string): string {
  switch (code) {
    case "name-taken":
      return tr("That display name is already taken. Try another.", "这个显示名已经有人用了，换一个吧");
    case "room-full":
      return tr("This room is full. Try again once a seat opens.", "房间人满了，等有人离开再试");
    case "bad-token":
      return tr("Session expired. Enter your display name to rejoin.", "会话已失效，请输入显示名重新进入");
    case "bad-room":
      return tr("This room does not exist or has already closed.", "房间不存在，或已经被销毁了");
    case "not-host":
      return tr("Only the host can do that.", "只有房主能做这个操作");
    case "seat-taken":
      return tr("That seat is already taken.", "这个座位已经有人了");
    case "no-seat":
      return tr("You aren't seated yet.", "你还没坐下");
    case "rebuy-off":
      return tr("Rebuys are disabled in this room.", "这个房间不允许补码");
    case "rebuy-cap":
      return tr("That rebuy exceeds the room's stack cap.", "补码后超过房间的上限了");
    case "stale-hand":
      return tr("That hand already ended, so your action didn't go through.", "这一手已经结束了，动作没有生效");
    case "illegal-action":
      return tr("That action isn't legal. Try another.", "这个动作不合法，换一个试试");
    default:
      return message;
  }
}
