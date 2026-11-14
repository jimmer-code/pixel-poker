// 校验翻牌解库：
//   node packages/solver/scripts/validate-solvelib.mjs [--lib data/solves/lib]
//
// 逐文件走 @pp/solver 的 ppflop 解码器，并核对场景、代表翻牌、下注树、
// 合格线和每个决策节点每手牌的频率归一化。脚本只读，不修改解库。
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { decodeFlopFile } from "../src/solvelib.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const libDir = resolve(ROOT, arg("--lib", "data/solves/lib"));
const scenariosPath = resolve(ROOT, "data/scenarios/6max-100bb.yaml");
const flopsPath = resolve(ROOT, "data/flops/index.json");
const manifestPath = join(libDir, "manifest.jsonl");
const FREQ_TOLERANCE = 0.02;

const die = (message) => {
  throw new Error(message);
};

const scenariosDoc = parseYaml(await readFile(scenariosPath, "utf8"));
const scenarios = new Map(
  scenariosDoc.scenarios
    .filter((s) => s.enabled !== false)
    .map((s) => [s.id, s]),
);
const flopIndex = JSON.parse(await readFile(flopsPath, "utf8"));
const repsByFlop = new Map(flopIndex.reps.map((r) => [r.flop.join(""), r]));
const expectedReps = new Set(repsByFlop.keys());

const entries = [];
for (const scenarioId of scenarios.keys()) {
  const scenarioDir = join(libDir, scenarioId);
  let names;
  try {
    names = (await readdir(scenarioDir)).filter((n) => n.endsWith(".ppflop")).sort();
  } catch (error) {
    die(`${scenarioId}: 无法读取目录 ${scenarioDir}: ${error.message}`);
  }
  if (names.length !== expectedReps.size) {
    die(`${scenarioId}: 文件数 ${names.length}，期望 ${expectedReps.size}`);
  }
  const namesSet = new Set(names.map((n) => n.slice(0, -".ppflop".length)));
  for (const rep of expectedReps) {
    if (!namesSet.has(rep)) die(`${scenarioId}: 缺少代表翻牌 ${rep}`);
  }
  for (const name of names) entries.push({ scenarioId, name });
}

const manifestLines = (await readFile(manifestPath, "utf8"))
  .split(/\r?\n/)
  .filter(Boolean);
if (manifestLines.length !== entries.length) {
  die(`manifest 行数 ${manifestLines.length}，期望 ${entries.length}`);
}
const manifestById = new Map();
for (const [i, line] of manifestLines.entries()) {
  let row;
  try {
    row = JSON.parse(line);
  } catch (error) {
    die(`manifest 第 ${i + 1} 行不是 JSON: ${error.message}`);
  }
  if (row.accepted !== true) die(`manifest ${row.id ?? `<line ${i + 1}>`} 非 accepted`);
  if (manifestById.has(row.id)) die(`manifest id 重复: ${row.id}`);
  manifestById.set(row.id, row);
}

let fileCount = 0;
let nodeCount = 0;
let handCount = 0;
let maxFreqError = 0;
let maxExploitability = 0;
const perScenario = new Map();

const visitNode = (node, fileId) => {
  if (node.kind === "decision") {
    if (!node.actions?.length || !node.hands?.length) {
      die(`${fileId}: decision 节点缺少 actions/hands`);
    }
    for (const hand of node.hands) {
      const sum = hand.freqs.reduce((a, b) => a + b, 0);
      const error = Math.abs(sum - 1);
      maxFreqError = Math.max(maxFreqError, error);
      handCount++;
      if (!Number.isFinite(sum) || error > FREQ_TOLERANCE) {
        die(`${fileId}: ${hand.hand} 频率和 ${sum}（误差 ${error}）`);
      }
      for (const freq of hand.freqs) {
        if (!Number.isFinite(freq) || freq < -FREQ_TOLERANCE || freq > 1 + FREQ_TOLERANCE) {
          die(`${fileId}: ${hand.hand} 含非法频率 ${freq}`);
        }
      }
    }
    nodeCount++;
  }
  for (const child of node.children ?? []) visitNode(child, fileId);
};

for (const { scenarioId, name } of entries) {
  const flop = name.slice(0, -".ppflop".length);
  const id = `${scenarioId}/${flop}`;
  const row = manifestById.get(id);
  if (!row) die(`manifest 缺少 ${id}`);
  if (row.file !== `${id}.ppflop` || row.flop !== flop || row.scenario !== scenarioId) {
    die(`manifest 字段与路径不一致: ${id}`);
  }
  const solution = await decodeFlopFile(
    new Uint8Array(await readFile(join(libDir, scenarioId, name))),
  );
  const scenario = scenarios.get(scenarioId);
  const rep = repsByFlop.get(flop);
  if (!rep) die(`${id}: 不在代表翻牌清单`);
  if (solution.scenario !== scenarioId || solution.flop.join("") !== flop) {
    die(`${id}: header scenario/flop 与路径不一致`);
  }
  if (solution.canonicalFlop !== rep.key) {
    die(`${id}: canonicalFlop ${solution.canonicalFlop} != ${rep.key}`);
  }
  if (solution.betTree !== scenario.betTree) {
    die(`${id}: betTree ${solution.betTree} != 场景 ${scenario.betTree}`);
  }
  if (solution.pot !== scenario.pot || solution.effectiveStack !== scenario.effectiveStack) {
    die(
      `${id}: pot/effectiveStack ${solution.pot}/${solution.effectiveStack} != ` +
        `${scenario.pot}/${scenario.effectiveStack}`,
    );
  }
  if (!Number.isFinite(solution.exploitabilityPct) || solution.exploitabilityPct > 0.5) {
    die(`${id}: exploitabilityPct ${solution.exploitabilityPct} > 0.5`);
  }
  maxExploitability = Math.max(maxExploitability, solution.exploitabilityPct);
  visitNode(solution.root, id);
  fileCount++;
  const stat = perScenario.get(scenarioId) ?? { files: 0, nodes: 0 };
  stat.files++;
  stat.nodes += countNodes(solution.root);
  perScenario.set(scenarioId, stat);
}

if (manifestById.size !== entries.length) die("manifest 存在多余 id");

function countNodes(node) {
  return (node.kind === "decision" ? 1 : 0) + (node.children ?? []).reduce((n, c) => n + countNodes(c), 0);
}

console.log(
  JSON.stringify(
    {
      libDir,
      files: fileCount,
      scenarios: Object.fromEntries(perScenario),
      decodedDecisionNodes: nodeCount,
      decodedHands: handCount,
      maxFrequencySumError: Number(maxFreqError.toFixed(6)),
      maxExploitabilityPct: Number(maxExploitability.toFixed(6)),
      frequencyTolerance: FREQ_TOLERANCE,
      manifestLines: manifestLines.length,
    },
    null,
    2,
  ),
);
