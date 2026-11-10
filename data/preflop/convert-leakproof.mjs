#!/usr/bin/env node
// 把 Leakproof Preflop Ranges v1.0.0 (6max-100bb-norake) 的 nodes.json 转成
// 本项目的 PreflopTable JSON（packages/strategy/src/preflop/types.ts）。
//
// 用法：
//   node data/preflop/convert-leakproof.mjs [nodes.json 路径]
// 默认输入（相对仓库根目录）：../pixel-poker-tasks/ref/leakproof-6max-100bb-norake-1.0.0-nodes.json
// 输出：data/preflop/6max-100bb/*.json（先清空该目录下的旧 *.json 再写）
//
// 数据来源：Leakproof Preflop Ranges v1.0.0，CC BY 4.0，
// https://github.com/a-hanamoto/leakproof-preflop-ranges ，
// commit b642f4fa35c78119333b07deb1016c87f4caa026。署名见 data/preflop/README.md。
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)); // data/preflop/
const REPO_ROOT = resolve(HERE, "../..");
const DEFAULT_INPUT = resolve(
  REPO_ROOT,
  "../pixel-poker-tasks/ref/leakproof-6max-100bb-norake-1.0.0-nodes.json",
);
const inputPath = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_INPUT;
const outDir = resolve(HERE, "6max-100bb");

const POSITIONS = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
const GRID_RANKS = "AKQJT98765432";
// 与 packages/evaluator/src/handclass.ts 相同的 169 类别顺序（行优先）
const HAND_CLASSES = (() => {
  const out = [];
  for (let i = 0; i < 13; i++) {
    for (let j = 0; j < 13; j++) {
      const hi = GRID_RANKS[i];
      const lo = GRID_RANKS[j];
      out.push(i === j ? hi + hi : i < j ? `${hi}${lo}s` : `${lo}${hi}o`);
    }
  }
  return out;
})();
const CLASS_SET = new Set(HAND_CLASSES);

const SOURCE = {
  title: "Leakproof Preflop Ranges v1.0.0 (6max-100bb-norake)",
  url: "https://github.com/a-hanamoto/leakproof-preflop-ranges",
  terms:
    "CC BY 4.0 — 署名 Leakproof，注明改动，链接 https://creativecommons.org/licenses/by/4.0/",
  note: "从 nodes.json 机器转换为本项目格式，频率未改动；commit b642f4fa35c78119333b07deb1016c87f4caa026",
};

/** "SB raise 3bb, BB raise 9bb, SB allin" → ["SB","BB","SB"]（按顺序的加注者） */
function raisersOf(line) {
  return [...line.matchAll(/(UTG|HJ|CO|BTN|SB|BB) (?:raise|allin)/g)].map((m) => m[1]);
}

/** "raise 2.5bb" → 2.5；没有该动作返回 null */
function raiseSizeOf(actions) {
  const sized = actions.filter((a) => a.startsWith("raise "));
  if (sized.length === 0) return null;
  if (sized.length > 1) throw new Error(`multiple sized raises: ${sized}`);
  return Number(sized[0].slice(6, -2));
}

const ACTION_MAP = { fold: "fold", call: "call", allin: "allin" };

const nodes = JSON.parse(readFileSync(inputPath, "utf8"));

// ── 每个节点 → PreflopSpot ─────────────────────────────────────
function spotOf(node) {
  const r = raisersOf(node.line);
  if (r.length !== node.raises) {
    throw new Error(`${node.line}: raises=${node.raises} but line has ${r.length} raisers`);
  }
  const hero = node.actor;
  switch (node.raises) {
    case 0:
      return { kind: "rfi", hero };
    case 1:
      return { kind: "vs-rfi", hero, opener: r[0] };
    case 2:
      return { kind: "vs-3bet", hero, threeBettor: r[1] };
    case 3:
      return { kind: "vs-4bet", hero, fourBettor: r[2] };
    case 4:
      return { kind: "vs-5bet", hero, fiveBettor: r[3] };
    default:
      throw new Error(`${node.line}: raises=${node.raises} > 4`);
  }
}
function spotKey(spot) {
  switch (spot.kind) {
    case "rfi":
      return `rfi|${spot.hero}`;
    case "vs-rfi":
      return `vs-rfi|${spot.hero}|${spot.opener}`;
    case "vs-3bet":
      return `vs-3bet|${spot.hero}|${spot.threeBettor}`;
    case "vs-4bet":
      return `vs-4bet|${spot.hero}|${spot.fourBettor}`;
    case "vs-5bet":
      return `vs-5bet|${spot.hero}|${spot.fiveBettor}`;
  }
}
function villainOf(spot) {
  return (
    spot.opener ?? spot.threeBettor ?? spot.fourBettor ?? spot.fiveBettor ?? null
  );
}

// ── 同一 spot 可能有多个节点（4bet 是定尺加注还是全下两条 line）。
// 取最后一次加注是「定尺 raise」的节点（动作集更完整：fold/call/allin）；
// 其余重复节点只记录、不转换。
const bySpot = new Map();
for (const node of nodes) {
  const spot = spotOf(node);
  const key = spotKey(spot);
  if (!bySpot.has(key)) bySpot.set(key, []);
  bySpot.get(key).push(node);
}
const duplicates = [];
const chosen = [];
for (const [key, group] of bySpot) {
  group.sort((a, b) => {
    const aSized = /raise \d+(?:\.\d+)?bb$/.test(a.line) ? 0 : 1;
    const bSized = /raise \d+(?:\.\d+)?bb$/.test(b.line) ? 0 : 1;
    if (aSized !== bSized) return aSized - bSized; // 定尺 4bet 优先
    return a.line.length - b.line.length; // 其次 line 更短
  });
  chosen.push([key, group[0]]);
  for (const extra of group.slice(1)) duplicates.push(extra.line);
}

// ── 转换 ─────────────────────────────────────────────────────
const tables = [];
for (const [key, node] of chosen) {
  const spot = spotOf(node);
  const villain = villainOf(spot);
  const id = `6max-100bb/${spot.kind}/${spot.hero}${villain ? `-vs-${villain}` : ""}`;
  const strategy = {};
  const reach = {};
  for (const hc of HAND_CLASSES) {
    const entry = node.classes[hc];
    if (!entry) continue;
    if (!(entry.reach > 0 && entry.reach <= 1)) {
      throw new Error(`${id} ${hc}: bad reach ${entry.reach}`);
    }
    const freqs = {};
    let sum = 0;
    node.actions.forEach((action, i) => {
      const f = entry.strategy[i];
      if (f === undefined) throw new Error(`${id} ${hc}: strategy length mismatch`);
      if (f === 0) return;
      const name = ACTION_MAP[action] ?? (action.startsWith("raise ") ? "raise" : null);
      if (!name) throw new Error(`${id}: unknown action ${action}`);
      freqs[name] = (freqs[name] ?? 0) + f;
      sum += f;
    });
    if (Math.abs(sum - 1) > 1e-5) {
      throw new Error(`${id} ${hc}: frequency sum ${sum}`);
    }
    if (sum === 0) freqs.fold = 1; // 数据里不存在，防御性处理
    strategy[hc] = freqs;
    if (entry.reach !== 1) reach[hc] = entry.reach;
  }
  const table = {
    id,
    game: "6max-cash-100bb",
    spot,
    ...(raiseSizeOf(node.actions) !== null ? { raiseSizeBb: raiseSizeOf(node.actions) } : {}),
    ...(Object.keys(reach).length > 0 ? { reach } : {}),
    strategy,
    source: SOURCE,
  };
  tables.push(table);
}

// ── 写出 ─────────────────────────────────────────────────────
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) {
  if (f.endsWith(".json")) rmSync(resolve(outDir, f));
}
for (const t of tables) {
  const villain = villainOf(t.spot);
  const fname = `${t.spot.kind}-${t.spot.hero}${villain ? `-vs-${villain}` : ""}.json`;
  writeFileSync(resolve(outDir, fname), JSON.stringify(t, null, 2) + "\n");
}

const counts = {};
for (const t of tables) counts[t.spot.kind] = (counts[t.spot.kind] ?? 0) + 1;
console.log(`input: ${inputPath}`);
console.log(`wrote ${tables.length} tables to ${outDir}`);
console.log("counts:", counts);
if (duplicates.length) {
  console.log(`skipped ${duplicates.length} duplicate lines (kept the sized-4bet line):`);
  for (const l of duplicates) console.log(`  - ${l}`);
}
