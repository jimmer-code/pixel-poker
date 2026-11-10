// T-26 实测：服务端 GTO L3 WASM 求解期间的 Node 事件循环延迟。
//
// 跑法（仓库根目录，先 pnpm build:solver 生成 WASM 产物）：
//   ./apps/server/node_modules/.bin/tsx scripts/bench/gto-latency.mts [--quick] [--a-s N] [--b-s N]
//
// 结构：
//   probe — WASM 原语计时：以 srp-btn-vs-bb 场景转牌点开一个渐进会话，
//           逐次记录 开会话 / step(4) / snapshot / dispose 的同步耗时（归因用）。
//   A     — 单房间：2 个 GTO Bot 单挑（HU 必为 BTN-vs-BB，命中 srp-btn-vs-bb /
//           3bet-bb-vs-btn 场景 → 转/河触发真 L3）。advisor 用生产同款
//           createNodeAdvisor（解库指 data/solves/sample；未覆盖翻牌按
//           「翻牌未求解」降级但场景仍有效，转/河照常 L3）。
//   B     — 双房间并发：两个房间各 2 个 GTO Bot，共享同一 advisor 与
//           Semaphore(1)（生产 server.ts 的接线），验证跨房间串行、排队与
//           事件循环行为。
//
// 指标：monitorEventLoopDelay 全量直方图 + 20ms 心跳迟到样本 + 每 20ms 采样
// 信号量 active/queued + advise 分层/耗时/solveMs + 手数 + 兜底/非法/错误计数。
// 只打印 JSON 到 stdout，不写大文件。
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import * as os from "node:os";
import { fileURLToPath } from "node:url";

import { systemClock } from "../../apps/server/src/clock.ts";
import { RoomManager } from "../../apps/server/src/manager.ts";
import { Semaphore } from "../../apps/server/src/bots/slots.ts";
import type { BotFactory, Player, Room, RoomIO } from "../../apps/server/src/room.ts";
import { createGtoBot, isLegalAction } from "../../packages/bots/src/index.ts";
import {
  createAdvisor,
  createNodeAdvisor,
  type Advice,
  type Advisor,
  type SolverLike,
  type SolverSessionLike,
} from "../../packages/advisor/src/index.ts";
import {
  decodeFlopFile,
  loadBetTree,
  loadFlopIndex,
  representativeOf,
  solve,
  solveSpec,
  startSessionSpec,
  type SolverSession,
} from "../../packages/solver/src/index.ts";
import { readFile } from "node:fs/promises";
import { seededRng, type Card } from "../../packages/evaluator/src/index.ts";
import type { ClientMessage, RoomConfig, ServerMessage } from "../../packages/protocol/src/index.ts";
import type { Observation } from "../../packages/engine/src/index.ts";

// ---------- 参数 ----------
const arg = (name: string, dflt: number): number => {
  const i = process.argv.indexOf(name);
  const v = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isFinite(v) ? v : dflt;
};
const QUICK = process.argv.includes("--quick");
const PHASE_A_S = arg("--a-s", QUICK ? 25 : 90);
const PHASE_B_S = arg("--b-s", QUICK ? 25 : 90);
const PROBE_STEPS = arg("--probe-steps", QUICK ? 8 : 24);

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const SOLVE_LIB_DIR = `${REPO}/data/solves/sample`;

// 与生产场景对齐的房规：100bb 筹码深，BTN 开 2.5bb、BB 跟注后翻牌 pot=500、
// 有效筹码 9750，落在 srp-btn-vs-bb（pot 550 / 9750，容差 15%）内；
// BB 3bet 线则命中 3bet-bb-vs-btn（default 树）。
const ROOM_CONFIG: RoomConfig = {
  seats: 6,
  smallBlind: 50,
  bigBlind: 100,
  startStack: 10_000,
  actionTimeoutMs: 30_000,
  allowRebuy: true,
  maxStack: 10_000,
};

const HEARTBEAT_MS = 20;

// ---------- 指标采集 ----------
interface AdviseRec {
  t0: number;
  t1: number;
  layer: string;
  solveMs: number;
  expl?: number;
  iters?: number;
}
interface PhaseStats {
  label: string;
  wallMs: number;
  handsStarted: number;
  roomErrors: ServerMessage[];
  rebuilds: number;
  stalls: number;
  advise: AdviseRec[];
  asyncDecides: number;
  asyncErrs: number;
  illegalActions: number;
  fallbacks: number;
  heartbeatLagMs: number[];
  heartbeatAt: number[];
  slotSamples: { active: number; queued: number }[];
  histogram: ReturnType<monitorEventLoopDelay> | null;
  /** 插桩 advisor 才有：每个 >20ms 的 solver 同步调用（归因用）。 */
  syncCalls: { name: string; t0: number; ms: number }[];
}

const pct = (xs: number[], q: number): number => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((q / 100) * s.length))]!;
};
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function makeIo(stats: PhaseStats): RoomIO {
  return {
    sendTo(_p: string, m: ServerMessage) {
      if (m.type === "error") stats.roomErrors.push(m);
    },
    broadcast(m: ServerMessage) {
      if (m.type === "error") stats.roomErrors.push(m);
    },
    disconnect(_c: number) {},
  };
}

interface BenchRoom {
  room: Room;
  host: Player;
  /** 进度信号：handId*10000 + 本手事件数（长求解的手 handId 不变但事件在涨）。 */
  lastProgress: number;
  lastChangeAt: number;
  handsCredited: number;
}

const progressOf = (room: Room): number =>
  room.tableState.handId * 100_000 + (room.tableState.hand?.events.length ?? 0);

function startRoom(manager: RoomManager, stats: PhaseStats, connBase: number): BenchRoom {
  const { room, hostToken } = manager.createRoom(ROOM_CONFIG);
  const host = room.join("host", hostToken);
  room.attach(host, connBase);
  const send = (m: ClientMessage) => room.handle(host, m);
  send({ type: "add-bot", style: "gto", difficulty: "normal", seat: 0 });
  send({ type: "add-bot", style: "gto", difficulty: "normal", seat: 1 });
  send({ type: "start" });
  void stats;
  return {
    room,
    host,
    lastProgress: progressOf(room),
    lastChangeAt: Date.now(),
    handsCredited: room.tableState.handId,
  };
}

/** 跑一个阶段：nRooms 个房间并行，wallS 墙钟秒数；返回统计。 */
async function runPhase(opts: {
  label: string;
  nRooms: number;
  wallS: number;
  advisor: Advisor;
  slots: Semaphore;
  seed: number;
  /** 插桩 advisor 时传入：把 >20ms 的 solver 同步调用时间记入统计。 */
  syncCalls?: { name: string; t0: number; ms: number }[];
}): Promise<PhaseStats> {
  const stats: PhaseStats = {
    label: opts.label,
    wallMs: 0,
    handsStarted: 0,
    roomErrors: [],
    rebuilds: 0,
    stalls: 0,
    advise: [],
    asyncDecides: 0,
    asyncErrs: 0,
    illegalActions: 0,
    fallbacks: 0,
    heartbeatLagMs: [],
    heartbeatAt: [],
    slotSamples: [],
    histogram: null,
    syncCalls: opts.syncCalls ?? [],
  };

  // advise 包装：记录层级/耗时/求解耗时（advisor 共享，每阶段重新包）。
  const origAdvise = opts.advisor.advise.bind(opts.advisor);
  opts.advisor.advise = async (obs: Observation, seat?: number): Promise<Advice> => {
    const t0 = performance.now();
    const a = await origAdvise(obs, seat);
    stats.advise.push({
      t0,
      t1: performance.now(),
      layer: a.layer,
      solveMs: a.timing.solveMs,
      expl: a.exploitabilityPct,
      iters: a.iterations,
    });
    return a;
  };

  // bot 包装：decideAsync 计数/非法动作/异常；同步 decide 只在异步兜底时被调用。
  const botFactory: BotFactory = (style, _diff) => {
    const inner = createGtoBot({ advisor: opts.advisor, name: `GTO·${style}` });
    const origAsync = inner.decideAsync.bind(inner);
    const origSync = inner.decide.bind(inner);
    inner.decideAsync = async (obs, rng) => {
      try {
        const d = await origAsync(obs, rng);
        stats.asyncDecides++;
        if (obs.legal && !isLegalAction(d.action, obs.legal)) stats.illegalActions++;
        return d;
      } catch (e) {
        stats.asyncErrs++;
        throw e;
      }
    };
    inner.decide = (obs, rng) => {
      stats.fallbacks++;
      return origSync(obs, rng);
    };
    return inner;
  };

  const manager = new RoomManager(
    systemClock,
    () => makeIo(stats),
    seededRng(opts.seed),
    {
      reconnectGraceMs: 60_000,
      roomIdleMs: 3_600_000,
      nextHandDelayMs: 200,
      botThinkScale: 0, // 提高求解密度（保守：比生产 think=1 更密集的 L3 负载）
      botThinkLimitMs: 8_000, // 生产默认
      thinkSlots: opts.slots,
    },
    botFactory,
    10,
  );

  const rooms: BenchRoom[] = [];
  for (let i = 0; i < opts.nRooms; i++) rooms.push(startRoom(manager, stats, 100 + i * 10));

  const hist = monitorEventLoopDelay({ resolution: 20 });
  hist.enable();
  const t0 = Date.now();
  const perfT0 = performance.now();

  // 心跳：固定间隔计时器，记录「实际触发 − 期望」迟到（= 事件循环被占的时间）。
  let lastBeat = perfT0;
  const heartbeat = setInterval(() => {
    const now = performance.now();
    stats.heartbeatLagMs.push(Math.max(0, now - lastBeat - HEARTBEAT_MS));
    stats.heartbeatAt.push(now);
    lastBeat = now;
  }, HEARTBEAT_MS);

  // 信号量采样 + 房间停滞看护（Bot 输光无法 rebuy → 重建房间续测；进度信号
  // 含事件数，长求解的手不会被误判）。
  const watchdog = setInterval(() => {
    stats.slotSamples.push({ active: opts.slots.active, queued: opts.slots.queued });
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i]!;
      const pr = progressOf(r.room);
      if (pr !== r.lastProgress) {
        r.lastProgress = pr;
        r.lastChangeAt = Date.now();
        continue;
      }
      if (Date.now() - r.lastChangeAt > 45_000) {
        stats.stalls++;
        stats.handsStarted += r.room.tableState.handId - r.handsCredited;
        r.room.destroy("bench-stall");
        rooms[i] = startRoom(manager, stats, 100 + i * 10);
        stats.rebuilds++;
      }
    }
  }, 20);

  await new Promise((r) => setTimeout(r, opts.wallS * 1000));

  clearInterval(heartbeat);
  clearInterval(watchdog);
  for (const r of rooms) {
    stats.handsStarted += r.room.tableState.handId - r.handsCredited;
    r.room.destroy("bench-done");
  }
  manager.destroyAll();
  // 触发 bumpHand → disposeAll 释放后台求解会话泵，避免挂住进程退出。
  try {
    opts.advisor.prewarm({ handId: 1 << 30, events: [] } as unknown as Observation);
  } catch {
    /* 只借 bumpHand 释放后台求解会话 */
  }
  await new Promise((r) => setTimeout(r, 50));
  hist.disable();
  stats.histogram = hist;
  stats.wallMs = Date.now() - t0;

  opts.advisor.advise = origAdvise;
  return stats;
}

// ---------- probe：WASM 原语计时 ----------
async function probe(): Promise<Record<string, unknown>> {
  const betTree = await loadBetTree("medium");
  const spec = {
    // srp-btn-vs-bb 场景转牌点（data/scenarios/6max-100bb.yaml 的范围，AhKd2c7s 面）。
    oopRange:
      "22,32s,33,42s,43s,44,53s,54s,55,64s,65s,66,74s:0.75,75s,76s,84s:0.25,85s,86s,87s,95s,96s,97s,98s,A2s,A3o,A3s,A4o,A4s:0.75,A5s,A6o,A6s,A7o:0.25,A7s,A8o,A8s,A9o,A9s,AJo:0.25,ATo,J2s,J3s,J4s,J5s,J6s,J7s,J8s,J9o,J9s,JTo,JTs,K2s,K3s,K4s,K5s,K6o,K6s,K7o,K7s,K8o,K8s,K9o,K9s,KJo,KJs:0.75,KQo,KTo,KTs,Q2s:0.75,Q3s,Q4s:0.5,Q5s,Q6s,Q7s,Q8s,Q9o,Q9s,QJo,QJs,QTo,QTs,T4s,T5s:0.75,T6s,T7s,T8o,T8s,T9s",
    ipRange:
      "22,33,44,55,66,77,87s:0.75,88,97s,98s,99,A2o,A2s,A3o,A3s,A4o,A4s,A5o,A5s,A6o,A6s,A7o,A7s,A8o,A8s,A9o,A9s,AA,AJo,AJs,AKo,AKs,AQo,AQs,ATo,ATs,J5s,J6s,J7s,J8s,J9o,J9s,JJ,JTo,JTs,K2s,K3s,K4s,K5o:0.25,K5s,K6o,K6s,K7o,K7s,K8o,K8s,K9o,K9s,KJo,KJs,KK,KQo,KQs,KTo,KTs,Q2s:0.5,Q3s,Q4s,Q5s,Q6s,Q7s,Q8o:0.5,Q8s,Q9o,Q9s,QJo,QJs,QQ,QTo,QTs,T7s,T8s,T9o,T9s,TT",
    board: ["Ah", "Kd", "2c", "7s"] as Card[],
    pot: 550,
    effectiveStack: 9750,
    betTree,
    targetExploitabilityPct: 0.5,
    maxIterations: 600,
    expandDepth: 2,
    compression: true,
  };

  const open0 = performance.now();
  const session: SolverSession = await startSessionSpec(spec); // ctor 在内部同步跑
  const openMs = performance.now() - open0;

  const stepMs: number[] = [];
  const snapshotMs: number[] = [];
  let status: { iterations: number; exploitabilityPct: number; converged: boolean } | null = null;
  for (let i = 0; i < PROBE_STEPS; i++) {
    const t0 = performance.now();
    status = await session.step(4); // 生产 stepBatchIters=4
    stepMs.push(performance.now() - t0);
    await new Promise((r) => setTimeout(r, 0)); // 与生产 pump 批间让出一致
    if (i % 6 === 5 || status.converged) {
      const s0 = performance.now();
      await session.snapshot();
      snapshotMs.push(performance.now() - s0);
    }
    if (status.converged) break;
  }
  const d0 = performance.now();
  session.dispose();
  const disposeMs = performance.now() - d0;
  return {
    tree: "medium",
    scenario: "srp-btn-vs-bb turn AhKd2c7s pot550 eff9750（范围 = 场景清单原始口径）",
    openMs: +openMs.toFixed(1),
    stepMs: stepMs.map((x) => +x.toFixed(1)),
    snapshotMs: snapshotMs.map((x) => +x.toFixed(1)),
    disposeMs: +disposeMs.toFixed(1),
    finalStatus: status,
  };
}

// ---------- 插桩 advisor：与 env/node.ts 相同接线 + solver 同步调用计时 ----------
function makeInstrumentedAdvisor(syncCalls: { name: string; t0: number; ms: number }[]): Advisor {
  const timed = <T>(name: string, fn: () => T): T => {
    const t0 = performance.now();
    const v = fn();
    const ms = performance.now() - t0;
    if (ms > 20) syncCalls.push({ name, t0, ms });
    return v;
  };
  const timedP = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = performance.now();
    const v = await fn();
    const ms = performance.now() - t0;
    if (ms > 20) syncCalls.push({ name, t0, ms });
    return v;
  };
  const solver: SolverLike = {
    solve,
    solveSpec,
    startSession: async (spec) => {
      const inner = await timedP("session.open", () => startSessionSpec(spec));
      const sess: SolverSessionLike = {
        step: (n) => timedP("session.step", () => inner.step(n)),
        snapshot: () => timedP("session.snapshot", () => inner.snapshot()),
        dispose: () => timed("session.dispose", () => inner.dispose()),
      };
      return sess;
    },
  };
  return createAdvisor({
    solveLib: {
      async load(scenarioId, flop) {
        await loadFlopIndex();
        const rep = representativeOf(flop);
        const bytes = await readFile(
          `${SOLVE_LIB_DIR}/${scenarioId}/${rep.flop.join("")}.ppflop`,
        );
        const dec0 = performance.now();
        const solution = await decodeFlopFile(bytes);
        const decMs = performance.now() - dec0;
        if (decMs > 20) syncCalls.push({ name: "lib.decode", t0: dec0, ms: decMs });
        return { exact: rep.exact, flop: rep.flop, solution };
      },
    },
    solver,
    limits: { solve: { stepBatchIters: 1 } }, // 与修复后的 node env 一致
  });
}

/** 尖峰归因：心跳迟到 >100ms 的拍子里，有多少被插桩的 solver 同步调用覆盖。 */
function attributeSpikes(stats: PhaseStats): Record<string, unknown> | null {
  if (stats.syncCalls.length === 0) return null;
  const spikes: { lag: number; covered: number; uncovered: number }[] = [];
  stats.heartbeatLagMs.forEach((lag, i) => {
    if (lag <= 100) return;
    const tEnd = stats.heartbeatAt[i]!;
    const tStart = tEnd - lag - HEARTBEAT_MS; // 这次拍子本应触发到实际触发的区间
    let covered = 0;
    for (const c of stats.syncCalls) {
      const lo = Math.max(tStart, c.t0);
      const hi = Math.min(tEnd, c.t0 + c.ms);
      if (hi > lo) covered += hi - lo;
    }
    spikes.push({ lag: +lag.toFixed(1), covered: +covered.toFixed(1), uncovered: +(lag - covered).toFixed(1) });
  });
  const callKinds: Record<string, { n: number; sumMs: number; maxMs: number }> = {};
  for (const c of stats.syncCalls) {
    const k = (callKinds[c.name] ??= { n: 0, sumMs: 0, maxMs: 0 });
    k.n++;
    k.sumMs += c.ms;
    k.maxMs = Math.max(k.maxMs, c.ms);
  }
  return {
    syncCallsGt20ms: Object.fromEntries(
      Object.entries(callKinds).map(([k, v]) => [
        k,
        { n: v.n, avgMs: +(v.sumMs / v.n).toFixed(1), maxMs: +v.maxMs.toFixed(1) },
      ]),
    ),
    spikesGt100ms: spikes,
  };
}

// ---------- 汇总输出 ----------
function summarize(stats: PhaseStats): Record<string, unknown> {
  const h = stats.histogram;
  const ns = (v: number) => +(v / 1e6).toFixed(2);
  const layers: Record<string, number> = {};
  const l3SolveMs: number[] = [];
  const l3Spans: { start: number; end: number }[] = [];
  for (const a of stats.advise) {
    layers[a.layer] = (layers[a.layer] ?? 0) + 1;
    if (a.layer === "L3") {
      l3SolveMs.push(a.solveMs);
      l3Spans.push({ start: a.t0, end: a.t1 });
    }
  }
  // 心跳迟到按「落在 L3 advise 窗口内 vs 之外」分开统计（后台泵也会算进「之外」，偏保守）。
  const inL3: number[] = [];
  const outL3: number[] = [];
  stats.heartbeatLagMs.forEach((lag, i) => {
    const t = stats.heartbeatAt[i]!;
    if (l3Spans.some((s) => t >= s.start - 50 && t <= s.end + 50)) inL3.push(lag);
    else outL3.push(lag);
  });
  return {
    label: stats.label,
    wallMs: stats.wallMs,
    handsStarted: stats.handsStarted,
    eventLoopDelayMs: h
      ? {
          min: +(h.min / 1e6).toFixed(2),
          mean: +(h.mean / 1e6).toFixed(2),
          p50: ns(h.percentile(50)),
          p75: ns(h.percentile(75)),
          p95: ns(h.percentile(95)),
          p99: ns(h.percentile(99)),
          max: ns(h.max),
        }
      : null,
    heartbeatLagMs: {
      n: stats.heartbeatLagMs.length,
      p50: +pct(stats.heartbeatLagMs, 50).toFixed(2),
      p95: +pct(stats.heartbeatLagMs, 95).toFixed(2),
      p99: +pct(stats.heartbeatLagMs, 99).toFixed(2),
      max: +Math.max(0, ...stats.heartbeatLagMs).toFixed(2),
      over100ms: stats.heartbeatLagMs.filter((x) => x > 100).length,
      over250ms: stats.heartbeatLagMs.filter((x) => x > 250).length,
      duringL3Advise: {
        n: inL3.length,
        p95: +pct(inL3, 95).toFixed(2),
        max: +Math.max(0, ...inL3).toFixed(2),
      },
      outsideL3Advise: {
        n: outL3.length,
        p95: +pct(outL3, 95).toFixed(2),
        max: +Math.max(0, ...outL3).toFixed(2),
      },
    },
    slots: {
      samples: stats.slotSamples.length,
      maxActive: Math.max(0, ...stats.slotSamples.map((s) => s.active)),
      maxQueued: Math.max(0, ...stats.slotSamples.map((s) => s.queued)),
      queuedSamples: stats.slotSamples.filter((s) => s.queued > 0).length,
    },
    advises: {
      total: stats.advise.length,
      layers,
      l3Count: l3SolveMs.length,
      l3SolveMs: {
        n: l3SolveMs.length,
        p50: +pct(l3SolveMs, 50).toFixed(0),
        p95: +pct(l3SolveMs, 95).toFixed(0),
        max: +Math.max(0, ...l3SolveMs).toFixed(0),
        sum: +sum(l3SolveMs).toFixed(0),
      },
      l3ExplPct: stats.advise
        .filter((a) => a.layer === "L3" && a.expl !== undefined)
        .map((a) => +a.expl!.toFixed(2)),
      l3Iters: stats.advise
        .filter((a) => a.layer === "L3" && a.iters !== undefined)
        .map((a) => a.iters),
    },
    decisions: {
      asyncDecides: stats.asyncDecides,
      asyncErrs: stats.asyncErrs,
      illegalActions: stats.illegalActions,
      fallbacks: stats.fallbacks, // 异步超时/出错走同步 decide 的次数
    },
    roomErrors: stats.roomErrors.length,
    rebuilds: stats.rebuilds,
    stalls: stats.stalls,
    spikeAttribution: attributeSpikes(stats),
  };
}

async function main(): Promise<void> {
  const env = {
    node: process.version,
    platform: `${os.platform()} ${os.arch()}`,
    cpu: `${os.cpus()[0]?.model ?? "?"} x${os.cpus().length}`,
    wasm: "packages/solver/wasm (本次 pnpm build:solver 产物, gitignored)",
    solveLib: `data/solves/sample`,
    thinkLimitMs: 8000,
    semaphore: 1,
    heartbeatMs: HEARTBEAT_MS,
    thresholds: { p95EventLoopMs: 100, maxEventLoopMs: 250 },
  };
  console.log(`[env] ${JSON.stringify(env)}`);

  const probeOut = await probe();
  console.log(`[probe] ${JSON.stringify(probeOut)}`);

  // 共享 advisor：与 apps/server/src/bots/factory.ts 的 sharedAdvisor 一致，
  // 解库指向本机 sample 库（data/solves/lib 全量在 InstaBox 上跑）。
  const advisor = createNodeAdvisor({ solveLibDir: SOLVE_LIB_DIR });
  const slots = new Semaphore(1);

  const a = await runPhase({
    label: "A-single-room",
    nRooms: 1,
    wallS: PHASE_A_S,
    advisor,
    slots,
    seed: 20261111,
  });
  console.log(`[A] ${JSON.stringify(summarize(a))}`);

  const b = await runPhase({
    label: "B-two-rooms",
    nRooms: 2,
    wallS: PHASE_B_S,
    advisor,
    slots,
    seed: 424242,
  });
  console.log(`[B] ${JSON.stringify(summarize(b))}`);

  // B2：双房间 + 插桩 solver（接线同修复后 node.ts；>20ms 同步调用逐条计时）——
  // 用来回答残余尖峰是「求解器同步块的叠加」还是「其他（GC/克隆/解码）」。
  const syncCalls: { name: string; t0: number; ms: number }[] = [];
  const instAdvisor = makeInstrumentedAdvisor(syncCalls);
  const b2 = await runPhase({
    label: "B2-two-rooms-instrumented",
    nRooms: 2,
    wallS: PHASE_B_S,
    advisor: instAdvisor,
    slots,
    seed: 777777,
    syncCalls,
  });
  console.log(`[B2] ${JSON.stringify(summarize(b2))}`);

  // 进程退出保险：后台泵若还在跑（理论上 prewarm-bump 已释放），不挂住。
  setTimeout(() => process.exit(0), 2_000).unref();
}

await main();
