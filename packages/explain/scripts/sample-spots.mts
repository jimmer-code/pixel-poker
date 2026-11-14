// 真实局面讲解抽样（T-32）：engine 打脚本化手牌 → createNodeAdvisor（真解库 + WASM L3）
// → explain() simple/pro 两种纯文本，供人审读文案。
//
// 覆盖：翻前 L1（各位置 RFI + 面对加注）、翻牌 L2 主动 / 面对下注、转/河 L3、
// 多人底池 L4、翻前未覆盖 L4。固定种子，输出可复现。
//
// 用法：
//   pnpm --filter @pp/explain exec tsx scripts/sample-spots.mts [--out <file>] [--seed <n>]
//   （不带 --out 时打印到 stdout；L3 实时求解每手数秒，总耗时约 1–2 分钟。）
import { writeFileSync } from "node:fs";
import {
  applyAction,
  createTable,
  observe,
  sitDown,
  startHand,
  type Action,
  type Observation,
  type TableState,
} from "@pp/engine";
import { FULL_DECK, seededRng, type Card } from "@pp/evaluator";
import { createNodeAdvisor, type Advice } from "@pp/advisor";
import { explain, explainDecision, segsToText, type Explanation } from "../src/index.ts";
import { positionOf } from "@pp/strategy";
import type { StrategyActionView } from "@pp/coach";

// ---------- CLI ----------

const args = process.argv.slice(2);
let SEED = 20261114;
let OUT: string | null = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--seed") SEED = Number(args[++i]);
  else if (args[i] === "--out") OUT = args[++i]!;
}

// ---------- 驱动 ----------

const fold: Action = { type: "fold" };
const check: Action = { type: "check" };
const call: Action = { type: "call" };
const raise = (to: number): Action => ({ type: "raise", to });
const bet = (to: number): Action => ({ type: "bet", to });

/** 脚本步骤：动作，或在当前决策点采样（probe=类别名，对该时刻的 toAct 座位 advise+explain）。 */
type Step = Action | { probe: string };

function table6(): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: 50, bigBlind: 100 });
  for (let i = 0; i < 6; i++) {
    s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack: 10_000 });
  }
  return s;
}

interface Rec {
  tag: string;
  hand: number;
  obs: Observation;
  advice: Advice;
  simple: Explanation;
  pro: Explanation;
}

const recs: Rec[] = [];
const advisor = createNodeAdvisor({
  rng: seededRng(SEED ^ 0x5eed),
  limits: { solve: { turnMsBudget: 4000, riverMsBudget: 1200, stepBatchIters: 4 } },
});

const DEAL_ORDER = [1, 2, 3, 4, 5, 0];

/**
 * 指定底牌/公共牌的确定性牌堆：deck[0..5] 是各座位第一张（SB 先收），
 * deck[6..11] 第二张，deck[12+] 依次是 flop/turn/river。其余随机补齐。
 * 用来保证 hero 手牌落在解库范围内（随机发牌多半不在范围 → 掉 L4）。
 */
function buildDeck(holes: Record<number, [Card, Card]>, board: Card[]): Card[] {
  const used = new Set<Card>(board);
  const deck: (Card | null)[] = new Array(52).fill(null);
  for (const [seatStr, [c1, c2]] of Object.entries(holes)) {
    const j = DEAL_ORDER.indexOf(Number(seatStr));
    deck[j] = c1;
    deck[6 + j] = c2;
    used.add(c1);
    used.add(c2);
  }
  board.forEach((c, i) => {
    deck[12 + i] = c;
  });
  const rest = FULL_DECK.filter((c) => !used.has(c));
  let i = 0;
  for (let k = 0; k < deck.length; k++) {
    if (deck[k] === null) deck[k] = rest[i++]!;
  }
  return deck as Card[];
}

async function runHand(
  seed: number,
  steps: readonly Step[],
  deal?: { holes: Record<number, [Card, Card]>; board: Card[] },
): Promise<void> {
  let s = startHand(table6(), seededRng(seed), deal ? { deck: buildDeck(deal.holes, deal.board) } : undefined);
  for (const st of steps) {
    const toAct = s.hand!.toAct;
    if (toAct === null || toAct === undefined) throw new Error("手牌已结束但脚本还有步骤");
    if (typeof st === "object" && "probe" in st) {
      const obs = observe(s, toAct);
      const advice = await advisor.advise(obs);
      recs.push({
        tag: st.probe,
        hand: seed,
        obs,
        advice,
        simple: explain(advice, obs, { mode: "simple" }),
        pro: explain(advice, obs, { mode: "pro" }),
      });
      continue;
    }
    s = applyAction(s, toAct, st);
  }
}

// ---------- 手牌脚本（button=0：SB=1 BB=2 UTG=3 HJ=4 CO=5 BTN=0） ----------

const p = (tag: string): Step => ({ probe: tag });

// H1：SRP BTN vs BB——翻前各位置 L1 + 翻牌 L2 双向 + 转/河 L3 主动（check-check 线）
await runHand(SEED + 1, [
  p("L1"), fold,                 // UTG RFI
  p("L1"), fold,                 // HJ RFI
  p("L1"), fold,                 // CO RFI
  p("L1"), raise(250),           // BTN RFI
  fold,                          // SB fold
  p("L1-面对加注"), call,         // BB vs-rfi
  p("L2-主动-OOP"), check,        // BB 翻牌先动（根节点）
  p("L2-主动-IP"), check,         // BTN 被让牌
  p("L3-主动-turn-OOP"), check,   // BB 转牌
  p("L3-主动-turn-IP"), check,    // BTN 转牌
  p("L3-主动-river-OOP"), check,  // BB 河牌
  p("L3-主动-river-IP"),          // BTN 河牌
]);

// H2：SRP 面对下注三连——BB 每街下注，BTN 都面对（L2/L3 facing）
await runHand(SEED + 2, [
  fold, fold, fold, raise(250), fold, call,
  bet(200), p("L2-面对-flop"), call,
  bet(300), p("L3-面对-turn"), call,
  bet(400), p("L3-面对-river"),
]);

// H3：SRP 另一副牌（同结构不同牌）——L2 主动 + L3 主动
await runHand(SEED + 3, [
  fold, fold, fold, raise(250), fold, call,
  p("L2-主动-OOP"), check,
  p("L2-主动-IP"), check,
  p("L3-主动-turn-OOP"), check,
  p("L3-主动-turn-IP"), check,
  p("L3-主动-river-OOP"),
]);

// H4：SRP 大尺度下注面对——BB 满池下注
await runHand(SEED + 4, [
  fold, fold, fold, raise(250), fold, call,
  bet(550), p("L2-面对-大注"), call,
  p("L3-主动-turn-OOP"), check,
  p("L3-主动-turn-IP"),
]);

// H5：CO vs BB（srp-co-vs-bb）
await runHand(SEED + 5, [
  fold, fold, raise(250), fold, fold, call,
  p("L2-主动-OOP-co"), check,
  p("L2-主动-IP-co"),
]);

// H6：UTG vs BB（srp-utg-vs-bb，开 2bb）
await runHand(SEED + 6, [
  raise(200), fold, fold, fold, fold, call,
  p("L2-主动-OOP-utg"), check,
  p("L2-主动-IP-utg"),
]);

// H7：3bet 池（3bet-sb-vs-btn）：BTN 250 → SB 3bet 1150 → BTN call
await runHand(SEED + 7, [
  fold, fold, fold, raise(250), raise(1150), fold, call,
  p("L2-主动-OOP-3bet"), bet(800),
  p("L2-面对-3bet"),
]);

// H8：多人底池（4 人看翻牌）——全部 L4
await runHand(SEED + 8, [
  fold, raise(200), call, call, fold, call,
  p("L4-多人"), check,
  p("L4-多人"), check,
  p("L4-多人"), check,
  p("L4-多人"),
]);

// H9：翻前未覆盖——冷面对 3bet（L4 pf-* 规则）
await runHand(SEED + 9, [
  raise(200), raise(600),
  p("L4-翻前冷3bet"), fold,
  p("L4-翻前冷3bet"), fold,
  p("L4-翻前冷3bet"), fold,
]);

// H10：溜入多人池（limp family pot）——off-GTO + L4
await runHand(SEED + 10, [
  call, call, call, call, call, check,
  p("L4-多人-limp"), check,
  p("L4-多人-limp"), check,
  p("L4-多人-limp"),
]);

// H11：SRP 再一副牌——BTN 连注线：翻牌 BTN 下注被跟，转牌 BTN 再下，BB 面对
await runHand(SEED + 11, [
  fold, fold, fold, raise(250), fold, call,
  check, p("L2-主动-IP"), bet(200), call,
  check, bet(300), p("L3-面对-OOP"), call,
  p("L3-主动-river-OOP"),
]);

// ---- 指定底牌的手牌（buildDeck 保证 hero 落在解库范围内，吃到真 L2/L3） ----

// HC1：T-29 原局面——BTN AsQs 翻牌中顶对，BB 让牌后 BTN 主动（L2-主动），下注后转牌再动（L3）
await runHand(
  SEED + 21,
  [
    fold, fold, fold, raise(250), fold, call,
    p("L2-主动-顶对"), bet(200), call,
    p("L3-主动-顶对-turn"), bet(300), call,
    p("L3-主动-顶对-river"),
  ],
  {
    holes: { 0: ["As", "Qs"], 2: ["Kd", "4d"] },
    board: ["Ah", "Kh", "2c", "7s", "4h"],
  },
);

// HC2：纯听牌面对下注——BTN JdTd 在 9d8d2h 上是同花+两头顺+两高张，BB 连注两条街
await runHand(
  SEED + 22,
  [
    fold, fold, fold, raise(250), fold, call,
    bet(200), p("L2-面对-组合听牌"), call,
    bet(300), p("L3-面对-听牌-turn"),
  ],
  {
    holes: { 0: ["Jd", "Td"], 2: ["Ks", "4s"] },
    board: ["9d", "8d", "2h", "Qh", "3c"],
  },
);

// HC3：中对面对下注——BTN 5d5c 在 Kd8d2c 上口袋对低于顶张
await runHand(
  SEED + 23,
  [
    fold, fold, fold, raise(250), fold, call,
    bet(200), p("L2-面对-中对"), call,
    p("L3-主动-顶对-turn-OOP"), check,
    p("L3-主动-中对-turn-IP"),
  ],
  {
    holes: { 0: ["5d", "5c"], 2: ["Kh", "4h"] },
    board: ["Kd", "8d", "2c", "9s", "3h"],
  },
);

// HC4：BB OOP 根节点 + 面对——BB 9s8s 在 Kh7d2s 上顺子听牌
await runHand(
  SEED + 24,
  [
    fold, fold, fold, raise(250), fold, call,
    p("L2-主动-OOP-范围"), check,
    bet(200), p("L2-面对-OOP-听牌"), call,
    p("L3-主动-OOP-turn"),
  ],
  {
    holes: { 0: ["Ah", "Qh"], 2: ["9s", "8s"] },
    board: ["Kh", "7d", "2s", "5h", "Tc"],
  },
);

// HC5：3bet 池指定牌——SB AsQs 3bet 后翻牌先动（L2-主动-3bet），BTN KTs 中对面对
await runHand(
  SEED + 25,
  [
    fold, fold, fold, raise(250), raise(1150), fold, call,
    p("L2-主动-3bet-范围"), bet(800),
    p("L2-面对-3bet-中对"),
  ],
  {
    holes: { 1: ["As", "Qs"], 0: ["Kc", "Tc"] },
    board: ["Td", "9h", "2s", "5c", "3d"],
  },
);

// HC6：成牌 + 听牌面对下注——BTN KdJd 在 QdTd2c 上买同花顺（同花+顺子+超对胜）
await runHand(
  SEED + 26,
  [
    fold, fold, fold, raise(250), fold, call,
    bet(200), p("L2-面对-大听牌"), call,
    bet(400), p("L3-面对-成牌-turn"),
  ],
  {
    holes: { 0: ["Kd", "Jd"], 2: ["As", "5s"] },
    board: ["Qd", "Td", "2c", "9c", "3h"],
  },
);

// ---------- explainDecision 抽样（每个决策点：一个最优动作 + 一个最差动作） ----------

/** 策略动作 → 引擎动作（allin 用「加到最大」表达；不合法返回 null）。 */
function engineAction(a: StrategyActionView, obs: Observation): Action | null {
  const l = obs.legal;
  if (!l) return null;
  switch (a.kind) {
    case "fold":
      return l.canFold ? { type: "fold" } : null;
    case "check":
      return l.canCheck ? { type: "check" } : null;
    case "call":
      return l.callAmount > 0 ? { type: "call" } : null;
    case "bet":
    case "raise":
    case "allin": {
      const r = l.betRange;
      if (!r) return null;
      const raw =
        a.kind === "allin"
          ? r.max
          : (a.to ?? (a.potPct !== undefined ? Math.round(a.potPct * obs.pot) : r.min));
      return { type: r.kind, to: Math.min(Math.max(Math.round(raw), r.min), r.max) };
    }
  }
}

/** 频率最高动作 / EV（无 EV 时频率）最差动作，各映射成一个合法引擎动作。 */
function bestAndWorst(advice: Advice, obs: Observation): { best: Action; worst: Action | null } | null {
  const stats = advice.spot.actions;
  if (stats.length === 0) return null;
  const byFreq = [...stats].sort((x, y) => y.freq - x.freq);
  const bestStat = byFreq[0]!;
  const bestAct = engineAction(bestStat.action, obs);
  // 最差：有 EV 按 EV 升序，无 EV 按频率升序；跳过与最优同 kind 的项
  const hasEv = stats.some((s) => s.ev !== null);
  const ranked = [...stats].sort((x, y) =>
    hasEv ? (x.ev ?? -Infinity) - (y.ev ?? -Infinity) : x.freq - y.freq,
  );
  let worstAct: Action | null = null;
  for (const s of ranked) {
    const act = engineAction(s.action, obs);
    if (act && act.type !== bestAct?.type) {
      worstAct = act;
      break;
    }
  }
  worstAct ??= obs.legal?.canFold ? { type: "fold" } : obs.legal?.canCheck ? { type: "check" } : null;
  if (!bestAct || !worstAct) return null;
  // 单一动作节点：最优=最差时只评一个
  if (worstAct.type === bestAct.type && (worstAct as { to?: number }).to === (bestAct as { to?: number }).to) {
    return { best: bestAct, worst: null };
  }
  return { best: bestAct, worst: worstAct };
}

function reviewLines(advice: Advice, obs: Observation): string[] {
  const bw = bestAndWorst(advice, obs);
  if (!bw) return ["    （无动作数据，跳过点评）"];
  const out: string[] = [];
  const pairs: (readonly [string, Action])[] = [["最优", bw.best]];
  if (bw.worst) pairs.push(["最差", bw.worst]);
  for (const [label, act] of pairs) {
    const r = explainDecision(advice, obs, act);
    const loss =
      r.evLossPotPct !== null
        ? `｜EV 损失 ${r.evLossPotPct.display.pro} 底池 / ${r.evLossBb100?.display.pro ?? "-"}`
        : "";
    out.push(
      `    ${label}「${r.heroAction.label}」→ ${r.grade}${r.mixed ? "（混合）" : ""}：${segsToText(r.reason, r.numbers)}${loss}`,
    );
  }
  return out;
}

// ---------- 渲染 ----------

function posName(obs: Observation): string {
  // 位置按本手发牌时的座位算（发过牌的 = inHand ∪ folded），
  // 不能用 inHand——按钮位若已弃牌会从 active 里消失导致名字错位。
  const dealt = obs.seats.filter((s) => s.inHand || s.folded).map((s) => s.seat);
  try {
    return positionOf(obs.seat, obs.button, dealt);
  } catch {
    return `seat${obs.seat}`;
  }
}

function render(e: Explanation, mode: "simple" | "pro"): string[] {
  const out: string[] = [
    `结论：${e.headline}`,
    `原因：${e.reason || "（无）"}`,
  ];
  if (e.mantra) out.push(`口诀：${e.mantra.text}`);
  out.push(
    `频率条：${e.freqBar.map((f) => `${f.label} ${(f.freq * 100).toFixed(1)}%`).join(" / ")}`,
  );
  e.chain.forEach((st, i) => {
    out.push(`${i + 1}. ${segsToText(st.text, e.numbers, mode)}`);
    if (st.detail?.kind === "ledger") {
      const l = st.detail.ledger;
      out.push(
        `   账本：10 次里赢 ${l.wins.toFixed(2)} 次（每次 +${l.winAmount}）、输 ${l.losses.toFixed(2)} 次（每次 −${l.loseAmount}）→ 净 ${l.net.toFixed(2)}，平均每次 ${l.perTrial.toFixed(2)}（${l.scope}）`,
      );
    }
  });
  if (e.counterfactual) out.push(`反事实：${segsToText(e.counterfactual, e.numbers, mode)}`);
  return out;
}

const lines: string[] = [];
lines.push(`# explain 真实局面抽样（seed=${SEED}，共 ${recs.length} 个决策点）`, "");
recs.forEach((r, i) => {
  const { obs, advice } = r;
  const hole = obs.holeCards?.join(" ") ?? "??";
  const board = obs.board.length ? obs.board.join(" ") : "—";
  const facing = (obs.legal?.callAmount ?? 0) > 0;
  lines.push(
    `## ${i + 1}. [${r.tag}] 第${r.hand - SEED}手 ${posName(obs)} ${hole} @ ${board} ` +
      `pot=${obs.pot} call=${obs.legal?.callAmount ?? 0} ` +
      `层=${advice.layer}${facing ? " 面对下注" : ""}` +
      (advice.exploitabilityPct !== undefined ? ` expl=${advice.exploitabilityPct.toFixed(2)}%` : "") +
      (advice.approximations.length ? ` 近似={${advice.approximations.join("；")}}` : ""),
    "",
    "**简明**：",
    "",
    ...render(r.simple, "simple").map((s) => `    ${s}`),
    "",
    "**专业**：",
    "",
    ...render(r.pro, "pro").map((s) => `    ${s}`),
    "",
    "**点评（explainDecision）**：",
    "",
    ...reviewLines(advice, obs),
    "",
  );
});

const text = `${lines.join("\n")}\n`;
if (OUT) {
  writeFileSync(OUT, text);
  console.log(`已写入 ${OUT}（${recs.length} 个决策点）`);
} else {
  process.stdout.write(text);
}
