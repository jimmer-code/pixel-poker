// 场景清单 × 代表翻牌 → pp-solve-batch batch 的 jobs 文件。
//   node packages/solver/scripts/gen-jobs.mjs \
//     --scenarios data/scenarios/6max-100bb.yaml \
//     --out data/solves/sample/jobs.yaml \
//     [--scenario srp-btn-vs-bb] [--flops "AaKbQc,AaAbQc,…" | --flops "AsKdQh,…" | --all-flops]
//     [--tree default|lite] [--pot N] [--stack N]   // 缩小规模探测/内存预估用
//
// --flops 接受 canonical key 或代表翻牌的具体花色（6 字符）；必须都是代表翻牌。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify } from "yaml";
import { canonicalFlop } from "../src/flops.ts";

const args = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const scenariosPath = resolve(opt("--scenarios", "data/scenarios/6max-100bb.yaml"));
const outPath = resolve(opt("--out") ?? die("need --out"));
const flopArg = opt("--flops");
const allFlops = args.includes("--all-flops");
const onlyScenario = opt("--scenario");
const extraIter = Number(opt("--max-iterations", "2000"));
// 缩小规模探测用：下注树名（data/bet-trees/<name>.yaml）与 pot/stack 覆盖。
const treeName = opt("--tree", "default");
const potOverride = opt("--pot") == null ? null : Number(opt("--pot"));
const stackOverride = opt("--stack") == null ? null : Number(opt("--stack"));

function die(msg) {
  console.error(msg);
  process.exit(1);
}

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const doc = parseYaml(readFileSync(scenariosPath, "utf8"));
const idx = JSON.parse(readFileSync(resolve(repoRoot, "data/flops/index.json"), "utf8"));

// 代表翻牌集合：key(规范) → flop(具体花色)
const repByKey = new Map(idx.reps.map((r) => [r.key, r.flop]));
const repByFlop = new Map(idx.reps.map((r) => [r.flop.join(""), r]));

let wanted;
if (allFlops) {
  wanted = idx.reps.map((r) => ({ canonical: r.key, flop: r.flop.join("") }));
} else if (flopArg) {
  wanted = flopArg.split(",").map((t) => {
    t = t.trim();
    if (repByKey.has(t)) return { canonical: t, flop: repByKey.get(t).join("") };
    if (repByFlop.has(t)) return { canonical: repByFlop.get(t).key, flop: t };
    // 尝试当具体花色规范化（要求它本身就是代表）
    if (/^[2-9TJQKA][cdhs]([2-9TJQKA][cdhs]){2}$/.test(t)) {
      const cards = [t.slice(0, 2), t.slice(2, 4), t.slice(4, 6)];
      const key = canonicalFlop(cards);
      if (repByKey.has(key) && repByKey.get(key).join("") === t) {
        return { canonical: key, flop: t };
      }
    }
    die(`--flops: ${t} 不是代表翻牌（key 或具体花色）`);
  });
} else {
  die("need --flops <keys|cards> or --all-flops");
}

const jobs = [];
for (const s of doc.scenarios) {
  if (onlyScenario && s.id !== onlyScenario) continue;
  if (s.enabled === false) continue;
  for (const f of wanted) {
    jobs.push({
      id: `${s.id}/${f.flop}`,
      scenario: s.id,
      flop: f.flop,
      canonicalFlop: f.canonical,
      board: f.flop,
      oopRange: s.oopRange,
      ipRange: s.ipRange,
      pot: potOverride ?? s.pot,
      effectiveStack: stackOverride ?? s.effectiveStack,
    });
  }
}
if (jobs.length === 0) die("no jobs produced");

const out = {
  outDir: ".",
  defaults: {
    betTreeFile: relativeBetTree(outPath),
    targetExploitabilityPct: 0.5,
    thresholdPct: 0.5,
    maxIterations: extraIter,
    expandDepth: 1,
    compression: true,
  },
  jobs,
};

function relativeBetTree(outP) {
  // betTreeFile 相对 jobs 文件所在目录解析 → 指到仓库 data/bet-trees/<name>.yaml
  const target = resolve(repoRoot, `data/bet-trees/${treeName}.yaml`);
  return relative(dirname(outP), target);
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, stringify(out));
console.log(`wrote ${outPath}: ${jobs.length} jobs (${[...new Set(jobs.map((j) => j.scenario))].join(", ")})`);
