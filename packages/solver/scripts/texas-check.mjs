// TexasSolver 抽查（只在本地离线运行）。
//
// 生成/刷新存档：
//   TEXASSOLVER_BIN=/path/to/console_solver \
//   node packages/solver/scripts/texas-check.mjs --run
//
// 默认模式只读取 data/solves/texas-check/results.json，供报告和 slow 测试使用；
// 测试不依赖 TexasSolver 二进制。

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const CASE_FILE = join(REPO, "data/solves/texas-check/cases.json");
const ARCHIVE = join(REPO, "data/solves/texas-check/results.json");
const NATIVE_BIN = join(REPO, "solver/target/release/pp-solve-batch");
const DEFAULT_TEXAS_BIN = "/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/texassolver/install/console_solver";

export const OVERALL_TOLERANCE_PP = 3;
export const HAND_MEAN_TOLERANCE_PP = 5;

function readCases() {
  const doc = JSON.parse(readFileSync(CASE_FILE, "utf8"));
  if (!Array.isArray(doc.cases) || doc.cases.length < 12) {
    throw new Error(`抽查局面不足 12 个：${doc.cases?.length ?? 0}`);
  }
  return doc;
}

function betTreeFor(c) {
  const flop = c.betPct;
  const later = c.continuationBetPct ?? c.betPct;
  return {
    flop: { bet: `${flop}%`, raise: "" },
    turn: { bet: `${later}%`, raise: "" },
    river: { bet: `${later}%`, raise: "" },
    addAllinThreshold: 0,
    forceAllinThreshold: 0,
    mergingThreshold: 0,
  };
}

export function specForCase(c) {
  return {
    oopRange: c.oopRange,
    ipRange: c.ipRange,
    board: c.board,
    pot: c.pot,
    effectiveStack: c.effectiveStack,
    betTree: betTreeFor(c),
    targetExploitabilityPct: 0.3,
    maxIterations: 1000,
    expandDepth: 1,
    compression: true,
  };
}

export function runNative(c) {
  if (!existsSync(NATIVE_BIN)) {
    throw new Error(`postflop-solver 原生产物缺失：${NATIVE_BIN}（先运行 pnpm build:solver）`);
  }
  const dir = mkdtempSync(join(tmpdir(), "pp-texas-check-native-"));
  const input = join(dir, "input.json");
  writeFileSync(input, JSON.stringify(specForCase(c)));
  try {
    const stdout = execFileSync(NATIVE_BIN, [input], {
      env: { ...process.env, RAYON_NUM_THREADS: "1" },
      maxBuffer: 128 * 1024 * 1024,
    });
    return JSON.parse(stdout.toString());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function texasInputFor(c, resultPath) {
  const lines = [
    `set_pot ${c.pot}`,
    `set_effective_stack ${c.effectiveStack}`,
    `set_board ${c.board.join(",")}`,
    `set_range_ip ${c.ipRange}`,
    `set_range_oop ${c.oopRange}`,
  ];
  const sizes = {
    flop: c.betPct,
    turn: c.continuationBetPct ?? c.betPct,
    river: c.continuationBetPct ?? c.betPct,
  };
  for (const [street, pct] of Object.entries(sizes)) {
    lines.push(`set_bet_sizes oop,${street},bet,${pct}`);
    lines.push(`set_bet_sizes ip,${street},bet,${pct}`);
  }
  lines.push(
    "build_tree",
    "set_thread_num 1",
    "set_accuracy 0.1",
    "set_max_iteration 1000",
    "set_print_interval 1000",
    "set_use_isomorphism 0",
    "start_solve",
    "set_dump_rounds 2",
    `dump_result ${resultPath}`,
    "",
  );
  return lines.join("\n");
}

function runTexas(c, texasBin) {
  if (!existsSync(texasBin)) throw new Error(`TexasSolver console 不存在：${texasBin}`);
  const dir = mkdtempSync(join(tmpdir(), "pp-texas-check-texas-"));
  const input = join(dir, "input.txt");
  const resultPath = join(dir, "result.json");
  writeFileSync(input, texasInputFor(c, resultPath));
  try {
    const run = spawnSync("/usr/bin/time", ["-l", texasBin, "-i", input], {
      encoding: "utf8",
      maxBuffer: 128 * 1024 * 1024,
      cwd: dir,
      env: { ...process.env, OMP_NUM_THREADS: "1" },
    });
    if (run.status !== 0 || !existsSync(resultPath)) {
      throw new Error(`TexasSolver 失败（exit=${run.status}）\n${run.stderr ?? ""}`);
    }
    const rssLine = (run.stderr ?? "").match(/^\s*(\d+)\s+maximum resident set size/m);
    const footprintLine = (run.stderr ?? "").match(/^\s*(\d+)\s+peak memory footprint/m);
    return {
      json: JSON.parse(readFileSync(resultPath, "utf8")),
      maxRssBytes: rssLine && Number(rssLine[1]) > 0 ? Number(rssLine[1]) : null,
      peakFootprintBytes: footprintLine ? Number(footprintLine[1]) : null,
      stdoutTail: (run.stdout ?? "").trim().split("\n").slice(-8),
      stderrTail: (run.stderr ?? "").trim().split("\n").slice(-8),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function actionKey(action) {
  if (typeof action === "string") {
    const [kind, amount] = action.trim().split(/\s+/, 2);
    const k = kind.toLowerCase();
    if (k === "check" || k === "call" || k === "fold") return k;
    if (k === "bet" || k === "raise") return `${k}:${Number(amount).toFixed(6)}`;
    return k;
  }
  if (!action || typeof action !== "object") return "unknown";
  if (action.kind === "check" || action.kind === "call" || action.kind === "fold") return action.kind;
  if (action.kind === "bet" || action.kind === "raise" || action.kind === "allin") {
    return `${action.kind === "allin" ? "bet" : action.kind}:${Number(action.amount ?? 0).toFixed(6)}`;
  }
  return action.kind;
}

function normaliseNode(node, texas = false) {
  if (!node) return null;
  const actionLabels = texas ? node.actions ?? node.strategy?.actions ?? [] : node.actions ?? [];
  const handMap = texas
    ? node.strategy?.strategy ?? node.strategy ?? {}
    : Object.fromEntries((node.hands ?? []).map((h) => [h.hand, h.freqs]));
  const actions = actionLabels.map(actionKey);
  const hands = Object.fromEntries(
    Object.entries(handMap).map(([hand, freqs]) => [hand, { freqs: freqs.map(Number) }]),
  );
  return { actions, hands };
}

function texasNodes(raw) {
  const root = raw.strategy;
  const rootNode = normaliseNode(root, true);
  const betKey = rootNode?.actions.find((a) => a.startsWith("bet:"));
  const childRaw = betKey
    ? Object.entries(raw.childrens ?? {}).find(([k]) => actionKey(k) === betKey)?.[1]
    : undefined;
  return { root: rootNode, response: normaliseNode(childRaw?.strategy, true) };
}

function nativeNodes(raw) {
  const root = normaliseNode(raw.root, false);
  const betIdx = root.actions.findIndex((a) => a.startsWith("bet:"));
  const response = betIdx >= 0 ? normaliseNode(raw.root.children?.[betIdx], false) : null;
  return { root, response };
}

function aggregate(node) {
  if (!node) return {};
  const totals = Object.fromEntries(node.actions.map((a) => [a, 0]));
  const hands = Object.values(node.hands);
  for (const h of hands) {
    const sum = h.freqs.reduce((a, b) => a + b, 0) || 1;
    h.freqs.forEach((v, i) => {
      const key = node.actions[i];
      totals[key] += v / sum / hands.length;
    });
  }
  return totals;
}

function compareNode(texas, native) {
  if (!texas || !native) return null;
  const tAgg = aggregate(texas);
  const nAgg = aggregate(native);
  const keys = [...new Set([...Object.keys(tAgg), ...Object.keys(nAgg)])];
  const actionDiffPp = Object.fromEntries(keys.map((k) => [k, Math.abs((tAgg[k] ?? 0) - (nAgg[k] ?? 0)) * 100]));
  const hands = [...new Set([...Object.keys(texas.hands), ...Object.keys(native.hands)])];
  const perHand = [];
  for (const hand of hands) {
    const t = texas.hands[hand]?.freqs ?? [];
    const n = native.hands[hand]?.freqs ?? [];
    const byKey = keys.map((key) => {
      const ti = texas.actions.indexOf(key);
      const ni = native.actions.indexOf(key);
      return Math.abs((ti >= 0 ? t[ti] ?? 0 : 0) - (ni >= 0 ? n[ni] ?? 0 : 0));
    });
    perHand.push(Math.max(...byKey, 0) * 100);
  }
  perHand.sort((a, b) => a - b);
  const p95Index = Math.max(0, Math.ceil(perHand.length * 0.95) - 1);
  return {
    aggregateTexas: tAgg,
    aggregateNative: nAgg,
    actionDiffPp,
    overallMaxDiffPp: Math.max(...Object.values(actionDiffPp), 0),
    handWeightedMeanDiffPp: perHand.reduce((a, b) => a + b, 0) / (perHand.length || 1),
    handP95DiffPp: perHand[p95Index] ?? 0,
    handCount: perHand.length,
    ev: null,
  };
}

export function compareCase(texasRaw, nativeRaw) {
  const texas = texasNodes(texasRaw);
  const native = nativeNodes(nativeRaw);
  return {
    root: compareNode(texas.root, native.root),
    response: compareNode(texas.response, native.response),
  };
}

function serialiseNative(raw) {
  const nodes = nativeNodes(raw);
  return {
    exploitabilityPct: raw.exploitabilityPct,
    iterations: raw.iterations,
    memoryBytes: raw.memoryBytes,
    root: nodes.root,
    response: nodes.response,
  };
}

function printReport(archive) {
  console.log("id\trootMax(pp)\trootMean(pp)\trootP95(pp)\tresponseMax(pp)\tstatus");
  for (const r of archive.results) {
    const root = r.comparison.root;
    const response = r.comparison.response;
    console.log(
      `${r.id}\t${root?.overallMaxDiffPp?.toFixed(2) ?? "-"}\t${root?.handWeightedMeanDiffPp?.toFixed(2) ?? "-"}\t` +
        `${root?.handP95DiffPp?.toFixed(2) ?? "-"}\t${response?.overallMaxDiffPp?.toFixed(2) ?? "-"}\t${r.referenceStatus}`,
    );
  }
}

export function loadArchive() {
  return JSON.parse(readFileSync(ARCHIVE, "utf8"));
}

function runAll() {
  const doc = readCases();
  const texasBin = process.env.TEXASSOLVER_BIN || DEFAULT_TEXAS_BIN;
  const results = [];
  for (const c of doc.cases) {
    console.error(`[texas-check] ${c.id}: TexasSolver`);
    const texasRun = runTexas(c, texasBin);
    console.error(`[texas-check] ${c.id}: postflop-solver`);
    const native = runNative(c);
    const comparison = compareCase(texasRun.json, native);
    results.push({
      id: c.id,
      texas: {
        root: texasNodes(texasRun.json).root,
        response: texasNodes(texasRun.json).response,
        maxRssBytes: texasRun.maxRssBytes,
        peakFootprintBytes: texasRun.peakFootprintBytes,
        reportedExploitability: texasRun.stdoutTail.find((x) => x.includes("Total exploitability")) ?? null,
      },
      native: serialiseNative(native),
      comparison,
      // 02c8021 的 console 在最小单组合 sanity check 中给出反向 regret；
      // 抽查数字保留，但不能把它伪装成正式引擎的通过证据。
      referenceStatus: "blocked-upstream",
    });
  }
  const archive = {
    version: 1,
    generatedAt: new Date().toISOString(),
    texasSolver: {
      commit: "02c8021ee1307c18aa1e76b772c6ae1451601bc6",
      branch: "console",
      binary: "external: .../pixel-poker-tasks/texassolver/install/console_solver",
      sourcePatched: false,
    },
    thresholds: { overallActionDiffPp: OVERALL_TOLERANCE_PP, handMeanDiffPp: HAND_MEAN_TOLERANCE_PP },
    cases: doc.cases,
    results,
  };
  mkdirSync(dirname(ARCHIVE), { recursive: true });
  writeFileSync(ARCHIVE, `${JSON.stringify(archive, null, 2)}\n`);
  printReport(archive);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2));
  if (args.has("--run")) runAll();
  else printReport(loadArchive());
}
