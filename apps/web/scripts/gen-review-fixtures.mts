// T-30 复盘 fixture 生成器。
//
// 为什么要有它：T-29（每手写 HandRecord）和 T-28（advisor 的 rangeStrategy、
// explainDecision）还在并行开发，真实 UI 拿不到稳定的复盘数据。这里用**真实**的
// Node advisor（createNodeAdvisor + data/solves/lib 解库）+ 真实引擎打 3 手牌：
//   1) 翻前就结束（hero 加注，后面全弃牌）；
//   2) 打到河牌（单挑底池，hero 是 BTN，翻牌走 L2 解库、转牌走 L3）；
//   3) hero 在转牌面对下注（反事实滑条要的数据点）。
// 每手都按 HandRecord 的格式保存 hero 每个决策点行动前的 obs + Advice + 实际动作。
//
// 为了命中解库（srp-btn-vs-bb：BTN 开池 2.5bb → BB 跟注，翻牌底池正好 550），
// 牌局用固定牌堆（`startHand(..., { deck })`）：hero 在 BTN（3 人桌的座位 2），
// 其余座位按剧本行动。
//
// T-28 合并前真实 advisor 不给 advice.rangeStrategy，为了让热力图/范围对比能被 UI
// 开发和 e2e 覆盖，脚本在缺失时合成一份**仅供 UI 开发**的 rangeStrategy，并在 advice
// 上标 `_synthetic: true`（HandRecord 是 JSON，加字段不影响读取方）。
//
// 运行：pnpm --filter web gen:review-fixtures（需要解库与 solver WASM 产物）
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  HAND_CLASSES,
  combosOf,
  handClassOf,
  parseCards,
  seededRng,
  type Card,
  type Rng,
} from "@pp/evaluator";
import {
  applyAction,
  createTable,
  handHistory,
  legalActions,
  observe,
  sitDown,
  startHand,
  type Action,
  type Observation,
  type SeatIndex,
  type TableState,
} from "@pp/engine";
import { createNodeAdvisor, type Advisor, type Advice } from "@pp/advisor";
import type { DecisionRecord, HandRecord } from "../src/review/record";

const BB = 100; // 1bb = 100 筹码（与 data/scenarios/6max-100bb.yaml 一致）
const STACK = 100 * BB;
const HERO_SEAT = 2; // 3 人桌 / BTN
const BB_SEAT = 1;

// ───────────────────────── 合成 rangeStrategy（仅 UI 开发）─────────────────────────

/** 按起手牌类别的强弱给一份「像样」的动作配比（只用于 UI 演示，不是 GTO）。 */
function syntheticClassFreqs(hc: string, primary: number, n: number): number[] {
  const rank = "AKQJT98765432".indexOf(hc[0]!);
  const strength = (12 - rank) / 12; // 0..1
  const out = new Array<number>(n).fill(0);
  if (n === 0) return out;
  out[primary] = 0.3 + 0.65 * strength;
  const rest = 1 - out[primary]!;
  for (let i = 0; i < n; i++) {
    if (i !== primary) out[i] = rest / Math.max(1, n - 1);
  }
  return out;
}

function synthesizeRangeStrategy(advice: Advice, obs: Observation): Advice {
  if (advice.rangeStrategy) return advice;
  // 只有一个动作的节点（例如 L1 的「加注」）没法用频率表达弃牌，就别硬造，
  // 让界面走「没有完整范围策略」的降级显示。
  if (advice.spot.actions.length < 2) return advice;
  const own = advice.ranges[obs.seat];
  if (!own || own.length === 0) return advice;

  const hole = obs.holeCards!;
  const heroCombo = `${hole[0]}${hole[1]}`;
  const cls = handClassOf(hole[0], hole[1]);
  const actions = advice.spot.actions.map((s) => s.action);
  const heroFreqs = advice.spot.actions.map((s) => s.freq);
  const primary = heroFreqs.reduce((m, v, i) => (v > (heroFreqs[m] ?? 0) ? i : m), 0);
  const board = new Set<Card>(obs.board);
  // **只**给真实范围里的组合造频率（否则热力图会显示成「全部 169 类都在范围里」）。
  const hands = own
    .filter((wc) => wc.weight > 0 && !board.has(wc.cards[0]) && !board.has(wc.cards[1]))
    .map((wc) => {
      const combo = `${wc.cards[0]}${wc.cards[1]}`;
      const isHero = combo === heroCombo || combo === `${hole[1]}${hole[0]}`;
      const hc = handClassOf(wc.cards[0], wc.cards[1]);
      const freqs = isHero
        ? heroFreqs
        : hc === cls
          ? heroFreqs
          : syntheticClassFreqs(hc, primary, actions.length);
      return {
        combo,
        weight: wc.weight,
        freqs: freqs.map((v) => Math.max(0, Math.min(1, v))),
        evs: actions.map((_, i) => (i === primary ? 1.2 : 0.2) * BB),
      };
    });
  return {
    ...advice,
    rangeStrategy: { actions, hands },
    ...({ _synthetic: true } as object),
  } as Advice;
}

// ───────────────────────── 固定牌堆与剧本 ─────────────────────────

interface Script {
  name: string;
  /** 期望在这种街结束。 */
  endsAt: Observation["street"];
  /** 要求 hero 至少有一个「面对下注」的翻后决策点。 */
  heroFacingBetPostflop: boolean;
  /** hero 翻后面对下注直接弃牌（手 3：GTO 也弃，评级才干净）。 */
  heroFoldsToBet?: boolean;
  /** 翻前 hero 加注后，两个盲注都弃牌（翻前结束的剧本用）。 */
  preflopFolds: boolean;
  /** 固定牌堆。 */
  deck: Card[];
}

/**
 * 牌堆顺序：按钮固定在座位 2（hero），3 人桌发牌顺序是 0 → 1 → 2，
 * 所以 deck[0..2] 是三家的第一张、deck[3..5] 是第二张，
 * 之后是翻牌 3 张、转牌 1 张、河牌 1 张。剩下的牌补满即可（不重复）。
 */
function buildDeck(hands: [Card[], Card[], Card[]], board: Card[]): Card[] {
  const used = new Set<Card>([...hands.flat(), ...board]);
  const rest = parseCards(
    "As Ks Qs Js Ts 9s 8s 7s 6s 5s 4s 3s 2s Ad Kd Qd Jd Td 9d 8d 7d 6d 5d 4d 3d 2d " +
      "Ac Kc Qc Jc Tc 9c 8c 7c 6c 5c 4c 3c 2c Ah Kh Qh Jh Th 9h 8h 7h 6h 5h 4h 3h 2h",
  ).filter((c) => !used.has(c));
  const dealt = [
    hands[0]![0]!,
    hands[1]![0]!,
    hands[2]![0]!,
    hands[0]![1]!,
    hands[1]![1]!,
    hands[2]![1]!,
  ];
  return [...dealt, ...board, ...rest];
}

const SCRIPTS: Script[] = [
  {
    // 手 1：翻前结束。hero 在 BTN 第一个行动，开池 2.5bb，两个盲注全弃。
    name: "翻前结束：BTN 开池，盲注全弃",
    endsAt: "preflop",
    heroFacingBetPostflop: false,
    preflopFolds: true,
    deck: buildDeck(
      [
        ["7h", "2c"],
        ["Jd", "4s"],
        ["Ah", "Kh"],
      ],
      [],
    ),
  },
  {
    // 手 2：BTN 开池 2.5bb（250）→ BB 跟注 → 翻牌底池 550 = srp-btn-vs-bb 场景，
    // 翻牌起走 L2 解库 / 转河 L3。牌面用解库覆盖的 A K Q 彩虹面（比小对子面
    // 更能覆盖到「顶对 / 强牌 / 听牌」这些档位），hero 是 A♣J♣：翻牌顶对，
    // 转牌 T 成顺。
    name: "打到河牌：BTN 开池被 BB 跟注（L2/L3 解库）",
    endsAt: "river",
    heroFacingBetPostflop: false,
    preflopFolds: false,
    deck: buildDeck(
      [
        ["8s", "7s"],
        ["Qd", "Jd"],
        ["Ac", "Jc"],
      ],
      ["Ah", "Kd", "Qc", "Ts", "4h"],
    ),
  },
  {
    // 手 3：同一块牌面，但 hero 拿 9♦8♦（没成牌、胜率低于 50%），BB 在转牌领先下注：
    // 反事实滑条因此有真正的「临界点」——下注越大需要的胜率越高，结论会从跟翻成弃。
    name: "转牌面对下注：BB 在转牌领先下注",
    endsAt: "turn",
    heroFacingBetPostflop: true,
    preflopFolds: false,
    heroFoldsToBet: true,
    deck: buildDeck(
      [
        ["8s", "7s"],
        ["Qd", "Jd"],
        ["9d", "8d"],
      ],
      ["Ah", "Kd", "Qc", "Ts", "4h"],
    ),
  },
];

// ───────────────────────── 打一手牌 ─────────────────────────

/** 从公开事件数 hero 在本街已经做过的决策（剧本判断「BB 是不是先下注」用）。 */
function countHeroDecisions(table: TableState): number {
  const h = table.hand!;
  const street = h.street;
  return h.events.filter((e) => e.type === "action" && e.seat === HERO_SEAT && e.street === street)
    .length;
}

function botAction(table: TableState, seat: SeatIndex, script: Script, rng: Rng): Action {
  void rng;
  const obs = observe(table, seat);
  const legal = legalActions(table)!;
  if (obs.street === "preflop") {
    const heroActed = table.hand!.events.some(
      (e) => e.type === "action" && e.seat === HERO_SEAT && e.street === "preflop",
    );
    if (heroActed) {
      // 翻前结束的剧本：hero 加注后两个盲注都弃牌。
      if (script.preflopFolds) return { type: "fold" };
      // 其余剧本：SB 弃牌、BB 跟注 → 单挑底池（BTN 开池 vs BB，命中 srp-btn-vs-bb）。
      return seat === BB_SEAT ? { type: "call" } : { type: "fold" };
    }
    return legal.callAmount > 0 ? { type: "call" } : { type: "check" };
  }
  // 手 3：BB 在转牌主动下注一次（hero 还没在这条街行动过）。
  if (
    script.heroFacingBetPostflop &&
    obs.street === "turn" &&
    seat === BB_SEAT &&
    countHeroDecisions(table) === 0
  ) {
    if (legal.betRange) {
      const to = Math.min(
        legal.betRange.max,
        Math.max(legal.betRange.min, Math.round(obs.pot * 0.5)),
      );
      return { type: legal.betRange.kind, to };
    }
  }
  if (legal.callAmount > 0) return { type: "call" };
  return { type: "check" };
}

function heroAction(
  obs: Observation,
  legal: NonNullable<ReturnType<typeof legalActions>>,
  script: Script,
): Action {
  if (obs.street === "preflop") {
    if (legal.betRange) {
      const to = Math.min(legal.betRange.max, Math.max(legal.betRange.min, Math.round(2.5 * BB)));
      return { type: legal.betRange.kind, to };
    }
    return legal.callAmount > 0 ? { type: "call" } : { type: "check" };
  }
  // 翻后：面对下注跟注（复盘要看「面对下注的决策点」），没人下注就过牌（保留解库节点）。
  // 手 3 面对下注直接弃牌（GTO 在这里也是弃牌，复盘评级才干净）。
  if (legal.callAmount > 0) return script.heroFoldsToBet ? { type: "fold" } : { type: "call" };
  return { type: "check" };
}

async function playScript(advisor: Advisor, script: Script): Promise<HandRecord> {
  const rng = seededRng(20261114);
  let table = createTable({ maxSeats: 6, smallBlind: BB / 2, bigBlind: BB });
  const names = ["新手·A", "新手·B", "你"];
  for (const seat of [0, 1, 2] as SeatIndex[]) {
    table = sitDown(table, seat, { playerId: `p${seat}`, name: names[seat]!, stack: STACK });
  }
  // 按钮固定在 hero 身上（3 人桌 BTN）：引擎按「上一个按钮的下一位」轮转，
  // 所以先把上一个按钮设成 hero 的前一座；这样 SB=0、BB=1、hero 在 BTN 最后行动。
  table = { ...table, button: HERO_SEAT - 1 };
  table = startHand(table, rng, { deck: script.deck });

  const decisions: DecisionRecord[] = [];
  for (let guard = 0; guard < 100; guard++) {
    const h = table.hand!;
    if (h.finished || h.toAct === null) break;
    const seat = h.toAct;
    if (seat === HERO_SEAT) {
      const obs = observe(table, seat);
      const legal = legalActions(table)!;
      const action = heroAction(obs, legal, script);
      let advice: Advice | null = null;
      try {
        advice = await advisor.advise(obs, seat);
      } catch (error) {
        console.warn(`  advise 失败（${obs.street}）：${String(error)}`);
      }
      decisions.push({
        obs,
        advice: advice ? synthesizeRangeStrategy(advice, obs) : null,
        action,
      });
      table = applyAction(table, seat, action);
    } else {
      table = applyAction(table, seat, botAction(table, seat, script, rng));
    }
  }

  const h = table.hand!;
  if (!h.finished) throw new Error(`${script.name}: 手牌没有结束`);
  const facedBet = decisions.some(
    (d) => d.obs.street !== "preflop" && d.obs.legal!.callAmount > 0,
  );
  if (script.endsAt === "preflop" && decisions.length !== 1) {
    throw new Error(`${script.name}: 期望翻前结束，实际 hero 有 ${decisions.length} 个决策点`);
  }
  const wantBoard = script.endsAt === "river" ? 5 : script.endsAt === "turn" ? 4 : null;
  if (wantBoard !== null && h.board.length !== wantBoard) {
    throw new Error(`${script.name}: 期望打到 ${script.endsAt}，实际公共牌 ${h.board.join("")}`);
  }
  if (script.heroFacingBetPostflop && !facedBet) {
    throw new Error(`${script.name}: 期待 hero 在翻后面对下注`);
  }

  const history = handHistory(table);
  return {
    v: 1,
    savedAt: Date.UTC(2026, 10, 14, 12, 0, 0) + SCRIPTS.indexOf(script) * 3_600_000,
    heroSeat: HERO_SEAT,
    history: { ...history, id: SCRIPTS.indexOf(script) + 1 },
    decisions,
  };
}

// ───────────────────────── 精简（localStorage 配额）─────────────────────────

function round3(x: number): number {
  return Math.round(x * 1000) / 1000;
}

/** 压缩一条记录：只留 inHand 座位的范围、权重/频率 3 位小数。 */
function compactRecord(record: HandRecord): HandRecord {
  return {
    ...record,
    decisions: record.decisions.map((d) => {
      if (!d.advice) return d;
      const keep = new Set<number>(
        d.obs.seats.filter((s) => s.inHand).map((s) => s.seat),
      );
      const ranges: typeof d.advice.ranges = {};
      for (const [seat, range] of Object.entries(d.advice.ranges)) {
        if (!keep.has(Number(seat))) continue;
        ranges[Number(seat)] = range
          .filter((wc) => wc.weight > 0.001)
          .map((wc) => ({ cards: wc.cards, weight: round3(wc.weight) }));
      }
      const rs = d.advice.rangeStrategy;
      const rangeStrategy = rs
        ? {
            actions: rs.actions,
            hands: rs.hands
              .filter((h) => h.weight > 0.001)
              .map((h) => ({
                combo: h.combo,
                weight: round3(h.weight),
                freqs: h.freqs.map(round3),
                evs: h.evs ? h.evs.map(round3) : null,
              })),
          }
        : undefined;
      return {
        ...d,
        advice: {
          ...d.advice,
          ranges,
          ...(rangeStrategy ? { rangeStrategy } : {}),
        },
      };
    }),
  };
}

// ───────────────────────── 主流程 ─────────────────────────

async function main(): Promise<void> {
  // 默认 600 次迭代 / 转牌 5s 预算：迭代太少时 L3 快照会停在「全弃牌」（EV 为空），
  // 复盘里显示成假策略。解库 L2 与翻前 L1 不受影响。
  const advisor = createNodeAdvisor();
  const records: HandRecord[] = [];
  for (const script of SCRIPTS) {
    const rec = await playScript(advisor, script);
    records.push(rec);
    const hole = rec.history.holeCards[HERO_SEAT]!.join("");
    const layers = rec.decisions.map((d) => d.advice?.layer ?? "none").join(",");
    console.log(`- ${script.name}`);
    console.log(
      `  手牌 ${hole}，公共牌 ${rec.history.board.join("") || "—"}，决策点 ${rec.decisions.length}，层 ${layers}`,
    );
  }

  const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../e2e/fixtures");
  mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "hand-records.json");
  // 紧凑 JSON + 精简范围：localStorage 只有 ~5MB 配额（按 UTF-16 字符计），
  // 每手 6 个座位 × 每街 1200 个组合的原始范围会直接超配额。
  // 只保留当时还在牌局里的座位的范围，权重压到 3 位小数。
  const compact = records.map(compactRecord);
  writeFileSync(outFile, JSON.stringify(compact) + "\n");
  console.log(
    `\n写入 ${outFile}（${records.length} 手，${(JSON.stringify(records).length / 1024).toFixed(0)} KB）`,
  );
}

await main();
