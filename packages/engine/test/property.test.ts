// 属性测试（fast-check）+ 200 手连续自打。
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { FULL_DECK, seededRng, type Rng } from "@pp/evaluator";
import {
  applyAction,
  createTable,
  handHistory,
  legalActions,
  observe,
  sitDown,
  standUp,
  startHand,
  type TableState,
} from "../src/index";
import { autoPlay, makeConfig, randomAction, sit } from "./helpers";

function totalCommitted(s: TableState): number {
  const stacks = s.seats.reduce((a, x) => a + (x?.stack ?? 0), 0);
  const h = s.hand;
  if (!h) return stacks;
  return stacks + h.pot + h.streetBet.reduce((a, b) => a + b, 0);
}

function deepFreeze(x: unknown): void {
  if (x && typeof x === "object") {
    for (const v of Object.values(x)) deepFreeze(v);
    Object.freeze(x);
  }
}

/** observe 序列化审计：不含他人未亮底牌、不含未发出的牌 */
function auditObservations(s: TableState): void {
  const h = s.hand;
  if (!h) return;
  const hh = handHistory(s);
  const shown = new Set<string>();
  for (const e of h.events) {
    if (e.type === "showdown") for (const c of e.cards) shown.add(c);
  }
  const boardCards = new Set<string>(h.board.map(String));
  const holeCardsOf = (seat: number) => hh.holeCards[seat] ?? [];
  const allHoleCards = new Set<string>();
  for (const seat of Object.keys(hh.holeCards).map(Number)) {
    for (const c of holeCardsOf(seat)) allHoleCards.add(c);
  }
  for (let seat = 0; seat < s.config.maxSeats; seat++) {
    if (!s.seats[seat]) continue;
    const obs = observe(s, seat);
    const json = JSON.stringify(obs);
    // 未发出的牌（不在任何底牌里、不在公共牌里）绝不出现
    for (const c of FULL_DECK) {
      const cs = String(c);
      if (!allHoleCards.has(cs) && !boardCards.has(cs)) {
        expect(json, `seat ${seat} leaks undealt card ${cs}`).not.toContain(`"${cs}"`);
      }
    }
    // 其他座位未亮出的底牌不出现
    for (const other of Object.keys(hh.holeCards).map(Number)) {
      if (other === seat) continue;
      for (const c of holeCardsOf(other)) {
        if (!shown.has(c)) {
          expect(json, `seat ${seat} leaks hole card ${c} of seat ${other}`).not.toContain(`"${c}"`);
        }
      }
    }
    // legal 只在轮到该座位时非空
    expect(obs.legal !== null).toBe(obs.toAct === seat && !h.finished);
  }
}

/** 手结束后给短码玩家补码（现金桌重购），保证对局能继续 */
function rebuy(s: TableState, rng: Rng): TableState {
  let out = s;
  for (let seat = 0; seat < out.config.maxSeats; seat++) {
    const st = out.seats[seat];
    if (st && st.stack < out.config.bigBlind) {
      out = standUp(out, seat);
      out = sitDown(out, seat, {
        playerId: st.playerId,
        name: st.name,
        stack: 100 + Math.floor(rng.next() * 900),
      });
    }
  }
  return out;
}

const handArb = fc.record({
  seed: fc.integer({ min: 0, max: 0x7fffffff }),
  players: fc.integer({ min: 2, max: 9 }),
  stack: fc.integer({ min: 50, max: 5000 }),
  sb: fc.integer({ min: 1, max: 10 }),
  hands: fc.integer({ min: 1, max: 4 }),
});

describe("属性：随机对局", () => {
  it("随机 2–9 人随机筹码打完整手：筹码守恒、状态不可变、observe 不泄露", () => {
    fc.assert(
      fc.property(handArb, ({ seed, players, stack, sb, hands }) => {
        const rng = seededRng(seed);
        const bb = sb * 2;
        let s = createTable(makeConfig({ maxSeats: 9, smallBlind: sb, bigBlind: bb }));
        // 用种子随机选 players 个不重复座位
        const seatPool = [0, 1, 2, 3, 4, 5, 6, 7, 8];
        for (let i = seatPool.length - 1; i > 0; i--) {
          const j = Math.floor(rng.next() * (i + 1));
          [seatPool[i], seatPool[j]] = [seatPool[j]!, seatPool[i]!];
        }
        for (const seat of seatPool.slice(0, players)) {
          const st = stack + Math.floor(rng.next() * 500);
          s = sitDown(s, seat, { playerId: `p${seat}`, name: `p${seat}`, stack: st });
        }
        for (let hi = 0; hi < hands; hi++) {
          s = rebuy(s, rng);
          s = startHand(s, rng);
          const handChips = totalCommitted(s);
          let guard = 0;
          while (s.hand && !s.hand.finished && guard++ < 500) {
            const la = legalActions(s)!;
            const snap = JSON.stringify(s);
            deepFreeze(s); // 若实现误改输入会直接抛错
            s = applyAction(s, la.seat, randomAction(la, rng));
            expect(JSON.stringify(s)).not.toBe(snap);
            expect(totalCommitted(s)).toBe(handChips);
            if (guard % 3 === 0) auditObservations(s);
          }
          expect(s.hand!.finished).toBe(true);
          expect(totalCommitted(s)).toBe(handChips);
          auditObservations(s);
        }
      }),
      { numRuns: 60 },
    );
  });

  it("observe 审计覆盖整手每一步", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0x7fffffff }),
        fc.integer({ min: 2, max: 6 }),
        (seed, players) => {
          const rng = seededRng(seed);
          let s = createTable(makeConfig({ maxSeats: 6 }));
          for (let i = 0; i < players; i++) s = sit(s, i, 100 + Math.floor(rng.next() * 900));
          s = startHand(s, rng);
          let guard = 0;
          while (s.hand && !s.hand.finished && guard++ < 300) {
            auditObservations(s);
            const la = legalActions(s)!;
            s = applyAction(s, la.seat, randomAction(la, rng));
          }
          auditObservations(s);
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe("200 手连续自打", () => {
  it("随机合法动作打完 200 手不报错且筹码守恒", () => {
    const rng = seededRng(20261110);
    let s = createTable(makeConfig({ maxSeats: 6, smallBlind: 5, bigBlind: 10 }));
    for (let i = 0; i < 6; i++) s = sit(s, i, 500 + i * 137);
    for (let i = 0; i < 200; i++) {
      s = rebuy(s, rng);
      s = startHand(s, rng);
      const chips = totalCommitted(s);
      s = autoPlay(s, rng);
      expect(s.hand!.finished).toBe(true);
      expect(totalCommitted(s)).toBe(chips);
      if (i % 25 === 0) auditObservations(s);
    }
  });
});
