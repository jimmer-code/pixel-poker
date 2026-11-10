// 共享约定：所有随机性都通过 Rng 注入，测试用可复现种子，正式用 CSPRNG。
export interface Rng {
  /** [0, 1) 均匀分布 */
  next(): number;
}

/** 可复现的伪随机数（mulberry32），只用于测试和模拟 */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** 密码学安全随机数（浏览器和 Node 都有 globalThis.crypto） */
export function cryptoRng(): Rng {
  const buf = new Uint32Array(1);
  return {
    next() {
      globalThis.crypto.getRandomValues(buf);
      return buf[0]! / 4294967296;
    },
  };
}

/** 整数 [0, n) */
export function randInt(rng: Rng, n: number): number {
  return Math.floor(rng.next() * n);
}

/** Fisher–Yates 洗牌，返回新数组 */
export function shuffle<T>(rng: Rng, items: readonly T[]): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
