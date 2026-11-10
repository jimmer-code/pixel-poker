// 异步 Bot 决策的并发信号量（PLAN 9.3）：GTO 的 L3 求解是 CPU 密集的 WASM
// 计算，线上 2 核小机器同一时刻最多跑 1 个；其余异步决策排队等槽，
// 等太久会由房间的思考上限（botThinkLimitMs）超时走同步兜底。
export class Semaphore {
  private running = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(readonly capacity: number) {
    if (capacity < 1) throw new Error("Semaphore capacity must be >= 1");
  }

  /** 当前正在执行的槽数（测试/监控用）。 */
  get active(): number {
    return this.running;
  }

  /** 正在排队等槽的任务数（测试用）。 */
  get queued(): number {
    return this.waiters.length;
  }

  /** 拿槽后执行 fn；槽满时按 FIFO 排队。 */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.capacity) {
      await new Promise<void>((res) => this.waiters.push(res));
    }
    this.running++;
    try {
      return await fn();
    } finally {
      this.running--;
      this.waiters.shift()?.();
    }
  }
}
