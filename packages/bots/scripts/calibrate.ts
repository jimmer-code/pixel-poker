// 统计校准（PLAN 6.4.1 验收）：四个风格角色 + 新手混桌打 N 手（默认 10 万），
// 输出 VPIP / PFR / 3bet% / foldToCbet / AF / WTSD / 河牌诈唬率，
// 并按「单挑底池（翻牌时恰好 2 人）/ 多人底池（≥3 人）」分开统计，对比目标值。
// 用法：pnpm --filter @pp/bots calibrate [--hands N] [--seed S] [--out 文件.md]
import { writeFileSync } from "node:fs";
import { describeHand, seededRng } from "@pp/evaluator";
import type { Card, HandHistory, SeatIndex } from "@pp/engine";
import {
  computeStats,
  createNoviceBot,
  createStyleBot,
  publicRecord,
  runHands,
  type Persona,
  type PlayerStats,
  type PublicHandRecord,
  type Ratio,
  type SeatSpec,
} from "../src/index";

// ---------- 目标值（PLAN 6.4.1 / 任务单；6 人桌 normal） ----------

interface Target {
  vpip: number;
  pfr: number;
  threeBet: number;
  foldToCbet: number;
  af: number;
  wtsd: number;
}

const TARGETS: Record<Persona, Target> = {
  rock: { vpip: 14, pfr: 11, threeBet: 3, foldToCbet: 60, af: 2.0, wtsd: 22 },
  maniac: { vpip: 45, pfr: 32, threeBet: 14, foldToCbet: 30, af: 4.0, wtsd: 32 },
  fish: { vpip: 48, pfr: 8, threeBet: 2, foldToCbet: 30, af: 0.8, wtsd: 40 },
  reg: { vpip: 23, pfr: 19, threeBet: 7, foldToCbet: 45, af: 2.8, wtsd: 27 },
};

const PP = 3; // 百分比容差（百分点）
const AF_REL = 0.15; // AF 相对误差

// ---------- 底池规模分桶 + 河牌诈唬 ----------

type Bucket = "hu" | "mw" | "pf"; // 单挑 / 多人 / 未进翻牌

interface Acc {
  hands: number;
  vpipN: number;
  vpipD: number;
  pfrN: number;
  pfrD: number;
  tbN: number;
  tbD: number;
  fcbN: number;
  fcbD: number;
  afN: number;
  afD: number;
  wtsdN: number;
  wtsdD: number;
  bluffN: number;
  bluffD: number;
}

function emptyAcc(): Acc {
  return { hands: 0, vpipN: 0, vpipD: 0, pfrN: 0, pfrD: 0, tbN: 0, tbD: 0, fcbN: 0, fcbD: 0, afN: 0, afD: 0, wtsdN: 0, wtsdD: 0, bluffN: 0, bluffD: 0 };
}

function add(acc: Acc, k: "vpip" | "pfr" | "tb" | "fcb" | "af" | "wtsd", r: Ratio): void {
  const nk = `${k}N` as keyof Acc;
  const dk = `${k}D` as keyof Acc;
  (acc[nk] as number) += r.num;
  (acc[dk] as number) += r.den;
}

/** 手牌归桶：翻牌发出时还在牌局里的人数 */
function bucketOf(rec: PublicHandRecord): Bucket {
  const alive = new Set<SeatIndex>();
  for (const e of rec.events) {
    if (e.type === "hand-start") for (const s of e.seats) alive.add(s.seat);
    else if (e.type === "action" && e.action.type === "fold") alive.delete(e.seat);
    else if (e.type === "board" && e.street === "flop") {
      return alive.size === 2 ? "hu" : "mw";
    }
  }
  return "pf";
}

/** 河牌诈唬：seat 在 river 的 bet/raise 次数（分母）和其中弱牌次数（分子） */
function riverBluffs(h: HandHistory, seat: SeatIndex): { agg: number; bluff: number } {
  const hole = h.holeCards[seat];
  if (!hole) return { agg: 0, bluff: 0 };
  const board = h.board;
  if (board.length < 5) return { agg: 0, bluff: 0 };
  let agg = 0;
  let bluff = 0;
  for (const e of h.events) {
    if (e.type === "action" && e.street === "river" && e.seat === seat && (e.action.type === "bet" || e.action.type === "raise")) {
      agg++;
      if (isBluffCandidate(hole, board)) bluff++;
    }
  }
  return { agg, bluff };
}

/** 河牌弱牌判定：高牌、或对子但非顶对/超对（two-pair+ 和顶对算价值） */
function isBluffCandidate(hole: [Card, Card], board: Card[]): boolean {
  const ev = describeHand([...hole, ...board]);
  if (ev.category !== "pair" && ev.category !== "high-card") return false;
  if (ev.category === "high-card") return true;
  // 对子：顶对/超对算价值，其余算弱
  const boardRanks = board.map((c) => "23456789TJQKA".indexOf(c[0]!)).sort((a, b) => b - a);
  const h0 = "23456789TJQKA".indexOf(hole[0]![0]!);
  const h1 = "23456789TJQKA".indexOf(hole[1]![0]!);
  if (h0 === h1) return h0 < boardRanks[0]!; // 口袋对：小于顶张是弱
  const top = boardRanks[0]!;
  return !(h0 === top || h1 === top); // 非顶对算弱
}

// ---------- 主流程 ----------

interface Args {
  hands: number;
  seed: number;
  out?: string;
}

function parseArgs(): Args {
  const a: Args = { hands: 100_000, seed: 20261110 };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--hands") a.hands = Number(argv[++i]);
    else if (argv[i] === "--seed") a.seed = Number(argv[++i]);
    else if (argv[i] === "--out") a.out = argv[++i];
  }
  return a;
}

function pct(n: number, d: number): string {
  return d === 0 ? "  -  " : `${((n / d) * 100).toFixed(1)}%`;
}

function main(): void {
  const args = parseArgs();
  const bb = 10;
  const config = { maxSeats: 6 as const, smallBlind: bb / 2, bigBlind: bb };
  const personas: (Persona | "novice")[] = ["rock", "maniac", "fish", "reg", "novice", "novice"];
  const seats: SeatSpec[] = personas.map((p, seat) => ({
    seat,
    bot:
      p === "novice"
        ? createNoviceBot({ name: `新手${seat}` })
        : createStyleBot({ persona: p, difficulty: "normal", name: `${p}${seat}` }),
    stack: 100 * bb,
  }));

  const accs = new Map<SeatIndex, Record<Bucket, Acc>>();
  for (const s of seats) accs.set(s.seat, { hu: emptyAcc(), mw: emptyAcc(), pf: emptyAcc() });

  const t0 = Date.now();
  const res = runHands({
    config,
    seats,
    hands: args.hands,
    rng: seededRng(args.seed),
    onHand: (h) => {
      const rec = publicRecord(h);
      const bucket = bucketOf(rec);
      for (const seat of seats.map((s) => s.seat)) {
        const acc = accs.get(seat)![bucket];
        const st = computeStats([rec], seat);
        if (st.hands === 0) continue;
        acc.hands++;
        add(acc, "vpip", st.vpip);
        add(acc, "pfr", st.pfr);
        add(acc, "tb", st.threeBet);
        add(acc, "fcb", st.foldToCbet);
        add(acc, "af", st.af);
        add(acc, "wtsd", st.wtsd);
        const rb = riverBluffs(h, seat);
        acc.bluffN += rb.bluff;
        acc.bluffD += rb.agg;
      }
    },
  });
  const ms = Date.now() - t0;

  // —— 报告 ——
  const lines: string[] = [];
  const emit = (s: string) => {
    lines.push(s);
    console.log(s);
  };
  emit(`# 风格 Bot 统计校准（${res.handsPlayed} 手，seed=${args.seed}，用时 ${(ms / 1000).toFixed(1)}s，illegal=${res.illegalActions}）`);
  emit("");
  emit("| 座位 | 角色 | VPIP | PFR | 3bet | foldToCbet | AF | WTSD | 河牌诈唬 |");
  emit("|---|---|---|---|---|---|---|---|---|");
  for (const s of seats) {
    const st = res.stats[s.seat]!;
    const b = { hu: accs.get(s.seat)!.hu, mw: accs.get(s.seat)!.mw };
    const bluffD = b.hu.bluffD + b.mw.bluffD;
    const bluffN = b.hu.bluffN + b.mw.bluffN;
    emit(
      `| ${s.seat} | ${s.bot.kind} | ${pct(st.vpip.num, st.vpip.den)} | ${pct(st.pfr.num, st.pfr.den)} | ` +
        `${pct(st.threeBet.num, st.threeBet.den)} | ${pct(st.foldToCbet.num, st.foldToCbet.den)} | ` +
        `${st.af.value === null ? "-" : st.af.value.toFixed(2)} | ${pct(st.wtsd.num, st.wtsd.den)} | ${pct(bluffN, bluffD)} |`,
    );
  }
  emit("");
  emit("## 单挑底池 vs 多人底池（分桶 = 翻牌时在局人数；pf=未进翻牌的手）");
  for (const s of seats) {
    const p = personas[s.seat]!;
    emit(`\n### seat ${s.seat} ${s.bot.kind}`);
    emit("| 桶 | 手数 | VPIP | PFR | 3bet | foldToCbet | AF | WTSD | 河牌诈唬 |");
    emit("|---|---|---|---|---|---|---|---|---|");
    for (const bk of ["hu", "mw", "pf"] as const) {
      const a = accs.get(s.seat)![bk];
      emit(
        `| ${bk} | ${a.hands} | ${pct(a.vpipN, a.vpipD)} | ${pct(a.pfrN, a.pfrD)} | ${pct(a.tbN, a.tbD)} | ` +
          `${pct(a.fcbN, a.fcbD)} | ${a.afD === 0 ? "-" : (a.afN / a.afD).toFixed(2)} | ${pct(a.wtsdN, a.wtsdD)} | ${pct(a.bluffN, a.bluffD)} |`,
      );
    }
  }
  emit("");
  emit("## 目标对比（整体统计，normal 难度）");
  emit("| 角色 | 指标 | 实测 | 目标 | 差 | 达标 |");
  emit("|---|---|---|---|---|---|");
  let allPass = true;
  for (const s of seats) {
    const p = personas[s.seat]!;
    if (p === "novice") continue;
    const t = TARGETS[p];
    const st = res.stats[s.seat]!;
    const rows: [string, number | null, number, string][] = [
      ["VPIP", st.vpip.value === null ? null : st.vpip.value * 100, t.vpip, "pp"],
      ["PFR", st.pfr.value === null ? null : st.pfr.value * 100, t.pfr, "pp"],
      ["3bet", st.threeBet.value === null ? null : st.threeBet.value * 100, t.threeBet, "pp"],
      ["foldToCbet", st.foldToCbet.value === null ? null : st.foldToCbet.value * 100, t.foldToCbet, "pp"],
      ["AF", st.af.value, t.af, "rel"],
      ["WTSD", st.wtsd.value === null ? null : st.wtsd.value * 100, t.wtsd, "pp"],
    ];
    for (const [name, v, target, mode] of rows) {
      if (v === null) {
        emit(`| ${p}(seat${s.seat}) | ${name} | n/a | ${target} | - | ❌ 无样本 |`);
        allPass = false;
        continue;
      }
      const pass = mode === "pp" ? Math.abs(v - target) <= PP : Math.abs(v - target) / target <= AF_REL;
      if (!pass) allPass = false;
      const diff = mode === "pp" ? `${(v - target >= 0 ? "+" : "") + (v - target).toFixed(1)}pp` : `${(((v - target) / target) * 100).toFixed(0)}%`;
      emit(`| ${p}(seat${s.seat}) | ${name} | ${v.toFixed(mode === "pp" ? 1 : 2)} | ${target} | ${diff} | ${pass ? "✅" : "❌"} |`);
    }
  }
  emit("");
  emit(allPass ? "**全部达标**" : "**存在未达标项**");

  if (args.out) writeFileSync(args.out, lines.join("\n") + "\n");
}

main();
