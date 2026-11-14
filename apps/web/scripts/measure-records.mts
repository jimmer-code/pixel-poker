// 测量真实 HandRecord 的体积（T-30 返工 1 第 4 条）：用真实 Node advisor 打 N 手，
// 按 T-29 的写法记录每个 hero 决策点，打印每手平均体积与 50 手估算。
// 用法：pnpm --filter web exec tsx scripts/measure-records.mts [hands]
import { parseCards, seededRng, type Card } from "@pp/evaluator";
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
import { createNodeAdvisor, type Advisor } from "@pp/advisor";
import { createNoviceBot, type Bot } from "@pp/bots";
import { compressRecord, expandRecord, type DecisionRecord, type HandRecord } from "../src/review/record";

const BB = 100;
const STACK = 100 * BB;
const HERO = 2;

const REST = parseCards(
  "As Ks Qs Js Ts 9s 8s 7s 6s 5s 4s 3s 2s Ad Kd Qd Jd Td 9d 8d 7d 6d 5d 4d 3d 2d " +
    "Ac Kc Qc Jc Tc 9c 8c 7c 6c 5c 4c 3c 2c Ah Kh Qh Jh Th 9h 8h 7h 6h 5h 4h 3h 2h",
);

function deckOf(seed: number): Card[] {
  // 固定一副合法牌堆（洗牌用固定种子，保证可复现）。
  const rng = seededRng(seed);
  const cards = [...new Set(REST)];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}

async function playOne(advisor: Advisor, seed: number): Promise<HandRecord | null> {
  const rng = seededRng(seed);
  let table = createTable({ maxSeats: 6, smallBlind: BB / 2, bigBlind: BB });
  for (const seat of [0, 1, 2, 3, 4, 5]) {
    table = sitDown(table, seat, { playerId: `p${seat}`, name: `S${seat}`, stack: STACK });
  }
  table = startHand(table, rng, { deck: deckOf(seed) });
  const bots = new Map<SeatIndex, Bot>();
  for (const s of table.seats) if (s && s.seat !== HERO) bots.set(s.seat, createNoviceBot());

  const decisions: DecisionRecord[] = [];
  for (let guard = 0; guard < 200; guard++) {
    const h = table.hand!;
    if (h.finished || h.toAct === null) break;
    const seat = h.toAct;
    if (seat === HERO) {
      const obs = observe(table, seat);
      const legal = legalActions(table)!;
      let advice = null;
      try {
        advice = await advisor.advise(obs, seat);
      } catch {
        advice = null;
      }
      const action: Action = legal.callAmount > 0 ? { type: "call" } : { type: "check" };
      decisions.push({ obs, advice, action });
      table = applyAction(table, seat, action);
    } else {
      table = applyAction(table, seat, bots.get(seat)!.decide(observe(table, seat), rng).action);
    }
  }
  const h = table.hand!;
  if (!h.finished) return null;
  return { v: 1, savedAt: Date.now(), heroSeat: HERO, history: handHistory(table), decisions };
}

const n = Number(process.argv[2] ?? 10);
const advisor = createNodeAdvisor();
const records: HandRecord[] = [];
for (let i = 0; i < n; i++) {
  const rec = await playOne(advisor, 1000 + i * 37);
  if (rec) records.push(rec);
}
const raw = records.map((r) => JSON.stringify(r).length);
const compact = records.map((r) => JSON.stringify(compressRecord(r)).length);
const avgRaw = raw.reduce((a, b) => a + b, 0) / raw.length;
const avgCompact = compact.reduce((a, b) => a + b, 0) / compact.length;
console.log(`手数 ${records.length}`);
console.log(`原始：平均 ${(avgRaw / 1024).toFixed(0)} KB/手，50 手 ${((avgRaw * 50) / 1024 / 1024).toFixed(2)} MB`);
console.log(`压缩：平均 ${(avgCompact / 1024).toFixed(0)} KB/手，50 手 ${((avgCompact * 50) / 1024 / 1024).toFixed(2)} MB`);
console.log(`压缩比 ${(avgCompact / avgRaw).toFixed(2)}`);
// 往返校验
let maxErr = 0;
for (const r of records) {
  const back = expandRecord(JSON.parse(JSON.stringify(compressRecord(r))));
  for (let i = 0; i < r.decisions.length; i++) {
    const a = r.decisions[i]!;
    const b = back.decisions[i]!;
    const rsA = a.advice?.rangeStrategy;
    const rsB = b.advice?.rangeStrategy;
    if (!rsA || !rsB) continue;
    for (let k = 0; k < rsA.hands.length; k++) {
      for (let j = 0; j < rsA.hands[k]!.freqs.length; j++) {
        maxErr = Math.max(maxErr, Math.abs(rsA.hands[k]!.freqs[j]! - rsB.hands[k]!.freqs[j]!));
      }
    }
  }
}
console.log(`往返最大频率误差 ${maxErr.toExponential(2)}`);
