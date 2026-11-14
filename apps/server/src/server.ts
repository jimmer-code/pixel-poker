// Fastify + ws：POST /api/rooms 建房、GET /healthz、/ws WebSocket。
// 房间状态只在内存；每个 WS 连接先 join 绑定到玩家，之后按 ClientMessage 分发。
import Fastify, { type FastifyInstance } from "fastify";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import {
  clientMessageSchema,
  createRoomRequestSchema,
  type CreateRoomResponse,
  type ErrorCode,
  type RoomConfig,
  type ServerMessage,
} from "@pp/protocol";
import { cryptoRng, type Rng } from "@pp/evaluator";
import type { Clock } from "./clock";
import { systemClock } from "./clock";
import { configFromEnv, type ServerConfig } from "./env";
import { RoomManager } from "./manager";
import { RoomError } from "./room";
import { createServerBotRuntime } from "./bots/factory";
import { Semaphore } from "./bots/slots";
import type { BotFactory } from "./room";

export interface GameServerOptions {
  clock?: Clock;
  rng?: Rng;
  /** 默认用 src/bots/factory.ts（@pp/bots 的 NoviceBot / 风格 Bot）；测试可注入 stub */
  botFactory?: BotFactory;
}

export interface GameServer {
  app: FastifyInstance;
  manager: RoomManager;
  config: ServerConfig;
  close(): Promise<void>;
}

interface Conn {
  ws: WebSocket;
  roomId: string | null;
  playerId: string | null;
}

export function createGameServer(
  config: ServerConfig,
  opts: GameServerOptions = {},
): GameServer {
  const clock = opts.clock ?? systemClock;
  const rng = opts.rng ?? cryptoRng();
  const runtime = opts.botFactory
    ? null
    : createServerBotRuntime({
        solverMode: config.serverSolver,
        solverConcurrency: config.solverConcurrency,
        solverWorkerMemoryMb: config.solverWorkerMemoryMb,
        // 先于 Room 的总等待上限触发，让 worker 故障走 solver:null 的 L4 兜底，
        // 不落到更保守的同步 decide() 路径。
        solverWorkerTimeoutMs: Math.max(
          1,
          Math.min(config.solverWorkerTimeoutMs, config.botThinkLimitMs) - 1,
        ),
        solveLibCacheEntries: config.solveLibCacheEntries,
        solveLibCacheMb: config.solveLibCacheMb,
      });
  const botFactory =
    opts.botFactory ??
    ((style, difficulty, roomId) =>
      runtime!.createBot(roomId ?? "__anonymous__", style, difficulty));
  // off 模式容量只限制异步 Bot；worker 模式与 worker 数量一致，避免单房间内并发
  // 访问同一个 advisor 的 session。真正的 WASM 计算始终在 worker 内执行。
  const thinkSlots = new Semaphore(Math.max(1, Math.floor(config.solverConcurrency)));
  const app = Fastify({ logger: false });

  const conns = new Map<number, Conn>();
  let nextConnId = 1;

  const send = (ws: WebSocket, msg: ServerMessage) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  const sendError = (ws: WebSocket, code: ErrorCode, message: string) =>
    send(ws, { type: "error", code, message });

  const roomIo = (roomId: string) => ({
    sendTo(playerId: string, msg: ServerMessage): void {
      for (const c of conns.values()) {
        if (c.playerId === playerId && c.roomId === roomId) send(c.ws, msg);
      }
    },
    broadcast(msg: ServerMessage): void {
      for (const c of conns.values()) {
        if (c.roomId === roomId) send(c.ws, msg);
      }
    },
    disconnect(connId: number): void {
      conns.get(connId)?.ws.close(4000, "disconnect");
    },
  });

  const manager = new RoomManager(
    clock,
    roomIo,
    rng,
    {
      reconnectGraceMs: config.reconnectGraceMs,
      roomIdleMs: config.roomIdleMs,
      nextHandDelayMs: config.nextHandDelayMs,
      botThinkScale: config.botThinkScale,
      botThinkLimitMs: config.botThinkLimitMs,
      thinkSlots,
    },
    botFactory,
    config.maxRooms,
    runtime ? (roomId) => runtime.releaseRoom(roomId) : undefined,
  );

  app.post("/api/rooms", (req, reply) => {
    const parsed = createRoomRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "bad-request", detail: parsed.error.issues });
    }
    const r = parsed.data;
    if (r.bigBlind <= r.smallBlind) {
      return reply.code(400).send({ error: "bad-request", detail: "bigBlind must exceed smallBlind" });
    }
    if (r.startStack < r.bigBlind) {
      return reply.code(400).send({ error: "bad-request", detail: "startStack below one big blind" });
    }
    try {
      const roomConfig: RoomConfig = {
        seats: 6,
        smallBlind: r.smallBlind,
        bigBlind: r.bigBlind,
        startStack: r.startStack,
        actionTimeoutMs: r.actionTimeoutMs ?? config.actionTimeoutMs,
        allowRebuy: r.allowRebuy,
        maxStack: r.maxStack ?? r.startStack,
      };
      const { roomId, hostToken } = manager.createRoom(roomConfig);
      const res: CreateRoomResponse = { roomId, hostToken, config: roomConfig };
      return reply.send(res);
    } catch {
      return reply.code(503).send({ error: "room-limit" });
    }
  });

  app.get("/healthz", () => ({ ok: true }));

  const wss = new WebSocketServer({ noServer: true, maxPayload: config.wsMaxPayload });
  app.server.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws) => {
    const connId = nextConnId++;
    const conn: Conn = { ws, roomId: null, playerId: null };
    conns.set(connId, conn);
    const joinTimer = clock.setTimeout(() => {
      if (conn.playerId === null) ws.close(4001, "join-timeout");
    }, 10_000);

    ws.on("message", (data: RawData) => {
      let raw: unknown;
      try {
        raw = JSON.parse(data.toString());
      } catch {
        sendError(ws, "bad-message", "not JSON");
        return;
      }
      const parsed = clientMessageSchema.safeParse(raw);
      if (!parsed.success) {
        sendError(ws, "bad-message", "invalid message shape");
        return;
      }
      const msg = parsed.data;
      if (conn.playerId === null) {
        if (msg.type !== "join") {
          sendError(ws, "not-joined", "send join first");
          return;
        }
        const room = manager.rooms.get(msg.roomId);
        if (!room) {
          sendError(ws, "bad-room", "no such room");
          return;
        }
        let player;
        try {
          player = room.join(msg.name, msg.token);
        } catch (e) {
          if (e instanceof RoomError) sendError(ws, e.code, e.message);
          else sendError(ws, "internal", "join failed");
          return;
        }
        conn.roomId = room.id;
        conn.playerId = player.playerId;
        send(ws, {
          type: "joined",
          playerId: player.playerId,
          sessionToken: player.sessionToken,
          seat: player.seat,
        });
        room.attach(player, connId);
        return;
      }
      const room = manager.rooms.get(conn.roomId!);
      const player = room?.playerById(conn.playerId);
      if (!room || !player) {
        sendError(ws, "bad-room", "room is gone");
        ws.close(4002, "room-gone");
        return;
      }
      room.handle(player, msg);
    });

    ws.on("close", () => {
      clock.clearTimeout(joinTimer);
      conns.delete(connId);
      if (conn.playerId !== null && conn.roomId !== null) {
        const room = manager.rooms.get(conn.roomId);
        const player = room?.playerById(conn.playerId);
        if (room && player) room.detach(player, connId);
      }
    });
  });

  return {
    app,
    manager,
    config,
    async close() {
      manager.destroyAll();
      for (const c of conns.values()) c.ws.terminate();
      wss.close();
      await app.close();
      await runtime?.close();
    },
  };
}
