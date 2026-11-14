// T-33：服务端 worker 模式的最小回归。
import { afterEach, describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import { createServerBotRuntime } from "../src/bots/factory";
import { systemClock } from "../src/clock";
import { RoomManager } from "../src/manager";
import { configFromEnv } from "../src/env";
import type { RoomConfig } from "@pp/protocol";

const config: RoomConfig = {
  seats: 6,
  smallBlind: 5,
  bigBlind: 10,
  startStack: 1_000,
  actionTimeoutMs: 2_000,
  allowRebuy: true,
  maxStack: 1_000,
};

const runtimes: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) await runtime.close();
});

function makeManager(runtime: ReturnType<typeof createServerBotRuntime>) {
  return new RoomManager(
    systemClock,
    () => ({ sendTo() {}, broadcast() {}, disconnect() {} }),
    seededRng(33),
    {
      reconnectGraceMs: 60_000,
      roomIdleMs: 3_600_000,
      nextHandDelayMs: 0,
      botThinkScale: 0,
      botThinkLimitMs: 500,
    },
    (style, difficulty, roomId) => runtime.createBot(roomId!, style, difficulty),
    10,
    (roomId) => runtime.releaseRoom(roomId),
  );
}

describe("服务端 solver 模式", () => {
  it("默认 off，显式 worker 才启用 worker_threads 配置", () => {
    expect(configFromEnv({}).serverSolver).toBe("off");
    const cfg = configFromEnv({
      PP_SERVER_SOLVER: "worker",
      PP_SOLVER_CONCURRENCY: "2",
      PP_SOLVER_WORKER_MEMORY_MB: "384",
      PP_SOLVE_LIB_CACHE_ENTRIES: "7",
      PP_SOLVE_LIB_CACHE_MB: "64",
    });
    expect(cfg.serverSolver).toBe("worker");
    expect(cfg.solverConcurrency).toBe(2);
    expect(cfg.solverWorkerMemoryMb).toBe(384);
    expect(cfg.solveLibCacheEntries).toBe(7);
    expect(cfg.solveLibCacheMb).toBe(64);
  });

  it("worker 崩溃/超时只影响当前决策，worker 自动重建且房间继续推进", async () => {
    const runtime = createServerBotRuntime({
      solverMode: "worker",
      solverConcurrency: 1,
      solverWorkerMemoryMb: 256,
      solverWorkerTimeoutMs: 1,
    });
    runtimes.push(runtime);
    const manager = makeManager(runtime);
    const { room, hostToken } = manager.createRoom(config);
    const host = room.join("worker-test", hostToken);
    room.attach(host, 1);
    room.handle(host, { type: "add-bot", style: "gto", difficulty: "normal", seat: 0 });
    room.handle(host, { type: "add-bot", style: "gto", difficulty: "normal", seat: 1 });
    room.handle(host, { type: "start" });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(room.tableState.handId).toBeGreaterThan(0);
    // preflop L1 仍可在 worker 超时后回到房间同步路径，未产生非法动作/崩溃。
    expect(runtime.rebuilds).toBeGreaterThan(0);
    room.destroy("test");
    manager.destroyAll();
  });
});
