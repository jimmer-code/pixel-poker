// 心算速练引擎：出题、判分、记录。全部纯逻辑 + 注入 Rng，不依赖 UI。
// 题型对应任务定义的心算五题：需要的胜率 / 数 outs / 估胜率 / 跟还是弃 / 翻前全下对抗。
// 尽量复用 @pp/drills 的 generate（pot-odds、outs）与 enumerateOuts；
// 缺的三种题型在本文件实现。没有计时：timeLimitMs 只是预留参数，默认不用。
import {
  cryptoRng,
  equityExact,
  evaluate,
  FULL_DECK,
  parseCards,
  randInt,
  RANKS,
  seededRng,
  SUITS,
  type Card,
  type Rank,
  type Rng,
  type Suit,
} from "@pp/evaluator";
import { enumerateOuts, generate, type Drill } from "@pp/drills";
import { outsEquityOne, outsEquityTwo } from "@pp/strategy";
import { tr } from "../i18n";

export type MentalKind = "pot-odds" | "outs" | "equity-est" | "call-fold" | "preflop-allin";

export const MENTAL_KINDS: readonly { id: MentalKind; label: string }[] = [
  { id: "pot-odds", get label() { return tr("Required equity", "需要的胜率"); } },
  { id: "outs", get label() { return tr("Count outs", "数 outs"); } },
  { id: "equity-est", get label() { return tr("Estimate equity", "估胜率"); } },
  { id: "call-fold", get label() { return tr("Call or fold", "跟还是弃"); } },
  { id: "preflop-allin", get label() { return tr("Preflop all-in", "翻前全下"); } },
];

export interface MentalQuestion {
  kind: MentalKind;
  /** 题型中文名（右上角标签） */
  title: string;
  /** 题干主文本（不含牌；牌走结构化字段渲染） */
  prompt: string;
  hero?: [Card, Card];
  villain?: [Card, Card];
  board?: Card[];
  pot?: number;
  bet?: number;
  /** 附加说明：如「对手全下，能看到转牌+河牌」 */
  note?: string;
  input: "choice" | "number";
  /** choice 题的选项文本 */
  options?: string[];
  /** choice：正确选项下标；number：精确答案 */
  answer: number;
  /** number 题容差（outs 为 0，pot-odds 为 1pp，equity-est 为 3pp） */
  tolerance: number;
  /** 数字题单位标签 */
  unit?: string;
  /** 揭晓讲解：一句口诀 + 算式 */
  explain: string;
}

export interface MentalGrade {
  correct: boolean;
  /** 标准答案的展示文本 */
  expected: string;
  explain: string;
}

export function gradeMental(q: MentalQuestion, raw: number): MentalGrade {
  if (q.input === "choice") {
    const correct = raw === q.answer;
    return { correct, expected: q.options![q.answer]!, explain: q.explain };
  }
  const correct = Number.isFinite(raw) && Math.abs(raw - q.answer) <= q.tolerance + 1e-9;
  const expected =
    q.kind === "outs"
      ? tr(`${q.answer} ${q.answer === 1 ? "out" : "outs"}`, `${q.answer} 张`)
      : `${Math.round(q.answer * 10) / 10}${q.unit ?? ""}`;
  return { correct, expected, explain: q.explain };
}

// ---------- 公用小工具 ----------

function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[randInt(rng, items.length)]!;
}

function deal(rng: Rng, n: number): Card[] {
  const pool = FULL_DECK.slice();
  for (let i = 0; i < n; i++) {
    const j = i + randInt(rng, pool.length - i);
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, n);
}

const cardOf = (r: Rank, s: Suit): Card => `${r}${s}` as Card;

/** 指定点数发一对（随机两个花色） */
function pairAt(rng: Rng, rank: Rank): [Card, Card] {
  const s1 = pick(rng, SUITS);
  const rest = SUITS.filter((s) => s !== s1);
  return [cardOf(rank, s1), cardOf(rank, pick(rng, rest))];
}

/** 两个不同点数各配随机花色；suited 时同花色 */
function twoCards(rng: Rng, r1: Rank, r2: Rank, suited: boolean): [Card, Card] {
  if (suited) {
    const s = pick(rng, SUITS);
    return [cardOf(r1, s), cardOf(r2, s)];
  }
  return [cardOf(r1, pick(rng, SUITS)), cardOf(r2, pick(rng, SUITS))];
}

const pct = (x: number, d = 1): string => `${(x * 100).toFixed(d)}%`;

// ---------- 题型 1：需要的胜率（复用 @pp/drills 的 pot-odds） ----------

function genPotOdds(rng: Rng): MentalQuestion {
  // easy/medium 主要出整齐尺度（1/3、1/2、2/3、满池等），hard 偶尔出奇数。
  const diff = pick(rng, ["easy", "easy", "medium", "medium", "medium", "hard"] as const);
  const d: Drill = generate("pot-odds", diff, rng);
  const p = Number(d.meta["p"]);
  const b = Number(d.meta["b"]);
  const need = Number(d.meta["need"]);
  return {
    kind: "pot-odds",
    title: tr("Required equity", "需要的胜率"),
    prompt: tr(
      `Pot is ${p} bb, opponent bets ${b} bb. What's the minimum equity you need to call?`,
      `底池 ${p} bb，对手下注 ${b} bb。你跟注至少要多少胜率才不亏？`,
    ),
    pot: p,
    bet: b,
    input: "number",
    answer: Math.round(need * 1000) / 10,
    tolerance: 1,
    unit: "%",
    explain: tr(
      `Rule: Required equity = bet ÷ (pot + 2×bet). ${b} ÷ (${p} + 2×${b}) = ${b} ÷ ${p + 2 * b} = ${pct(need)}.`,
      `口诀：需要的胜率 = 下注 ÷（底池 + 2×下注）。${b} ÷ (${p} + 2×${b}) = ${b} ÷ ${p + 2 * b} = ${pct(need)}。`,
    ),
  };
}

// ---------- 题型 2：数 outs（复用 @pp/drills 的 outs） ----------

function genOuts(rng: Rng): MentalQuestion {
  const diff = pick(rng, ["easy", "medium", "hard"] as const);
  const d = generate("outs", diff, rng);
  const hero = parseCards(String(d.meta["hero"])) as [Card, Card];
  const villain = parseCards(String(d.meta["villain"])) as [Card, Card];
  const board = parseCards(String(d.meta["board"]));
  return {
    kind: "outs",
    title: tr("Count outs", "数 outs"),
    prompt: tr(
      `${board.length === 3 ? "Flop" : "Turn"}: you're behind. How many cards let you overtake your opponent? (Dirty outs don't count.)`,
      `${board.length === 3 ? "翻牌圈" : "转牌圈"}，你现在落后。还剩多少张牌能让你反超获胜？（脏 outs 不算）`,
    ),
    hero,
    villain,
    board,
    input: "number",
    answer: Number(d.meta["outs"]),
    tolerance: 0,
    unit: tr("outs", "张"),
    explain: String(d.meta["explanation"]),
  };
}

// ---------- 题型 3：估胜率（2/4 法则，±3 个百分点） ----------

function genEquityEst(rng: Rng): MentalQuestion {
  const mode = pick(rng, ["turn", "flop-one", "flop-two"] as const);
  const outs = 2 + randInt(rng, 14); // 2..15
  const unseen = mode === "turn" ? 46 : 47;
  const exact =
    mode === "flop-two" ? outsEquityTwo(outs, unseen) : outsEquityOne(outs, unseen);
  const estPct =
    mode === "flop-two" ? (outs > 8 ? outs * 4 - (outs - 8) : outs * 4) : outs * 2;
  const prompt =
    mode === "turn"
      ? tr(
          `Turn: you count ${outs} clean outs. With only the river to come, roughly what is your equity?`,
          `转牌圈，你数出 ${outs} 张干净 outs。只看河牌一张，胜率约多少？`,
        )
      : mode === "flop-one"
        ? tr(
            `Flop: you count ${outs} clean outs. Looking at the turn card only, roughly what is your equity?`,
            `翻牌圈，你数出 ${outs} 张干净 outs。只看转牌一张，胜率约多少？`,
          )
        : tr(
            `Flop: you count ${outs} clean outs. Villain is all-in so you see both turn and river. Roughly what is your equity?`,
            `翻牌圈，你数出 ${outs} 张干净 outs，对手全下你能看到转牌+河牌。胜率约多少？`,
          );
  const estText =
    mode === "flop-two" && outs > 8
      ? tr(
          `${outs}×4 − (${outs}−8) = ${estPct}% (discount for many outs)`,
          `${outs}×4 − (${outs}−8) = ${estPct}%（outs 多要打折）`,
        )
      : `${outs}×${mode === "flop-two" ? 4 : 2} = ${estPct}%`;
  return {
    kind: "equity-est",
    title: tr("Estimate equity", "估胜率"),
    prompt: tr(
      `${prompt} (Rule of 2 and 4; within ±3 points of exact counts.)`,
      `${prompt}（2/4 法则；和精确值差 3 个百分点以内算对）`,
    ),
    input: "number",
    answer: Math.round(exact * 1000) / 10,
    tolerance: 3,
    unit: "%",
    explain: tr(
      `Rule of 2 and 4: ×2 for one card, ×4 to the river (for >8 outs: ×4−(outs−8)). Estimate ${estText}; exact ${pct(exact)} (${outs} outs, ${unseen} unseen cards).`,
      `口诀：下一张 ×2，看到河牌 ×4（outs>8 时 ×4−(outs−8)）。估 ${estText}；精确 ${pct(exact)}（${outs} 张 outs，剩余 ${unseen} 张未知牌）。`,
    ),
  };
}

// ---------- 题型 4：跟还是弃（综合题） ----------

function genCallFold(rng: Rng): MentalQuestion {
  // 局面：hero 落后且有 3–15 张干净 outs（听牌局面）。
  // 全下 → 看到河牌用精确胜率；未全下 → 这个价格只买一张牌，用 outs/未知牌。
  // 选的尺度要让「需要的胜率」和「你的胜率」差 ≥6 个百分点，不出模棱两可的题。
  const ratios = [1 / 3, 1 / 2, 2 / 3, 3 / 4, 1, 1.5, 2];
  for (let attempt = 0; attempt < 400; attempt++) {
    const boardN = rng.next() < 0.65 ? 3 : 4;
    const cs = deal(rng, 4 + boardN);
    const hero: [Card, Card] = [cs[0]!, cs[1]!];
    const villain: [Card, Card] = [cs[2]!, cs[3]!];
    const board = cs.slice(4);
    if (evaluate([...hero, ...board]) >= evaluate([...villain, ...board])) continue;
    const { outs, live } = enumerateOuts(hero, villain, board);
    if (outs.length < 3 || outs.length > 15) continue;
    const eqRiver = equityExact([hero, villain], board).equity[0]!;
    const eqOne = outs.length / live;
    const allin = boardN === 3 && rng.next() < 0.5;
    const equity = boardN === 3 && !allin ? eqOne : eqRiver;

    const shuffled = ratios.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randInt(rng, i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    for (const r of shuffled) {
      const p = pick(rng, [30, 60, 90, 120, 150]);
      const b = Math.round(p * r);
      if (b <= 0) continue;
      const need = b / (p + 2 * b);
      if (Math.abs(need - equity) < 0.06) continue; // 太接近不出题
      const call = equity >= need;
      const eqStep =
        boardN === 3 && !allin
          ? tr(
              `${outs.length} outs ÷ ${live} unseen ≈ ${pct(eqOne)} (one card only)`,
              `outs ${outs.length} 张 ÷ 未知 ${live} 张 ≈ ${pct(eqOne)}（只看一张）`,
            )
          : tr(
              `${outs.length} outs, exact equity to the river ${pct(equity)}`,
              `outs ${outs.length} 张，看到河牌精确胜率 ${pct(equity)}`,
            );
      return {
        kind: "call-fold",
        title: tr("Call or fold", "跟还是弃"),
        prompt: tr(
          `Pot is ${p} bb, opponent bets ${b} bb. You're behind with a draw. On price alone: call or fold?`,
          `底池 ${p} bb，对手下注 ${b} bb。你现在落后（听牌），只看价格：跟注还是弃牌？`,
        ),
        hero,
        villain,
        board,
        pot: p,
        bet: b,
        note:
          boardN === 4
            ? tr("Turn: only the river card to come", "转牌圈，只剩河牌一张牌")
            : allin
              ? tr("Opponent is all-in: you see both turn and river", "对手全下，你能看到转牌+河牌")
              : tr("Not all-in: this price buys the turn card only", "未全下：这个价格只买转牌一张牌"),
        input: "choice",
        options: [tr("Call", "跟注"), tr("Fold", "弃牌")],
        answer: call ? 0 : 1,
        tolerance: 0,
        explain: tr(
          `Required equity = ${b} ÷ (${p} + 2×${b}) = ${pct(need)}; your equity: ${eqStep}. ${pct(equity)} ${call ? "≥" : "<"} ${pct(need)} → ${call ? "Call" : "Fold"}.`,
          `口诀：需要的胜率 = ${b} ÷ (${p} + 2×${b}) = ${pct(need)}；你的胜率：${eqStep}。${pct(equity)} ${call ? "≥" : "<"} ${pct(need)} → ${call ? "跟注" : "弃牌"}。`,
        ),
      };
    }
  }
  throw new Error("genCallFold: cannot deal a valid scenario");
}

// ---------- 题型 5：翻前全下对抗 ----------

const BUCKETS = [80, 65, 55, 50] as const;
const BUCKET_LABELS = BUCKETS.map((v) => `${v}/${100 - v}`);

interface Matchup {
  tip: string;
  deal: (rng: Rng) => { hero: [Card, Card]; villain: [Card, Card] };
}

const RANK_BELOW: (r: Rank, minGap: number) => Rank[] = (r, minGap) => {
  const i = RANKS.indexOf(r);
  return RANKS.slice(0, Math.max(0, i - minGap + 1));
};
const RANK_ABOVE = (r: Rank): Rank[] => RANKS.slice(RANKS.indexOf(r) + 1);

const MATCHUPS: readonly Matchup[] = [
  {
    get tip() {
      return tr(
        "Big pair vs small pair ≈ 80/20 — the underpair is mostly drawing to a set",
        "大对打小对 ≈ 80/20，小对基本只剩追三条",
      );
    },
    deal: (rng) => {
      const hi = pick(rng, ["A", "K", "Q", "J"] as const);
      const lo = pick(rng, RANK_BELOW(hi, 2));
      return { hero: pairAt(rng, hi), villain: pairAt(rng, lo) };
    },
  },
  {
    get tip() {
      return tr(
        "Pair vs two overcards ≈ 55/45 — the classic flip",
        "对子对两高张 ≈ 55/45，最接近抛硬币",
      );
    },
    deal: (rng) => {
      const pr = pick(rng, ["Q", "J", "T", "9"] as const);
      const above = RANK_ABOVE(pr);
      const r1 = pick(rng, above);
      const rest = above.filter((r) => r !== r1);
      const r2 = pick(rng, rest);
      return { hero: pairAt(rng, pr), villain: twoCards(rng, r1, r2, rng.next() < 0.3) };
    },
  },
  {
    get tip() {
      return tr(
        "Two overcards vs small pair ≈ 50/50 — just a slight underdog",
        "两高对小对 ≈ 五五开（50/50），高张只是略下风",
      );
    },
    deal: (rng) => {
      const hi1 = pick(rng, ["A", "K", "Q"] as const);
      const hi2 = pick(rng, RANK_BELOW(hi1, 1).filter((r) => RANKS.indexOf(r) >= RANKS.indexOf("J")));
      const below = RANK_BELOW(hi2, 1).filter((r) => RANKS.indexOf(r) <= RANKS.indexOf("8"));
      const pr = pick(rng, below.length > 0 ? below : ["8", "7", "6"] as const);
      return { hero: twoCards(rng, hi1, hi2, false), villain: pairAt(rng, pr) };
    },
  },
  {
    get tip() {
      return tr(
        "Two overs vs two unders ≈ 65/35 — ahead, though less than it feels",
        "两高打两低 ≈ 65/35，高张占优但没想象中多",
      );
    },
    deal: (rng) => {
      const hi1 = pick(rng, ["A", "K", "Q"] as const);
      const hi2 = pick(rng, RANK_BELOW(hi1, 1).filter((r) => RANKS.indexOf(r) >= RANKS.indexOf("T")));
      const loPool = RANKS.slice(0, RANKS.indexOf("9") + 1);
      const l1 = pick(rng, loPool);
      const rest = loPool.filter((r) => r !== l1);
      const l2 = pick(rng, rest);
      return { hero: twoCards(rng, hi1, hi2, rng.next() < 0.4), villain: twoCards(rng, l1, l2, rng.next() < 0.4) };
    },
  },
];

// 翻前精确胜率的小缓存：同一对对阵只算一次（equityExact 约 200ms）。
const preflopCache = new Map<string, number>();
function preflopEquity(hero: [Card, Card], villain: [Card, Card]): number {
  const key = `${hero[0]}${hero[1]}|${villain[0]}${villain[1]}`;
  const hit = preflopCache.get(key);
  if (hit !== undefined) return hit;
  const e = equityExact([hero, villain]).equity[0]!;
  preflopCache.set(key, e);
  return e;
}

function nearestBucket(e: number): { idx: number; margin: number } {
  const v = e * 100;
  let best = 0;
  let bestD = Infinity;
  let second = Infinity;
  for (let i = 0; i < BUCKETS.length; i++) {
    const d = Math.abs(v - BUCKETS[i]!);
    if (d < bestD) {
      second = bestD;
      bestD = d;
      best = i;
    } else if (d < second) {
      second = d;
    }
  }
  return { idx: best, margin: second - bestD };
}

function genPreflopAllin(rng: Rng): MentalQuestion {
  for (let attempt = 0; attempt < 60; attempt++) {
    const m = pick(rng, MATCHUPS);
    const { hero, villain } = m.deal(rng);
    const e = preflopEquity(hero, villain);
    const { idx, margin } = nearestBucket(e);
    if (margin < 4) continue; // 落在两档中间，换一手
    return {
      kind: "preflop-allin",
      title: tr("Preflop all-in", "翻前全下"),
      prompt: tr(
        "Preflop all-in: roughly what is your equity bucket?",
        "翻前全下对抗：你的胜率大致是哪一档？",
      ),
      hero,
      villain,
      input: "choice",
      options: [...BUCKET_LABELS],
      answer: idx,
      tolerance: 0,
      explain: tr(
        `Rule of thumb: ${m.tip}. Exact: you ${pct(e)} / opponent ${pct(1 - e)}.`,
        `口诀：${m.tip}。精确：你 ${pct(e)} / 对手 ${pct(1 - e)}。`,
      ),
    };
  }
  throw new Error("genPreflopAllin: cannot find a clean matchup");
}

// ---------- 出题入口 ----------

export function genMental(kind: MentalKind, rng: Rng): MentalQuestion {
  switch (kind) {
    case "pot-odds":
      return genPotOdds(rng);
    case "outs":
      return genOuts(rng);
    case "equity-est":
      return genEquityEst(rng);
    case "call-fold":
      return genCallFold(rng);
    case "preflop-allin":
      return genPreflopAllin(rng);
  }
}

export interface DrillSetOpts {
  /** "mixed" 均匀混全部题型；否则只出指定题型 */
  kinds: MentalKind[] | "mixed";
  count?: number;
  /** 预留：以后加限时；默认不用，UI 不显示 */
  timeLimitMs?: number;
}

/** 一组题（默认 20 道）。混合模式轮转各题型，保证每种都出现。 */
export function buildSet(opts: DrillSetOpts, rng: Rng): MentalQuestion[] {
  const count = opts.count ?? 20;
  const kinds =
    opts.kinds === "mixed" ? MENTAL_KINDS.map((k) => k.id) : opts.kinds.slice();
  if (kinds.length === 0) throw new Error("buildSet: no kinds");
  // 打乱轮转顺序，同种不扎堆开头
  const bag = kinds.slice();
  for (let i = bag.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    [bag[i], bag[j]] = [bag[j]!, bag[i]!];
  }
  const out: MentalQuestion[] = [];
  for (let i = 0; i < count; i++) out.push(genMental(bag[i % bag.length]!, rng));
  return out;
}

/** UI 用的出题 rng：带 ?seed=N 可复现（e2e），否则 cryptoRng。 */
export function drillRng(): Rng {
  const m = /[?&]seed=(\d+)/.exec(globalThis.location?.search ?? "");
  return m ? seededRng(Number(m[1])) : cryptoRng();
}

// ---------- 本地记录（localStorage pp.calc.mental.v1，最近 500 条） ----------

export interface MentalResult {
  kind: MentalKind;
  correct: boolean;
  /** 用时（静默记录，只在小结显示平均值） */
  ms: number;
  ts: number;
  given: number;
  expected: number;
}

export interface ResultStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export const MENTAL_LS_KEY = "pp.calc.mental.v1";
const MAX_KEEP = 500;

function defaultStore(): ResultStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadMentalResults(store: ResultStore | null = defaultStore()): MentalResult[] {
  if (!store) return [];
  try {
    const raw = store.getItem(MENTAL_LS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return [];
    return arr.filter(
      (r): r is MentalResult =>
        typeof r === "object" && r !== null &&
        typeof (r as MentalResult).kind === "string" &&
        typeof (r as MentalResult).correct === "boolean" &&
        typeof (r as MentalResult).ms === "number",
    );
  } catch {
    return [];
  }
}

/** 追加一条记录，只保留最近 500 条。存储不可用时静默丢弃。 */
export function recordMentalResult(r: MentalResult, store: ResultStore | null = defaultStore()): void {
  if (!store) return;
  try {
    const list = loadMentalResults(store);
    list.push(r);
    store.setItem(MENTAL_LS_KEY, JSON.stringify(list.slice(-MAX_KEEP)));
  } catch {
    // 隐私模式写不进去就算了，记录只是锦上添花
  }
}

export interface KindStat {
  n: number;
  correct: number;
  /** 正确率 [0,1]；n=0 时为 null */
  acc: number | null;
}

export function mentalStats(results: readonly MentalResult[]): Record<MentalKind, KindStat> {
  const out = {} as Record<MentalKind, KindStat>;
  for (const { id } of MENTAL_KINDS) out[id] = { n: 0, correct: 0, acc: null };
  for (const r of results) {
    const s = out[r.kind];
    if (!s) continue;
    s.n++;
    if (r.correct) s.correct++;
  }
  for (const s of Object.values(out)) s.acc = s.n === 0 ? null : s.correct / s.n;
  return out;
}
