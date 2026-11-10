// 盲测素材（PLAN 6.4.1 验收）：混桌对局里随机抽 20 手（每个风格角色 5 手），
// 输出人能读的文本——只有公开动作和摊牌亮出的牌，不带角色名和 Seat 编号（防泄露）。
// 生成时同样每 1000 手轮换座位。答案单独一个文件，含角色和一句判断依据。
// 用法：pnpm --filter @pp/bots blind-sample [--out 目录] [--hands N] [--seed S]
import { mkdirSync, writeFileSync } from "node:fs";
import { seededRng } from "@pp/evaluator";
import type { Card, HandHistory, SeatIndex, Street } from "@pp/engine";
import { positionOf } from "@pp/strategy";
import { createNoviceBot, createStyleBot, runHands, type Bot, type Persona, type SeatSpec } from "../src/index";

const PERSONA_NAMES: Record<Persona, string> = {
  rock: "岩石（紧弱）",
  maniac: "疯子（松凶）",
  fish: "鱼（跟注站）",
  reg: "老手（紧凶）",
};

const STREET_LABEL: Record<Street, string> = {
  preflop: "翻前",
  flop: "翻牌",
  turn: "转牌",
  river: "河牌",
};

const SUIT: Record<string, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };

/** "As" → "A♠" */
function pretty(c: Card): string {
  return `${c[0]}${SUIT[c[1]!] ?? c[1]}`;
}

/** 被测玩家的主动决定数：翻前加注 / 跟注加注（limp 不算）；翻后下注/加注/面对下注的跟注或弃牌 */
function activeDecisions(h: HandHistory, seat: SeatIndex): number {
  let n = 0;
  let street: Street = "preflop";
  let preflopRaises = 0;
  const streetBet = new Map<SeatIndex, number>();
  let maxBet = 0;
  for (const e of h.events) {
    if (e.type === "post-blind") {
      streetBet.set(e.seat, e.amount);
      if (e.amount > maxBet) maxBet = e.amount;
    } else if (e.type === "board") {
      street = e.street;
      streetBet.clear();
      maxBet = 0;
    } else if (e.type === "action") {
      const facing = maxBet > (streetBet.get(e.seat) ?? 0);
      const a = e.action;
      if (e.seat === seat) {
        if (street === "preflop") {
          if (a.type === "raise" || (a.type === "call" && preflopRaises > 0)) n++;
        } else {
          if (a.type === "bet" || a.type === "raise" || ((a.type === "call" || a.type === "fold") && facing)) n++;
        }
      }
      streetBet.set(e.seat, e.committed);
      if (a.type === "bet" || a.type === "raise") {
        if (street === "preflop") preflopRaises++;
        if (e.committed > maxBet) maxBet = e.committed;
      }
    }
  }
  return n;
}

/** 一手牌 → 公开视角文本：只有位置名，被测者标 ★，牌用花色符号 */
function renderHand(h: HandHistory, target: SeatIndex): string {
  const start = h.events.find((e) => e.type === "hand-start");
  const active = start && start.type === "hand-start" ? start.seats.map((s) => s.seat) : [];
  const pos = (s: SeatIndex): string => {
    try {
      return positionOf(s, h.button, active);
    } catch {
      return "??";
    }
  };
  const who = (s: SeatIndex): string => (s === target ? `★被测玩家（${pos(s)}）` : pos(s));

  const lines: string[] = [];
  lines.push(`盲注 ${h.config.smallBlind}/${h.config.bigBlind}，按钮位 ${pos(h.button)}`);
  const streetCommitted = new Map<SeatIndex, number>();
  let street: Street = "preflop";
  const boardSoFar: Card[] = [];
  for (const e of h.events) {
    switch (e.type) {
      case "hand-start":
        break;
      case "post-blind":
        streetCommitted.set(e.seat, e.amount);
        lines.push(`${who(e.seat)} 下${e.kind === "sb" ? "小盲" : "大盲"} ${e.amount}`);
        break;
      case "board": {
        street = e.street;
        streetCommitted.clear();
        boardSoFar.push(...e.cards.filter((c) => !boardSoFar.includes(c)));
        lines.push(`── ${STREET_LABEL[e.street]}：${boardSoFar.map(pretty).join(" ")} ──`);
        break;
      }
      case "action": {
        const prev = streetCommitted.get(e.seat) ?? 0;
        streetCommitted.set(e.seat, e.committed);
        const a = e.action;
        let txt: string;
        if (a.type === "fold") txt = `${who(e.seat)} 弃牌`;
        else if (a.type === "check") txt = `${who(e.seat)} 过牌`;
        else if (a.type === "call") txt = `${who(e.seat)} 跟注 ${e.committed - prev}`;
        else txt = `${who(e.seat)} ${street === "preflop" ? "加注" : a.type === "bet" ? "下注" : "加注"}到 ${e.committed}${e.allIn ? "（全下）" : ""}`;
        lines.push(txt);
        break;
      }
      case "uncalled-return":
        lines.push(`${who(e.seat)} 收回未跟注部分 ${e.amount}`);
        break;
      case "showdown":
        lines.push(`${who(e.seat)} 亮出 ${e.cards.map(pretty).join(" ")}`);
        break;
      case "award":
        lines.push(`${who(e.seat)} 赢得 ${e.amount}`);
        break;
      case "hand-end":
        break;
    }
  }
  return lines.join("\n");
}

/** 答案用的一句话判断依据：从这手牌里被测者的行为特征生成 */
function rationale(h: HandHistory, seat: SeatIndex, persona: Persona): string {
  let betsRaises = 0;
  let calls = 0;
  let preflopFoldOnly = true;
  let riverAgg = 0;
  let showdown = false;
  let biggestRatio = 0;
  const streetCommitted = new Map<SeatIndex, number>();
  let pot = 0;
  for (const e of h.events) {
    if (e.type === "board") {
      streetCommitted.clear();
    } else if (e.type === "post-blind") {
      streetCommitted.set(e.seat, e.amount);
      pot += e.amount;
    } else if (e.type === "action") {
      const prev = streetCommitted.get(e.seat) ?? 0;
      streetCommitted.set(e.seat, e.committed);
      pot += Math.max(0, e.committed - prev);
      if (e.seat === seat) {
        const a = e.action;
        if (a.type === "bet" || a.type === "raise") {
          betsRaises++;
          preflopFoldOnly = false;
          if (e.street === "river") riverAgg++;
          const inc = e.committed - prev;
          if (pot > 0) biggestRatio = Math.max(biggestRatio, inc / pot);
        } else if (a.type === "call") {
          calls++;
          preflopFoldOnly = false;
        } else if (a.type === "fold" && e.street !== "preflop") {
          preflopFoldOnly = false;
        }
      }
    } else if (e.type === "showdown" && e.seat === seat) {
      showdown = true;
    }
  }

  const feats: string[] = [];
  if (biggestRatio >= 1.1) feats.push("超池大注");
  if (betsRaises > 0) feats.push(`${betsRaises} 次下注/加注`);
  if (calls > 0) feats.push(`${calls} 次跟注`);
  if (riverAgg > 0) feats.push("河牌仍主动进攻");
  if (preflopFoldOnly) feats.push("翻前弃牌后未再参与");
  if (showdown) feats.push("打到摊牌");
  const what = feats.length > 0 ? feats.join("、") : "一路被动过牌到底";
  return `${PERSONA_NAMES[persona]} — ${what}`;
}

interface Args {
  out: string;
  hands: number;
  seed: number;
}

function parseArgs(): Args {
  const a: Args = {
    out: "/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/logs/T-8-blind",
    hands: 40_000,
    seed: 555,
  };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") a.out = argv[++i]!;
    else if (argv[i] === "--hands") a.hands = Number(argv[++i]);
    else if (argv[i] === "--seed") a.seed = Number(argv[++i]);
  }
  return a;
}

interface Cand {
  h: HandHistory;
  seat: SeatIndex;
}

function main(): void {
  const args = parseArgs();
  const personas: (Persona | "novice")[] = ["rock", "maniac", "fish", "reg", "novice", "novice"];
  const bots: Bot[] = personas.map((p, i) =>
    p === "novice"
      ? createNoviceBot({ name: `n${i}` })
      : createStyleBot({ persona: p, difficulty: "normal", name: `p${i}` }),
  );

  const rng = seededRng(args.seed);
  const candidates = new Map<number, Cand[]>();
  for (let i = 0; i < personas.length; i++) candidates.set(i, []);

  // 与校准一致：每 1000 手轮换座位，角色不绑定固定 Seat
  let played = 0;
  while (played < args.hands) {
    const n = Math.min(1000, args.hands - played);
    const perm = Array.from({ length: 6 }, (_, i) => i);
    for (let i = perm.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      [perm[i], perm[j]] = [perm[j]!, perm[i]!];
    }
    const seatToIdx = new Map<SeatIndex, number>();
    const seats: SeatSpec[] = personas.map((_, i) => {
      const seat = perm[i]!;
      seatToIdx.set(seat, i);
      return { seat, bot: bots[i]!, stack: 1000 };
    });
    runHands({
      config: { maxSeats: 6, smallBlind: 5, bigBlind: 10 },
      seats,
      hands: n,
      rng,
      onHand: (h) => {
        for (const [seat, idx] of seatToIdx) {
          if (personas[idx] === "novice") continue;
          // 被测者至少 2 个主动决定：这手牌里能看出他的打法
          if (h.holeCards[seat] && activeDecisions(h, seat) >= 2) {
            candidates.get(idx)!.push({ h, seat });
          }
        }
      },
    });
    played += n;
  }

  // 每个角色随机抽 5 手
  const picked: { h: HandHistory; seat: SeatIndex; persona: Persona }[] = [];
  for (const [idx, pool] of candidates) {
    const p = personas[idx]!;
    if (p === "novice") continue;
    const idxs = new Set<number>();
    while (idxs.size < Math.min(5, pool.length)) idxs.add(Math.floor(rng.next() * pool.length));
    for (const i of idxs) picked.push({ h: pool[i]!.h, seat: pool[i]!.seat, persona: p });
  }
  // 洗牌
  for (let i = picked.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [picked[i], picked[j]] = [picked[j]!, picked[i]!];
  }

  const sampleLines: string[] = [];
  const answerLines: string[] = [];
  picked.forEach(({ h, seat, persona }, i) => {
    sampleLines.push(`========== 样本 ${i + 1} ==========`);
    sampleLines.push(renderHand(h, seat));
    sampleLines.push("");
    answerLines.push(`样本 ${i + 1}：${rationale(h, seat, persona)}`);
  });

  mkdirSync(args.out, { recursive: true });
  writeFileSync(`${args.out}/samples.txt`, sampleLines.join("\n") + "\n");
  writeFileSync(`${args.out}/answers.txt`, answerLines.join("\n") + "\n");
  console.log(`抽到 ${picked.length} 手，写入 ${args.out}/samples.txt 和 answers.txt`);
  for (const [idx, pool] of candidates) {
    const p = personas[idx]!;
    if (p !== "novice") console.log(`  ${p}: 候选 ${pool.length} 手`);
  }
}

main();
