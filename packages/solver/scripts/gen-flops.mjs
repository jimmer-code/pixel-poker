// 生成 data/flops/index.json：1755 个花色同构翻牌（含权重）、~150 个代表翻牌、
// 每个翻牌 → 最近代表的映射。确定性输出（无随机）。
//   node packages/solver/scripts/gen-flops.mjs [--count 150] [--out data/flops/index.json]
//
// 代表选法（见 data/flops/README.md）：
//   层 = (pairing, suitShape, keyRank)；unpaired 按高牌，paired 按对子点数，trips 一层。
//   每个非空层保底 1 个，其余名额按层内权重和最大余数法分配；
//   层内先取 medoid（与其他候选点数距离和最小），再 farthest-first 铺到名额数。
import { FULL_DECK } from "../../evaluator/src/cards.ts";
import { canonicalFlop, flopShape, flopDistance } from "../src/flops.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
let TARGET = 150;
let OUT = new URL("../../../data/flops/index.json", import.meta.url).pathname;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--count") TARGET = Number(args[++i]);
  else if (args[i] === "--out") OUT = resolve(args[++i]);
}

// ── 1. 枚举 22100 个真实翻牌 → 1755 个规范形 ──────────────────
const canon = new Map(); // key -> { key, weight, example }
for (let i = 0; i < FULL_DECK.length; i++) {
  for (let j = i + 1; j < FULL_DECK.length; j++) {
    for (let k = j + 1; k < FULL_DECK.length; k++) {
      const cards = [FULL_DECK[i], FULL_DECK[j], FULL_DECK[k]];
      const key = canonicalFlop(cards);
      const e = canon.get(key);
      if (e) e.weight += 1;
      else canon.set(key, { key, weight: 1, example: sortDesc(cards) });
    }
  }
}
function sortDesc(cards) {
  const ord = { s: 3, h: 2, d: 1, c: 0 };
  const ri = (c) => "23456789TJQKA".indexOf(c[0]);
  return [...cards].sort((a, b) => ri(b) - ri(a) || ord[b[1]] - ord[a[1]]);
}

const flops = [...canon.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
const total = flops.reduce((s, f) => s + f.weight, 0);
if (flops.length !== 1755 || total !== 22100) {
  throw new Error(`canonical count ${flops.length} / weight ${total} (expect 1755 / 22100)`);
}

// ── 2. 分层 ──────────────────────────────────────────────────
const shapeOf = new Map(flops.map((f) => [f.key, flopShape(f.example)]));
function stratumKey(shape) {
  const { pairing, suitShape, ranks } = shape;
  const keyRank =
    pairing === "unpaired" ? ranks[0] : pairing === "paired" ? (ranks[0] === ranks[1] ? ranks[0] : ranks[1]) : 0;
  return `${pairing}|${suitShape}|${keyRank}`;
}
const strata = new Map(); // stratumKey -> [flop keys]
for (const f of flops) {
  const sk = stratumKey(shapeOf.get(f.key));
  (strata.get(sk) ?? strata.set(sk, []).get(sk)).push(f.key);
}

// ── 3. 名额：每层 ≥1，剩余按层权重最大余数分配 ─────────────────
const list = [...strata.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
const wsum = new Map(list.map(([sk, keys]) => [sk, keys.reduce((s, k) => s + canon.get(k).weight, 0)]));
const totalW = [...wsum.values()].reduce((a, b) => a + b, 0);
const base = list.length;
let extra = TARGET - base;
if (extra < 0) throw new Error(`strata ${base} > target ${TARGET}`);
const quota = new Map();
const rema = [];
for (const [sk] of list) {
  const exact = (extra * wsum.get(sk)) / totalW;
  quota.set(sk, 1 + Math.floor(exact));
  rema.push([exact - Math.floor(exact), sk]);
}
let left = extra - [...quota.values()].reduce((a, b) => a + b - 1, 0);
rema.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? -1 : 1));
for (const [, sk] of rema) {
  if (left <= 0) break;
  quota.set(sk, quota.get(sk) + 1);
  left--;
}

// ── 4. 层内选代表：medoid 种子 + farthest-first ────────────────
const rankDist = (ka, kb) => {
  const a = shapeOf.get(ka).ranks, b = shapeOf.get(kb).ranks;
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
};
const reps = []; // canonical keys
for (const [sk, keys] of list) {
  const q = Math.min(quota.get(sk), keys.length);
  const sorted = keys.slice().sort();
  // medoid：与层内其他候选的点数距离和最小（并列取 key 较小者）
  let seed = sorted[0], best = Infinity;
  for (const k of sorted) {
    const d = sorted.reduce((s, o) => s + rankDist(k, o), 0);
    if (d < best) { best = d; seed = k; }
  }
  const chosen = [seed];
  while (chosen.length < q) {
    let pick = null, pickD = -1;
    for (const k of sorted) {
      if (chosen.includes(k)) continue;
      const d = Math.min(...chosen.map((c) => rankDist(k, c)));
      if (d > pickD || (d === pickD && pick !== null && k < pick)) { pick = k; pickD = d; }
    }
    chosen.push(pick);
  }
  reps.push(...chosen);
}
reps.sort();

// ── 5. 全部翻牌 → 最近代表（距离 = flopDistance；并列取 key 小者） ──
const repShapes = new Map(reps.map((k) => [k, shapeOf.get(k)]));
const map = {};
for (const f of flops) {
  const fs = shapeOf.get(f.key);
  let best = null, bestD = Infinity;
  for (const rk of reps) {
    const d = flopDistance(fs, repShapes.get(rk));
    if (d < bestD || (d === bestD && rk < best)) { best = rk; bestD = d; }
  }
  map[f.key] = reps.indexOf(best);
}

const idx = {
  version: 1,
  generatedBy: "packages/solver/scripts/gen-flops.mjs",
  flops,
  reps: reps.map((k) => ({ key: k, flop: canon.get(k).example })),
  map,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(idx));
console.log(`wrote ${OUT}: ${flops.length} canonical (weight ${total}), ${reps.length} reps`);
