// 发牌流与 Bot 决策流分离（T-41 / PLAN 6.4.1「AI 公平性」的补缺口）。
//
// 问题：以前 startHand(state, rng) 与 bot.decide(obs, rng) 共用同一个可变 Rng。
// 正式发牌用 cryptoRng 时不可利用，但测试/模拟用 seededRng 时，Bot 从共享流里多取
// 或少取随机数都会改变后面的牌，「Bot 只能拿 Observation」的硬承诺因此打了折扣
// （2026-11-15 试玩报告 4.2）。本模块把随机性拆成两条互不影响的流：
//
// - deal（发牌流）：只给 startHand。它是源流的只读门面，源流是什么安全级别就是什么：
//   seeded 源 → 同种子可复现；crypto 源 → 仍然是 CSPRNG，不会因为拆分被降级成
//   32 位种子的伪随机数。Bot 永远拿不到这个引用。
// - decide（Bot 决策流）：拆分时从源流固定抽 4 个 32 位值（128 bit）做种子，之后只用来
//   派生每次决策的子流，不参与发牌。seeded 源下它同样是确定性的（可复现）；crypto
//   源下它的种子来自 CSPRNG，对局内不可预测。
//
// 为什么发牌流直接复用源流：调用点只拿得到 Rng，无法可靠区分 seededRng / cryptoRng；
// 若把两条流都改成用抽出来的 32 位种子重建的伪随机数，生产发牌就会从 CSPRNG 降级为
// 可预测的 mulberry32（看过几张牌就能反推状态）。所以拆分只额外抽决策流的种子，发牌
// 流保持源流的性质。代价是同种子下标出来的牌序和拆分前不同（T-41 已知且接受）。
//
// deriveRng(parent, ...keys)：按 handId / seat / 决策序号等键派生一条只读子流。
// 对派生流（splitRng / deriveRng 产出的）按 (父种子, keys) 直接哈希出子种子，不消耗
// 父流：同键同子流、不同键互相独立，Bot 在子流里取多少次都不会影响后面的牌，也不会
// 影响别的决策。对普通 Rng（例如测试里直接 new 的 seededRng）只能从父流抽一个种子，
// 行为同样确定，但「同键同子流」只在父流是派生流时成立。
//
// 子流对象一律 Object.freeze：Bot 不能改方法、不能挂状态，每次决策都是全新对象。
import { cryptoRng, seededRng, type Rng } from "./rng";

/** 发牌流 + Bot 决策流。两条流互不影响。 */
export interface RngStreams {
  /** 发牌流：只给 startHand 用。 */
  readonly deal: Rng;
  /** Bot 决策流：只用来派生每次决策的只读子流。 */
  readonly decide: Rng;
}

/**
 * 决策子流的派生方式：
 * - "seeded"（默认）：确定性派生，同种子完全一致，测试和模拟可复现；
 * - "crypto"：每次派生直接给一条新的 CSPRNG，不可复现（生产环境明确传入 CSPRNG 源时可用）。
 */
export type DecideRngMode = "seeded" | "crypto";

interface StreamMeta {
  /** seeded 流的种子；crypto 流没有种子，置 0。 */
  seed: number;
  mode: DecideRngMode;
}

/** 派生流的元信息（不挂在流对象上，流对象保持冻结、只暴露 next()）。 */
const streamMeta = new WeakMap<Rng, StreamMeta>();

/** 32 位混合：保证哈希结果雪崩，键只差一个字符也会得到完全不同的种子。 */
function mix32(h: number, value: number): number {
  let x = (h ^ (value >>> 0)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/**
 * 把种子和键哈希成一个 32 位种子（FNV-1a + 最终雪崩）。
 * 键的类型也参与哈希，避免 1 和 "1" 撞车、拼接歧义（"ab"+"c" vs "a"+"bc"）。
 */
function hashKeys(seed: number, keys: readonly (string | number)[]): number {
  let h = (seed >>> 0) ^ 0x811c9dc5;
  for (const key of keys) {
    const text = `${typeof key}:${String(key)}|`;
    for (let i = 0; i < text.length; i++) {
      h = (h ^ text.charCodeAt(i)) >>> 0;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return mix32(h, 0x9e3779b9);
}

/** 从任意 Rng 抽一个 32 位种子（恰好消耗 1 次）。 */
function drawSeed(rng: Rng): number {
  return Math.floor(rng.next() * 0x1_0000_0000) >>> 0;
}

/** 建一条确定性的只读派生流。 */
function makeSeededStream(seed: number): Rng {
  const rng = Object.freeze(seededRng(seed >>> 0));
  streamMeta.set(rng, { seed: seed >>> 0, mode: "seeded" });
  return rng;
}

/** 建一条 CSPRNG 只读流（每次 next 都取新熵，不可预测、不可复现）。 */
function makeCryptoStream(): Rng {
  const rng = Object.freeze(cryptoRng());
  streamMeta.set(rng, { seed: 0, mode: "crypto" });
  return rng;
}

/**
 * 拆分随机性：返回发牌流（deal）与 Bot 决策流（decide）。
 *
 * - 传数字种子：两条流都从种子确定性派生（测试/模拟；同种子完全可复现）。
 * - 传 Rng：发牌流是源流的只读门面（源流 seeded 则可复现，源流 crypto 则仍是 CSPRNG）；
 *   决策流从源流抽 128 bit 熵做种子，之后与源流无关。
 *
 * opts.decisions = "crypto" 时决策子流改用新的 CSPRNG（不可复现），用于明确以 CSPRNG
 * 为源、连 Bot 的随机性也不想可预测的场景；默认 "seeded" 保证测试可复现。
 */
export function splitRng(source: Rng | number, opts?: { decisions?: DecideRngMode }): RngStreams {
  const mode = opts?.decisions ?? "seeded";
  let deal: Rng;
  let decide: Rng;
  if (typeof source === "number") {
    deal = makeSeededStream(hashKeys(source, ["deal"]));
    decide = mode === "crypto" ? makeCryptoStream() : makeSeededStream(hashKeys(source, ["decide"]));
  } else {
    // 只读门面：保留源流的安全级别，同时让发牌流有一个独立对象（Bot 拿到的都不是它）。
    deal = Object.freeze({ next: () => source.next() });
    if (mode === "crypto") {
      decide = makeCryptoStream();
    } else {
      const e0 = drawSeed(source);
      const e1 = drawSeed(source);
      const e2 = drawSeed(source);
      const e3 = drawSeed(source);
      decide = makeSeededStream(hashKeys(e0, [e1, e2, e3, "decide"]));
    }
  }
  return Object.freeze({ deal, decide });
}

/**
 * 按 key 派生一条只读子流（每次 Bot 决策一条）。
 * 派生流上按 (种子, keys) 哈希，不消耗父流：同键得到同一序列，不同键独立，
 * 子流取多少次都不影响父流或其它子流。传普通 Rng 时退化为「从父流抽一个种子」
 * （消耗 1 次，仍确定，但同键不同调用会得到不同序列）。
 */
export function deriveRng(parent: Rng, ...keys: (string | number)[]): Rng {
  const meta = streamMeta.get(parent);
  if (meta?.mode === "crypto") return makeCryptoStream();
  if (meta) return makeSeededStream(hashKeys(meta.seed, keys));
  return makeSeededStream(hashKeys(drawSeed(parent), keys));
}
