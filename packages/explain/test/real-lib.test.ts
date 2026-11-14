// 真解库 + 真 WASM 集成测试（T-28）：同一手牌从翻前 L1 → 翻牌 L2 → 转牌 L3，
// 每步 advise 后 explain() 都必须出完整视图，rangeStrategy 与 spot 一致。
import { describe, expect, it } from "vitest";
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
import { createNodeAdvisor } from "@pp/advisor";
import type { Advice } from "@pp/advisor";
import { explain, segsToText } from "../src/index";
import type { ChainStep } from "../src/types";

const SEAT_BTN = 0;
const SEAT_SB = 1;
const SEAT_BB = 2;

const fold: Action = { type: "fold" };
const check: Action = { type: "check" };
const call: Action = { type: "call" };
const raise = (to: number): Action => ({ type: "raise", to });

function makeTable(): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: 50, bigBlind: 100 });
  for (let i = 0; i < 6; i++) {
    s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack: 10_000 });
  }
  return s;
}

const DEAL_ORDER = [1, 2, 3, 4, 5, 0];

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

const play = (s: TableState, seat: number, a: Action) => applyAction(s, seat, a);
const obsOf = (s: TableState, seat: number): Observation => observe(s, seat);

/** BTN QsQh vs BB 9c9d；翻牌 AhKd2c，转 7s，河 4h。 */
function setup(): TableState {
  let s = startHand(makeTable(), seededRng(1), {
    deck: buildDeck(
      { [SEAT_BTN]: ["Qs", "Qh"], [SEAT_BB]: ["9c", "9d"] },
      ["Ah", "Kd", "2c", "7s", "4h"],
    ),
  });
  s = play(s, 3, fold);
  s = play(s, 4, fold);
  s = play(s, 5, fold);
  return s;
}

const adv = () =>
  createNodeAdvisor({
    limits: { solve: { turnMsBudget: 2000, stepBatchIters: 8 } },
  });

function hasCombo(rs: NonNullable<Advice["rangeStrategy"]>, c1: Card, c2: Card): boolean {
  return rs.hands.some((h) => h.combo === `${c1}${c2}` || h.combo === `${c2}${c1}`);
}

function numIds(chain: readonly ChainStep[]): string[] {
  const ids: string[] = [];
  for (const st of chain) {
    for (const s of st.text) if (s.t === "num") ids.push(s.id);
    if (st.detail?.kind === "text") {
      for (const s of st.detail.text) if (s.t === "num") ids.push(s.id);
    }
  }
  return ids;
}

function checkExplain(a: Advice, obs: Observation, layer: string) {
  const e = explain(a, obs);
  expect(e.headline.length).toBeGreaterThan(0);
  expect(e.freqBar.length).toBeGreaterThan(0);
  expect(e.source).toBe(layer);
  // 所有 num 段都能在 numbers 里解析；simple/pro 都能渲染
  for (const id of numIds(e.chain)) expect(e.numbers[id], `缺数字 ${id}`).toBeDefined();
  for (const st of e.chain) {
    expect(segsToText(st.text, e.numbers).length).toBeGreaterThan(0);
    expect(segsToText(st.text, e.numbers, "pro").length).toBeGreaterThan(0);
  }
  return e;
}

describe("真解库/WASM：一手牌三层全链路 explain", () => {
  it("L1 翻前 → L2 翻牌 → L3 转牌，rangeStrategy 与 explain 全通", { timeout: 60_000 }, async () => {
    const a = adv();
    let s = setup();

    // ── L1：BTN 第一个动作 ──
    const obsPf = obsOf(s, SEAT_BTN);
    const aPf = await a.advise(obsPf);
    expect(aPf.layer).toBe("L1");
    const ePf = checkExplain(aPf, obsPf, "L1");
    expect(ePf.reason).toContain("翻前表");
    expect(aPf.rangeStrategy).toBeDefined();
    const rsPf = aPf.rangeStrategy!;
    expect(hasCombo(rsPf, "Qs", "Qh")).toBe(true);
    const qqPf = rsPf.hands.find((h) => h.combo === "QsQh" || h.combo === "QhQs")!;
    expect(qqPf.freqs.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 5);
    expect(qqPf.evs).toBeNull(); // L1 无 EV
    // hero 手牌在 rangeStrategy 里的频率与 spot 一致（同一张表）
    expect(qqPf.freqs).toEqual(aPf.spot.actions.map((x) => x.freq));
    // spot 动作与 rangeStrategy 动作同一组、同一顺序
    expect(rsPf.actions).toEqual(aPf.spot.actions.map((x) => x.action));

    // ── 进入翻牌：BTN raise 250，SB fold，BB call，BB check ──
    s = play(s, SEAT_BTN, raise(250));
    s = play(s, SEAT_SB, fold);
    s = play(s, SEAT_BB, call);
    s = play(s, SEAT_BB, check);

    // ── L2：BTN 翻牌决策（srp-btn-vs-bb + AhKd2c 同构代表翻牌）──
    const obsF = obsOf(s, SEAT_BTN);
    const aF = await a.advise(obsF);
    expect(aF.layer).toBe("L2");
    const eF = checkExplain(aF, obsF, "L2");
    expect(aF.rangeStrategy).toBeDefined();
    const rsF = aF.rangeStrategy!;
    expect(rsF.actions).toEqual(aF.spot.actions.map((x) => x.action));
    expect(hasCombo(rsF, "Qs", "Qh")).toBe(true);
    const qqF = rsF.hands.find((h) => h.combo === "QsQh" || h.combo === "QhQs")!;
    expect(qqF.freqs.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 2);
    // hero 手牌在 rangeStrategy 里的频率与 spot 一致（同一节点同一行，映回花色后仍是它）
    expect(qqF.freqs).toEqual(aF.spot.actions.map((x) => x.freq));
    // L2 有逐组合 EV
    expect(rsF.hands.some((h) => h.evs !== null)).toBe(true);

    // ── 进入转牌：BTN check back → 7s → BB check ──
    s = play(s, SEAT_BTN, check);
    s = play(s, SEAT_BB, check);

    // ── L3：BTN 转牌决策（实时求解快照）──
    const obsT = obsOf(s, SEAT_BTN);
    const aT = await a.advise(obsT);
    expect(aT.layer).toBe("L3");
    checkExplain(aT, obsT, "L3");
    const rsT = aT.rangeStrategy;
    expect(rsT).toBeDefined();
    expect(rsT!.actions).toEqual(aT.spot.actions.map((x) => x.action));
    expect(hasCombo(rsT!, "Qs", "Qh")).toBe(true);
    const qqT = rsT!.hands.find((h) => h.combo === "QsQh" || h.combo === "QhQs")!;
    expect(qqT.freqs.reduce((x, y) => x + y, 0)).toBeCloseTo(1, 2);
    expect(qqT.freqs).toEqual(aT.spot.actions.map((x) => x.freq));
  });
});
