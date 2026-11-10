// 生成 data/scenarios/6max-100bb.yaml：翻后解库的场景清单。
//   node packages/solver/scripts/gen-scenarios.mjs
//
// 双方范围由 data/preflop/6max-100bb 的翻前表推出（与 @pp/strategy 的 rangeOf
// 同口径：权重 = reach × 动作频率，由 scenarios.test.ts 与真实查询对比保证），
// 输出 postflop-solver 范围字符串（"AKs:0.25" 权重写法），不手写。
//
// 底池/有效筹码按开池尺度算：SRP = 开池者 raiseSizeBb；3bet 底池 = 3bet 方的
// vs-rfi raiseSizeBb。单位：1bb = 100 筹码（底池/筹码为整数）。
// OOP/IP 按翻后行动顺序：小位先动 = OOP（SB→BB→UTG→HJ→CO→BTN）。
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { weightedClassesOfTable, rangeToSolverString, weightedComboCount } from "../src/preflopRanges.ts";

const DATA = fileURLToPath(new URL("../../../data/preflop/6max-100bb/", import.meta.url));
const OUT = fileURLToPath(new URL("../../../data/scenarios/6max-100bb.yaml", import.meta.url));

const tables = new Map();
for (const f of readdirSync(DATA)) {
  if (!f.endsWith(".json")) continue;
  const t = JSON.parse(readFileSync(DATA + f, "utf8"));
  // 以 spot 结构为键，避免依赖文件命名
  const s = t.spot;
  const key =
    s.kind === "rfi" ? `rfi/${s.hero}`
    : s.kind === "vs-rfi" ? `vs-rfi/${s.hero}-vs-${s.opener}`
    : s.kind === "vs-3bet" ? `vs-3bet/${s.hero}-vs-${s.threeBettor}`
    : s.kind === "vs-4bet" ? `vs-4bet/${s.hero}-vs-${s.fourBettor}`
    : `vs-5bet/${s.hero}-vs-${s.fiveBettor}`;
  tables.set(key, t);
}

const POSTFLOP = { SB: 0, BB: 1, UTG: 2, HJ: 3, CO: 4, BTN: 5 }; // 小位先动
const CHIPS_PER_BB = 100;

/** 底池里已死的盲注（参与者之外的 posted blind），单位 bb。 */
function deadBlinds(players) {
  return 1.5 - (players.includes("SB") ? 0.5 : 0) - (players.includes("BB") ? 1 : 0);
}

function rangePart(tableKey, action) {
  const t = tables.get(tableKey);
  if (!t) throw new Error(`missing table ${tableKey}`);
  const wc = weightedClassesOfTable(t, action);
  return {
    table: `6max-100bb/${tableKey}`,
    action,
    classes: wc.length,
    combos: Number(weightedComboCount(wc).toFixed(2)),
    range: rangeToSolverString(wc),
  };
}

function makeScenario(id, kind, p1, p2 /* p1 = 最后加注者 */, notes = {}) {
  const oopPos = POSTFLOP[p1] < POSTFLOP[p2] ? p1 : p2;
  const ipPos = oopPos === p1 ? p2 : p1;
  let oopPart, ipPart, investedBb, line;
  if (kind === "srp") {
    const open = tables.get(`rfi/${p1}`);
    investedBb = open.raiseSizeBb;
    line = `${p1} open ${investedBb}bb → ${p2} call`;
    oopPart = rangePart(oopPos === p1 ? `rfi/${p1}` : `vs-rfi/${p2}-vs-${p1}`, oopPos === p1 ? "raise" : "call");
    ipPart = rangePart(ipPos === p1 ? `rfi/${p1}` : `vs-rfi/${p2}-vs-${p1}`, ipPos === p1 ? "raise" : "call");
  } else {
    const threebet = tables.get(`vs-rfi/${p1}-vs-${p2}`);
    investedBb = threebet.raiseSizeBb;
    line = `${p2} open → ${p1} 3bet ${investedBb}bb → ${p2} call`;
    oopPart = rangePart(oopPos === p1 ? `vs-rfi/${p1}-vs-${p2}` : `vs-3bet/${p2}-vs-${p1}`, oopPos === p1 ? "raise" : "call");
    ipPart = rangePart(ipPos === p1 ? `vs-rfi/${p1}-vs-${p2}` : `vs-3bet/${p2}-vs-${p1}`, ipPos === p1 ? "raise" : "call");
  }
  const potBb = 2 * investedBb + deadBlinds([p1, p2]);
  const stackBb = 100 - investedBb;
  const empty = oopPart.classes === 0 || ipPart.classes === 0;
  return {
    id,
    kind,
    line,
    enabled: !empty,
    ...(empty
      ? { note: notes.empty ?? "翻前表推不出该行动线的双方范围（上游该线为 raise-or-fold 等无 call 分支）" }
      : {}),
    pot: Math.round(potBb * CHIPS_PER_BB),
    effectiveStack: Math.round(stackBb * CHIPS_PER_BB),
    betTree: "default",
    oop: { pos: oopPos, table: oopPart.table, action: oopPart.action, classes: oopPart.classes, combos: oopPart.combos },
    ip: { pos: ipPos, table: ipPart.table, action: ipPart.action, classes: ipPart.classes, combos: ipPart.combos },
    oopRange: oopPart.range,
    ipRange: ipPart.range,
  };
}

const scenarios = [
  // SRP（开池者 vs 跟注者）
  makeScenario("srp-btn-vs-bb", "srp", "BTN", "BB"),
  makeScenario("srp-co-vs-bb", "srp", "CO", "BB"),
  makeScenario("srp-hj-vs-bb", "srp", "HJ", "BB"),
  makeScenario("srp-utg-vs-bb", "srp", "UTG", "BB"),
  makeScenario("srp-sb-vs-bb", "srp", "SB", "BB"),
  makeScenario("srp-btn-vs-sb", "srp", "BTN", "SB", {
    empty: "上游 Leakproof 表中 SB 对 BTN 开池是 3bet-or-fold（vs-rfi/SB-vs-BTN 无 call 分支），SRP 无法由翻前表推出",
  }),
  // 3bet 底池（3bet 者 vs 开池者）
  makeScenario("3bet-bb-vs-btn", "3bet", "BB", "BTN"),
  makeScenario("3bet-sb-vs-btn", "3bet", "SB", "BTN"),
  makeScenario("3bet-btn-vs-co", "3bet", "BTN", "CO"),
];

const doc = {
  version: 1,
  game: "6max-cash-100bb",
  chipsPerBb: CHIPS_PER_BB,
  betTree: "default",
  scenarios,
};

const header = [
  "# 翻后解库场景清单 —— 由 packages/solver/scripts/gen-scenarios.mjs 生成，勿手改。",
  "# 范围来自 data/preflop/6max-100bb（Leakproof CC BY 4.0，同 @pp/strategy rangeOf 口径：",
  "# 权重 = reach × 动作频率）。pot/effectiveStack 为整数筹码（1bb = 100 筹码）。",
  "# OOP = 翻后先行动方（小位先动：SB→BB→UTG→HJ→CO→BTN）。",
  "",
].join("\n");
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, header + stringify(doc));
for (const s of scenarios) {
  console.log(
    `${s.id} ${s.enabled ? "" : "[disabled] "}pot=${s.pot} stack=${s.effectiveStack} ` +
      `oop=${s.oop.pos} ${s.oop.classes}cls/${s.oop.combos}cb ip=${s.ip.pos} ${s.ip.classes}cls/${s.ip.combos}cb`,
  );
}
