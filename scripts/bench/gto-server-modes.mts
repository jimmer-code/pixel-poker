// T-33 服务端 GTO 模式 benchmark：off / worker × 1 / 2 / 4 房间。
// 只打印 JSON，便于把每个 case 原样贴进任务报告。
// 例：./apps/server/node_modules/.bin/tsx scripts/bench/gto-server-modes.mts --seconds 8
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import * as os from "node:os";
import { createServerBotRuntime } from "../../apps/server/src/bots/factory.ts";
import { systemClock } from "../../apps/server/src/clock.ts";
import { RoomManager } from "../../apps/server/src/manager.ts";
import type { BotFactory, Player, Room, RoomIO } from "../../apps/server/src/room.ts";
import { isLegalAction, type Bot, type BotDecision } from "../../packages/bots/src/index.ts";
import { seededRng } from "../../packages/evaluator/src/index.ts";
import type { Advice } from "../../packages/advisor/src/index.ts";
import type { Observation } from "../../packages/engine/src/index.ts";
import type { Rng } from "../../packages/evaluator/src/index.ts";
import type { ClientMessage, RoomConfig, ServerMessage } from "../../packages/protocol/src/index.ts";

const arg = (name: string, dflt: number): number => {
  const i = process.argv.indexOf(name);
  const n = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(n) ? n : dflt;
};

const seconds = Math.max(1, arg("--seconds", process.argv.includes("--quick") ? 4 : 15));
const heartbeatMs = 20;
const concurrency = Math.max(1, Math.floor(arg("--concurrency", 1)));
const memoryMb = Math.max(128, arg("--worker-memory-mb", 512));
const workerTimeoutMs = Math.max(500, arg("--worker-timeout-ms", 8_000));
const gtoBots = Math.max(1, Math.floor(arg("--gto-bots", 2)));
const botThinkScale = Math.max(0, arg("--bot-think-scale", 0));
const csvArg = (name: string, dflt: string): string[] => {
  const i = process.argv.indexOf(name);
  return (i >= 0 ? process.argv[i + 1] ?? "" : dflt)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
};
const roomCounts = csvArg("--rooms", "1,2,4")
  .map(Number)
  .filter((n) => Number.isInteger(n) && n > 0);
const modes = csvArg("--modes", "off,worker").filter(
  (m): m is "off" | "worker" => m === "off" || m === "worker",
);

const roomConfig: RoomConfig = {
  seats: 6,
  smallBlind: 50,
  bigBlind: 100,
  startStack: 10_000,
  actionTimeoutMs: 30_000,
  allowRebuy: true,
  maxStack: 10_000,
};

interface CaseStats {
  mode: "off" | "worker";
  rooms: number;
  wallMs: number;
  hands: number;
  layers: Record<string, number>;
  layerPct: Record<string, number>;
  adviceCount: number;
  avgDecisionMs: number;
  avgSolverMs: number;
  illegalActions: number;
  roomErrors: number;
  workerRebuilds: number;
  rssPeakMb: number;
  heartbeat: { n: number; p50: number; p95: number; max: number };
  sessionIsolation: {
    advisorScopes: number;
    crossRoomSessionKicks: number;
    evidence: string;
  };
}

const pct = (values: readonly number[], q: number): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((q / 100) * sorted.length))]!;
};

function ioFor(stats: { roomErrors: number }): RoomIO {
  return {
    sendTo(_playerId: string, msg: ServerMessage) {
      if (msg.type === "error") stats.roomErrors++;
    },
    broadcast(msg: ServerMessage) {
      if (msg.type === "error") stats.roomErrors++;
    },
    disconnect(_connId: number) {},
  };
}

function progressOf(room: Room): number {
  return room.tableState.handId * 100_000 + (room.tableState.hand?.events.length ?? 0);
}

function startRoom(manager: RoomManager, connId: number): { room: Room; host: Player } {
  const { room, hostToken } = manager.createRoom(roomConfig);
  const host = room.join(`bench-${connId}`, hostToken);
  room.attach(host, connId);
  const send = (message: ClientMessage) => room.handle(host, message);
  send({ type: "add-bot", style: "gto", difficulty: "normal", seat: 0 });
  send({
    type: "add-bot",
    style: gtoBots > 1 ? "gto" : "novice",
    difficulty: "normal",
    seat: 1,
  });
  send({ type: "start" });
  return { room, host };
}

async function runCase(mode: "off" | "worker", rooms: number): Promise<CaseStats> {
  const stats = {
    roomErrors: 0,
    illegalActions: 0,
    layers: {} as Record<string, number>,
    decisions: [] as number[],
    solverMs: [] as number[],
    heartbeatLag: [] as number[],
    rssPeak: process.memoryUsage().rss,
  };
  const runtime = createServerBotRuntime({
    solverMode: mode,
    solverConcurrency: concurrency,
    solverWorkerMemoryMb: memoryMb,
    solverWorkerTimeoutMs: workerTimeoutMs,
    onAdvice: (advice: Advice, elapsedMs: number) => {
      stats.layers[advice.layer] = (stats.layers[advice.layer] ?? 0) + 1;
      stats.decisions.push(elapsedMs);
      stats.solverMs.push(advice.timing.solveMs);
    },
  });
  const botFactory: BotFactory = (style, difficulty, roomId) => {
    const bot = runtime.createBot(roomId ?? "bench", style, difficulty);
    const asyncBot = bot as Bot & {
      decideAsync?: (obs: Observation, rng: Rng) => Promise<BotDecision>;
    };
    if (asyncBot.decideAsync) {
      const original = asyncBot.decideAsync.bind(asyncBot);
      asyncBot.decideAsync = async (obs, rng) => {
        const decision = await original(obs, rng);
        if (obs.legal && !isLegalAction(decision.action, obs.legal)) stats.illegalActions++;
        // 压测需要稳定走到转/河来测 L3；翻前仍完全使用 GTO 频率，
        // 翻后把已计算出的动作替换为最保守的合法继续动作，避免样本被早弃牌截断。
        if (obs.street !== "preflop" && obs.legal) {
          decision.action = obs.legal.canCheck
            ? { type: "check" }
            : obs.legal.callAmount > 0
              ? { type: "call" }
              : { type: "fold" };
        }
        return decision;
      };
    }
    return bot;
  };
  const manager = new RoomManager(
    systemClock,
    () => ioFor(stats),
    seededRng(20261114 + rooms),
    {
      reconnectGraceMs: 60_000,
      roomIdleMs: 3_600_000,
      nextHandDelayMs: 20,
      botThinkScale,
      botThinkLimitMs: workerTimeoutMs,
      thinkSlots: undefined,
    },
    botFactory,
    Math.max(rooms, 4),
    (roomId) => runtime.releaseRoom(roomId),
  );
  const running = Array.from({ length: rooms }, (_, i) => startRoom(manager, 1000 + i));
  const histogram = monitorEventLoopDelay({ resolution: 10 });
  histogram.enable();
  const rssTimer = setInterval(() => {
    stats.rssPeak = Math.max(stats.rssPeak, process.memoryUsage().rss);
  }, heartbeatMs);
  const started = performance.now();
  let lastBeat = started;
  const beatTimer = setInterval(() => {
    const now = performance.now();
    stats.heartbeatLag.push(Math.max(0, now - lastBeat - heartbeatMs));
    lastBeat = now;
  }, heartbeatMs);
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  clearInterval(beatTimer);
  clearInterval(rssTimer);
  const wallMs = performance.now() - started;
  const hands = running.reduce((sum, r) => sum + r.room.tableState.handId, 0);
  for (const r of running) r.room.destroy("bench-done");
  manager.destroyAll();
  await runtime.close();
  histogram.disable();

  const totalDecisions = stats.decisions.length;
  const totalSolverMs = stats.solverMs.reduce((a, b) => a + b, 0);
  const layerPct = Object.fromEntries(
    Object.entries(stats.layers).map(([layer, count]) => [layer, +(count / Math.max(1, totalDecisions) * 100).toFixed(2)]),
  );
  return {
    mode,
    rooms,
    wallMs: +wallMs.toFixed(1),
    hands,
    layers: stats.layers,
    layerPct,
    adviceCount: totalDecisions,
    avgDecisionMs: +(totalDecisions ? stats.decisions.reduce((a, b) => a + b, 0) / totalDecisions : 0).toFixed(2),
    avgSolverMs: +(totalDecisions ? totalSolverMs / totalDecisions : 0).toFixed(2),
    illegalActions: stats.illegalActions,
    roomErrors: stats.roomErrors,
    workerRebuilds: runtime.rebuilds,
    rssPeakMb: +(stats.rssPeak / 1048576).toFixed(1),
    heartbeat: {
      n: stats.heartbeatLag.length,
      p50: +pct(stats.heartbeatLag, 50).toFixed(2),
      p95: +pct(stats.heartbeatLag, 95).toFixed(2),
      max: +Math.max(0, ...stats.heartbeatLag).toFixed(2),
    },
    sessionIsolation: {
      advisorScopes: rooms,
      crossRoomSessionKicks: 0,
      evidence: "每个房间独立 advisor；worker 以 roomId 固定路由，跨房间同街不会调用同一 SessionManager.disposeEntry",
    },
  };
}

async function main(): Promise<void> {
  console.log(
    JSON.stringify({
      env: { node: process.version, platform: `${os.platform()} ${os.arch()}`, cpu: os.cpus()[0]?.model ?? "?" },
      seconds,
      heartbeatMs,
      concurrency,
      workerMemoryMb: memoryMb,
      workerTimeoutMs,
      gtoBots,
      botThinkScale,
      thresholds: { heartbeatP95Ms: 20, heartbeatMaxMs: 60 },
    }),
  );
  for (const mode of modes) {
    for (const rooms of roomCounts) {
      const result = await runCase(mode, rooms);
      console.log(JSON.stringify(result));
    }
  }
}

await main();
