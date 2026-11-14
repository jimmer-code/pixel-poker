// 服务端 GTO worker 池。每个房间固定路由到一个 worker；worker 内再按 roomId
// 持有独立 advisor，因此 tracker 的同街会话不会跨房间互相 dispose。
import { Worker } from "node:worker_threads";
import type { Observation } from "@pp/engine";
import type { Advice, Advisor } from "@pp/advisor";

interface WorkerResult {
  type: "result";
  id: number;
  result: Advice;
}

interface WorkerError {
  type: "error";
  id: number;
  error: string;
}

type WorkerMessage = WorkerResult | WorkerError;

interface Job {
  id: number;
  roomId: string;
  observation: Observation;
  heroSeat: number;
  timeoutMs: number;
  resolve: (advice: Advice) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout | null;
}

interface WorkerSlot {
  index: number;
  worker: Worker;
  queue: Job[];
  current: Job | null;
  closing: boolean;
  failed: boolean;
}

export interface SolverWorkerPoolOptions {
  workerCount: number;
  memoryMb: number;
  timeoutMs: number;
  solveLibCacheEntries?: number;
  solveLibCacheBytes?: number;
}

export class SolverWorkerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SolverWorkerError";
  }
}

/**
 * worker_threads 池：一个 worker 同时只处理一个 advise，避免同一 advisor 的
 * session pump 交错；不同房间通过稳定分配并行。worker 崩溃/超时会自动重建。
 */
export class SolverWorkerPool {
  private readonly slots: WorkerSlot[] = [];
  private readonly assignments = new Map<string, number>();
  private nextAssignment = 0;
  private nextJobId = 1;
  private closed = false;
  private _rebuilds = 0;

  constructor(private readonly opts: SolverWorkerPoolOptions) {
    const count = Math.max(1, Math.floor(opts.workerCount));
    for (let i = 0; i < count; i++) this.slots.push(this.spawn(i));
  }

  get workerCount(): number {
    return this.slots.length;
  }

  get rebuilds(): number {
    return this._rebuilds;
  }

  /** 返回一个按房间隔离、失败时在主线程走 solver:null advisor 的代理。 */
  advisor(roomId: string, fallback: () => Advisor): Advisor {
    return {
      advise: async (observation, heroSeat = observation.seat) => {
        try {
          return await this.request(roomId, observation, heroSeat);
        } catch (error) {
          // 房间已销毁/服务正在关闭时不再新建主线程 fallback advisor；Room 的
          // destroyed 检查会丢弃这个迟到结果，确保销毁路径不重新持有资源。
          if (this.closed || !this.assignments.has(roomId)) throw error;
          // worker 故障/超时只影响这次决策；solver:null 会让转/河落到 L4。
          return fallback().advise(observation, heroSeat);
        }
      },
      prewarm: (observation) => this.prewarm(roomId, observation),
    };
  }

  prewarm(roomId: string, observation: Observation): void {
    if (this.closed) return;
    const slot = this.slotFor(roomId);
    if (slot.closing || slot.failed) return;
    try {
      slot.worker.postMessage({ type: "prewarm", roomId, observation });
    } catch {
      this.failSlot(slot, new SolverWorkerError("worker prewarm 发送失败"));
    }
  }

  /** 房间销毁时取消该房间的请求并释放 worker 内对应 advisor/session。 */
  releaseRoom(roomId: string): void {
    const index = this.assignments.get(roomId);
    this.assignments.delete(roomId);
    if (index === undefined) return;
    const slot = this.slots[index];
    if (!slot) return;
    const queued = slot.queue.filter((job) => job.roomId === roomId);
    slot.queue = slot.queue.filter((job) => job.roomId !== roomId);
    for (const job of queued) this.rejectJob(job, new SolverWorkerError("房间已销毁"));
    if (slot.current?.roomId === roomId) {
      this.failSlot(slot, new SolverWorkerError("房间已销毁，取消 worker 会话"), false);
      return;
    }
    if (!slot.closing && !slot.failed) {
      try {
        slot.worker.postMessage({ type: "release", roomId });
      } catch {
        this.failSlot(slot, new SolverWorkerError("worker release 发送失败"));
      }
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const waits: Promise<number>[] = [];
    for (const slot of this.slots) {
      slot.closing = true;
      if (slot.current) {
        this.rejectJob(slot.current, new SolverWorkerError("server closed"));
        slot.current = null;
      }
      for (const job of slot.queue.splice(0)) this.rejectJob(job, new SolverWorkerError("server closed"));
      waits.push(slot.worker.terminate());
    }
    await Promise.allSettled(waits);
  }

  private spawn(index: number): WorkerSlot {
    const worker = new Worker(new URL("./solver-worker.ts", import.meta.url), {
      workerData: {
        solveLibCacheEntries: this.opts.solveLibCacheEntries,
        solveLibCacheBytes: this.opts.solveLibCacheBytes,
      },
      resourceLimits: { maxOldGenerationSizeMb: Math.max(64, this.opts.memoryMb) },
      // tsx/vitest 的 ESM loader 需要沿用到 worker；生产 Node 运行时为空也没关系。
      execArgv: process.execArgv,
    });
    const slot: WorkerSlot = {
      index,
      worker,
      queue: [],
      current: null,
      closing: false,
      failed: false,
    };
    worker.on("message", (message: WorkerMessage) => this.onMessage(slot, message));
    worker.on("error", (error) => this.failSlot(slot, error));
    worker.on("exit", (code) => {
      if (!slot.closing && code !== 0) this.failSlot(slot, new SolverWorkerError(`worker 退出码 ${code}`));
      else if (!slot.closing && !slot.failed) this.failSlot(slot, new SolverWorkerError("worker 意外退出"));
    });
    return slot;
  }

  private slotFor(roomId: string): WorkerSlot {
    let index = this.assignments.get(roomId);
    if (index === undefined) {
      index = this.nextAssignment++ % this.slots.length;
      this.assignments.set(roomId, index);
    }
    return this.slots[index]!;
  }

  private request(roomId: string, observation: Observation, heroSeat: number): Promise<Advice> {
    if (this.closed) return Promise.reject(new SolverWorkerError("worker pool 已关闭"));
    const slot = this.slotFor(roomId);
    return new Promise<Advice>((resolve, reject) => {
      slot.queue.push({
        id: this.nextJobId++,
        roomId,
        observation,
        heroSeat,
        timeoutMs: Math.max(1, this.opts.timeoutMs),
        resolve,
        reject,
        timer: null,
      });
      this.pump(slot);
    });
  }

  private pump(slot: WorkerSlot): void {
    if (this.closed || slot.closing || slot.failed || slot.current || slot.queue.length === 0) return;
    const job = slot.queue.shift()!;
    slot.current = job;
    job.timer = setTimeout(() => {
      this.failSlot(slot, new SolverWorkerError(`worker 请求超时（${job.timeoutMs}ms）`));
    }, job.timeoutMs);
    try {
      slot.worker.postMessage({
        type: "advise",
        id: job.id,
        roomId: job.roomId,
        heroSeat: job.heroSeat,
        observation: job.observation,
      });
    } catch (error) {
      this.failSlot(slot, error instanceof Error ? error : new SolverWorkerError(String(error)));
    }
  }

  private onMessage(slot: WorkerSlot, message: WorkerMessage): void {
    const job = slot.current;
    if (!job || job.id !== message.id) return;
    slot.current = null;
    if (job.timer) clearTimeout(job.timer);
    job.timer = null;
    if (message.type === "result") job.resolve(message.result);
    else job.reject(new SolverWorkerError(message.error));
    this.pump(slot);
  }

  private rejectJob(job: Job, error: Error): void {
    if (job.timer) clearTimeout(job.timer);
    job.timer = null;
    job.reject(error);
  }

  private failSlot(slot: WorkerSlot, error: unknown, countRebuild = true): void {
    if (slot.closing || slot.failed) return;
    slot.failed = true;
    if (countRebuild) this._rebuilds++;
    const current = slot.current;
    slot.current = null;
    if (current) this.rejectJob(current, error instanceof Error ? error : new SolverWorkerError(String(error)));
    const queued = slot.queue.splice(0);
    void slot.worker.terminate().catch(() => {});
    if (this.closed) {
      for (const job of queued) this.rejectJob(job, new SolverWorkerError("worker pool 已关闭"));
      return;
    }
    // 保留房间队列，在同一 worker 槽位重建，房间路由和会话边界不变。
    setTimeout(() => {
      if (this.closed) {
        for (const job of queued) this.rejectJob(job, new SolverWorkerError("worker pool 已关闭"));
        return;
      }
      const replacement = this.spawn(slot.index);
      this.slots[slot.index] = replacement;
      // request() 可能在重建等待的这一拍已经把新任务排到旧 slot.queue；一并搬走。
      replacement.queue.push(...queued, ...slot.queue.splice(0));
      this.pump(replacement);
    }, 0);
  }
}
