// T-31 返工 1：翻前未覆盖局面改走 L4 翻前规则（不再按最近主线表近似）。
// - 冷面对 3bet：72o → 弃牌；AA → 继续
// - 多人 5bet 战：QQ 不再加注（只允许 AA/KK）
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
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
import { createAdvisor } from "../src/index";
import type { AdvisorDeps } from "../src/types";

const SB = 50;
const BB = 100;
const STACK = 10_000;
const raise = (to: number): Action => ({ type: "raise", to });
const call: Action = { type: "call" };
const fold: Action = { type: "fold" };

// button=0 → SB=1 BB=2 UTG=3 HJ=4 CO=5 BTN=0
const DEAL_ORDER = [1, 2, 3, 4, 5, 0];

function makeTable(): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: SB, bigBlind: BB });
  for (let i = 0; i < 6; i++) s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack: STACK });
  return s;
}

function buildDeck(holes: Record<number, [Card, Card]>): Card[] {
  const used = new Set<Card>();
  const deck: (Card | null)[] = new Array(52).fill(null);
  for (const [seatStr, [c1, c2]] of Object.entries(holes)) {
    const j = DEAL_ORDER.indexOf(Number(seatStr));
    deck[j] = c1;
    deck[6 + j] = c2;
    used.add(c1);
    used.add(c2);
  }
  const rest = FULL_DECK.filter((c) => !used.has(c));
  let i = 0;
  for (let k = 0; k < deck.length; k++) if (deck[k] === null) deck[k] = rest[i++]!;
  return deck as Card[];
}

const deps: AdvisorDeps = { solver: null, limits: { equityIterations: 200 } };
const play = (s: TableState, seat: number, a: Action) => applyAction(s, seat, a);
const obsOf = (s: TableState, seat: number): Observation => observe(s, seat);

function freqOf(spot: { actions: { action: { kind: string }; freq: number }[] }, kind: string) {
  return spot.actions.filter((a) => a.action.kind === kind).reduce((x, a) => x + a.freq, 0);
}
const topKind = (spot: { actions: { action: { kind: string }; freq: number }[] }) =>
  [...spot.actions].sort((a, b) => b.freq - a.freq)[0]?.action.kind;

describe("翻前未覆盖 → L4 翻前规则（T-31 返工 1）", () => {
  it("冷面对 3bet：72o → 弃牌（走 pf-* 规则，标「翻前启发式」）", async () => {
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck({ 0: ["7h", "2d"] }),
    });
    s = play(s, 3, raise(250)); // UTG 开池
    s = play(s, 4, fold);
    s = play(s, 5, raise(800)); // CO 3bet
    // BTN(0) 冷面对 3bet，classifyPreflopSpot=null → L4
    const advice = await createAdvisor(deps).advise(obsOf(s, 0));
    expect(advice.layer).toBe("L4");
    expect(topKind(advice.spot)).toBe("fold");
    expect(freqOf(advice.spot, "fold")).toBe(1);
    expect(advice.approximations.join(" ")).toMatch(/翻前启发式|启发式/);
  });

  it("冷面对 3bet：AA → 继续（加注侧）", async () => {
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck({ 0: ["Ah", "As"] }),
    });
    s = play(s, 3, raise(250));
    s = play(s, 4, fold);
    s = play(s, 5, raise(800));
    const advice = await createAdvisor(deps).advise(obsOf(s, 0));
    expect(advice.layer).toBe("L4");
    expect(topKind(advice.spot)).not.toBe("fold");
    expect(freqOf(advice.spot, "raise") + freqOf(advice.spot, "allin")).toBeGreaterThan(0);
  });

  it("多人 5bet 战：QQ 不再加注（只能弃）；AA/KK 全下", async () => {
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck({ 1: ["Qh", "Qs"], 2: ["Kh", "Ks"] }),
    });
    s = play(s, 3, raise(250)); // UTG open
    s = play(s, 4, raise(800)); // HJ 3bet
    s = play(s, 5, raise(2000)); // CO 4bet
    s = play(s, 0, raise(5000)); // BTN 5bet
    // SB(1) 冷面对 5bet+ 拿 QQ
    const qq = await createAdvisor(deps).advise(obsOf(s, 1));
    expect(qq.layer).toBe("L4");
    expect(topKind(qq.spot)).toBe("fold");
    expect(freqOf(qq.spot, "raise") + freqOf(qq.spot, "allin")).toBe(0);
    // SB 弃牌后 BB(2) 拿 KK 同样局面 → 只全下不加注
    s = play(s, 1, fold);
    const kk = await createAdvisor(deps).advise(obsOf(s, 2));
    expect(kk.layer).toBe("L4");
    expect(topKind(kk.spot)).toBe("allin");
    expect(freqOf(kk.spot, "raise")).toBe(0);
    expect(kk.fallback).toBeUndefined();
  });

  afterEach(() => setLocale("zh"));

  it("仅命中 pf-base-fold 固定兜底时标 fallback=true 并附 ruleOfThumb（中/英）", async () => {
    // 7 人桌：positions 不可用，limp 表不命中，落入 pf-base-fold 80/15/5 兜底。
    let t = createTable({ maxSeats: 9, smallBlind: SB, bigBlind: BB });
    for (let i = 0; i < 7; i++) t = sitDown(t, i, { playerId: `p${i}`, name: `P${i}`, stack: STACK });
    let s = startHand(t, seededRng(2));
    s = play(s, 3, call);
    const obs = obsOf(s, 4);

    setLocale("en");
    const enAdvice = await createAdvisor(deps).advise(obs);
    expect(enAdvice.layer).toBe("L4");
    expect(enAdvice.fallback).toBe(true);
    expect(enAdvice.spot.fallback).toBe(true);
    expect(enAdvice.ruleOfThumb).toContain("solver library");
    expect(enAdvice.ruleOfThumb).not.toMatch(/[\u3400-\u9fff]/);
    expect(enAdvice.approximations.length).toBeGreaterThan(0);
    for (const a of enAdvice.approximations) {
      expect(a).not.toMatch(/[\u3400-\u9fff]/);
    }

    setLocale("zh");
    const zhAdvice = await createAdvisor(deps).advise(obs);
    expect(zhAdvice.fallback).toBe(true);
    expect(zhAdvice.ruleOfThumb).toContain("解库");
  });

  it("English locale: preflop heuristic advice approximations contain no CJK", async () => {
    setLocale("en");
    let s = startHand(makeTable(), seededRng(1), {
      deck: buildDeck({ 0: ["7h", "2d"] }),
    });
    s = play(s, 3, raise(250));
    s = play(s, 4, fold);
    s = play(s, 5, raise(800));
    const advice = await createAdvisor(deps).advise(obsOf(s, 0));
    expect(advice.layer).toBe("L4");
    expect(advice.approximations.length).toBeGreaterThan(0);
    for (const a of advice.approximations) {
      expect(a).not.toMatch(/[\u3400-\u9fff]/);
    }
  });
});
