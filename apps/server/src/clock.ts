// 时钟抽象：游戏逻辑里所有定时器都走 Clock，正式用 systemClock，测试注入 ManualClock 加速。
export interface TimerHandle {
  readonly __timer: unique symbol;
}

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(h: TimerHandle): void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms) as unknown as TimerHandle,
  clearTimeout: (h) => clearTimeout(h as unknown as NodeJS.Timeout),
};

interface Entry {
  at: number;
  seq: number;
  fn: () => void;
  cancelled: boolean;
}

/** 手动推进的时钟：测试里用 advance() 触发到期的定时器，断线重连/行动超时等都可确定性测。 */
export class ManualClock implements Clock {
  private t = 0;
  private seq = 0;
  private entries: Entry[] = [];

  now(): number {
    return this.t;
  }

  setTimeout(fn: () => void, ms: number): TimerHandle {
    const e: Entry = { at: this.t + Math.max(0, ms), seq: this.seq++, fn, cancelled: false };
    this.entries.push(e);
    return e as unknown as TimerHandle;
  }

  clearTimeout(h: TimerHandle): void {
    (h as unknown as Entry).cancelled = true;
  }

  /** 推进 ms 毫秒，按到期顺序执行定时器（执行中新注册且已到期的也会跑） */
  advance(ms: number): void {
    const until = this.t + ms;
    for (;;) {
      let next: Entry | null = null;
      for (const e of this.entries) {
        if (e.cancelled || e.at > until) continue;
        if (!next || e.at < next.at || (e.at === next.at && e.seq < next.seq)) next = e;
      }
      if (!next) break;
      next.cancelled = true;
      this.t = Math.max(this.t, next.at);
      next.fn();
    }
    this.t = until;
    this.entries = this.entries.filter((e) => !e.cancelled);
  }

  /** 执行当前已到期（at <= now）的全部定时器 */
  flush(): void {
    this.advance(0);
  }
}
