// 盲测素材（PLAN 6.4.1 验收）：混桌对局里随机抽 20 手（每个风格角色约 5 手），
// 输出人能读的文本——只有公开动作和摊牌亮出的牌，不带角色名。
// 答案单独一个文件。用法：pnpm --filter @pp/bots blind-sample [--out 目录] [--hands N] [--seed S]
import { mkdirSync, writeFileSync } from "node:fs";
import { seededRng } from "@pp/evaluator";
import type { Action, Card, HandHistory, PublicEvent, SeatIndex, Street } from "@pp/engine";
import { positionOf } from "@pp/strategy";
import { createNoviceBot, createStyleBot, runHands, type Persona, type SeatSpec } from "../src/index";

const PERSONA_NAMES: Record<Persona, string> = {
  rock: "岩石（紧弱）",
  maniac: "疯子（松凶）",
  fish: "鱼（跟注站）",
  reg: "老手（紧凶）",
};

const POS_LABEL: Record<string, string> = {
  UTG: "UTG",
  HJ: "HJ",
  CO: "CO",
  BTN: "BTN",
  SB: "SB",
  BB: "BB",
};

const STREET_LABEL: Record<Street, string> = {
  preflop: "翻前",
  flop: "翻牌",
  turn: "转牌",
  river: "河牌",
};

/** 一手牌 → 公开视角文本（不含任何未亮出的底牌） */
function renderHand(h: HandHistory, target: SeatIndex): string {
  const start = h.events.find((e) => e.type === "hand-start");
  const active = start && start.type === "hand-start" ? start.seats.map((s) => s.seat) : [];
  const pos = (s: SeatIndex): string => {
    try {
      return POS_LABEL[positionOf(s, h.button, active)] ?? `Seat${s}`;
    } catch {
      return `Seat${s}`;
    }
  };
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
        lines.push(`${pos(e.seat)}(Seat${e.seat}) 下${e.kind === "sb" ? "小盲" : "大盲"} ${e.amount}`);
        break;
      case "board": {
        street = e.street;
        streetCommitted.clear();
        boardSoFar.push(...e.cards.filter((c) => !boardSoFar.includes(c)));
        lines.push(`── ${STREET_LABEL[e.street]}：${boardSoFar.join(" ")} ──`);
        break;
      }
      case "action": {
        const prev = streetCommitted.get(e.seat) ?? 0;
        streetCommitted.set(e.seat, e.committed);
        const who = `${pos(e.seat)}(Seat${e.seat})`;
        const a = e.action;
        let txt: string;
        if (a.type === "fold") txt = `${who} 弃牌`;
        else if (a.type === "check") txt = `${who} 过牌`;
        else if (a.type === "call") txt = `${who} 跟注 ${e.committed - prev}`;
        else txt = `${who} ${street === "preflop" ? "加注" : a.type === "bet" ? "下注" : "加注"}到 ${e.committed}${e.allIn ? "（全下）" : ""}`;
        lines.push(txt);
        break;
      }
      case "uncalled-return":
        lines.push(`${pos(e.seat)}(Seat${e.seat}) 收回未跟注部分 ${e.amount}`);
        break;
      case "showdown":
        lines.push(`${pos(e.seat)}(Seat${e.seat}) 亮出 ${e.cards.join(" ")}`);
        break;
      case "award":
        lines.push(`${pos(e.seat)}(Seat${e.seat}) 赢得 ${e.amount}`);
        break;
      case "hand-end":
        break;
    }
  }
  return `被测座位 = Seat${target}（${pos(target)}）\n` + lines.join("\n");
}

/** 这手牌里目标座位是否「有戏」：有翻后攻击动作 / 到摊牌 / 赢中大底池 */
function interesting(h: HandHistory, seat: SeatIndex): boolean {
  let aggro = 0;
  let showdown = false;
  let award = 0;
  for (const e of h.events) {
    if (e.type === "action" && e.seat === seat && e.street !== "preflop" && (e.action.type === "bet" || e.action.type === "raise")) aggro++;
    if (e.type === "showdown" && e.seat === seat) showdown = true;
    if (e.type === "award" && e.seat === seat) award += e.amount;
  }
  return aggro >= 1 || showdown || award >= 40 * h.config.bigBlind;
}

interface Args {
  out: string;
  hands: number;
  seed: number;
}

function parseArgs(): Args {
  const a: Args = {
    out: "/Users/jimmymacmini/workspace/sandbox/tasks/pixel-poker-tasks/logs/T-8-blind",
    hands: 30_000,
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

function main(): void {
  const args = parseArgs();
  const personas: (Persona | "novice")[] = ["rock", "maniac", "fish", "reg", "novice", "novice"];
  const seats: SeatSpec[] = personas.map((p, seat) => ({
    seat,
    bot:
      p === "novice"
        ? createNoviceBot({ name: `p${seat}` })
        : createStyleBot({ persona: p, difficulty: "normal", name: `p${seat}` }),
    stack: 1000,
  }));

  const rng = seededRng(args.seed);
  const candidates = new Map<SeatIndex, HandHistory[]>();
  for (const s of seats) candidates.set(s.seat, []);
  runHands({
    config: { maxSeats: 6, smallBlind: 5, bigBlind: 10 },
    seats,
    hands: args.hands,
    rng,
    onHand: (h) => {
      for (const s of seats) {
        const p = personas[s.seat]!;
        if (p === "novice") continue;
        if (h.holeCards[s.seat] && interesting(h, s.seat)) candidates.get(s.seat)!.push(h);
      }
    },
  });

  // 每个角色随机抽 5 手
  const picked: { h: HandHistory; seat: SeatIndex; persona: Persona }[] = [];
  for (const s of seats) {
    const p = personas[s.seat]!;
    if (p === "novice") continue;
    const pool = candidates.get(s.seat)!;
    const idx = new Set<number>();
    while (idx.size < Math.min(5, pool.length)) idx.add(Math.floor(rng.next() * pool.length));
    for (const i of idx) picked.push({ h: pool[i]!, seat: s.seat, persona: p });
  }
  // 打乱顺序
  for (let i = picked.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [picked[i], picked[j]] = [picked[j]!, picked[i]!];
  }

  const sampleLines: string[] = [];
  const answerLines: string[] = [];
  picked.forEach(({ h, seat, persona }, i) => {
    sampleLines.push(`========== 样本 ${i + 1}（牌局 #${h.id}） ==========`);
    sampleLines.push(renderHand(h, seat));
    sampleLines.push("");
    answerLines.push(`样本 ${i + 1}（牌局 #${h.id}，Seat${seat}）：${persona} — ${PERSONA_NAMES[persona]}`);
  });

  mkdirSync(args.out, { recursive: true });
  writeFileSync(`${args.out}/samples.txt`, sampleLines.join("\n") + "\n");
  writeFileSync(`${args.out}/answers.txt`, answerLines.join("\n") + "\n");
  console.log(`抽到 ${picked.length} 手，写入 ${args.out}/samples.txt 和 answers.txt`);
  for (const s of seats) {
    const p = personas[s.seat]!;
    if (p !== "novice") console.log(`  ${p}: 候选 ${candidates.get(s.seat)!.length} 手`);
  }
}

main();
