import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { Advice } from "@pp/advisor";
import type { SpotStrategy } from "@pp/coach";
import type { Observation, PublicEvent } from "@pp/engine";
import type { Card, WeightedCombo } from "@pp/evaluator";
import { setLocale } from "@pp/i18n";
import { explain, explainDecision, registerExplainData, segsToText } from "../src/index";
import { naturalFreq, numberDisplay, renderSegs } from "../src/display";
import { bePhrase, madeHandText } from "../src/handtext";
import type { NumberRef } from "../src/types";

const CJK = /[\u3400-\u9fff\uff0c\u3002\uff1b\uff1a\u3001\u300c\u300d]/;
const ORIGINAL_TEMPLATES_YAML = readFileSync(
  new URL("../../../data/coach/explain.zh.yaml", import.meta.url),
  "utf8",
);

// Stub English templates only for testing TS-produced assembly end-to-end before I5 adds explain.en.yaml.
const EN_TEMPLATES_STUB = `
templates:
  fb.pot: "Villain {s:betVerb} {n:bet} into {n:pot}."
  fb.call: "Call {n:call} to win {n:potTotal}."
  fb.odds: "Risk {n:call} for {n:potTotal}, break-even at {n:need} ({t:odds.pot-odds|pot odds})."
  fb.outs: "You have {n:outs} outs: {s:outsSummary}, {n:outsEq} to hit."
  fb.outsDirty: "You have {n:outs} outs: {s:outsSummary}, {n:outsEq} to hit ({n:dirtyCount} dirty: {s:dirtyCards})."
  fb.equity: "Range equity: {n:eqRange}."
  fb.verdictCall: "{n:eqV} > {n:needS}, profitable call."
  fb.verdictFold: "{n:eqV} < {n:needS}, fold."
  fb.raise: "Raising adds fold equity."
  pa.pot: "Pot {n:pot}, {s:prelude}your turn."
  pa.rangeAdv: "Strong share: you {n:advHero} vs villain {n:advVillain}."
  pa.rangeAdvNut: "Strong share: you {n:advHero} vs villain {n:advVillain} (nuts {n:advNutsHero} vs {n:advNutsVillain})."
  pa.rangeSlight: "Slight edge: you {n:advHero} vs villain {n:advVillain}."
  pa.rangeEven: "Even ranges: you {n:advHero} vs villain {n:advVillain}."
  pa.rangeEvenNut: "Even strong share, nuts {n:advNutsHero} vs {n:advNutsVillain}."
  pa.rangeVSlight: "Slight deficit: you {n:advHero} vs villain {n:advVillain}."
  pa.rangeVAdv: "Villain advantage: {n:advVillain} vs {n:advHero}."
  pa.hero: "Your hand {s:handDesc}, equity {n:eqRange}."
  pa.heroNoEq: "Your hand {s:handDesc}."
  pa.evBet: "{s:betLabel} beats {s:checkLabel} by {n:evDiff}."
  pa.evBetPro: "{s:betLabel} EV {n:evBet} vs {s:checkLabel} EV {n:evCheck} (diff {n:evDiff})."
  pa.evCheck: "{s:checkLabel} beats {s:betLabel} by {n:evDiff}."
  pa.evCheckPro: "{s:checkLabel} EV {n:evCheck} vs {s:betLabel} EV {n:evBet} (diff {n:evDiff})."
  pa.evClose: "{s:betLabel} and {s:checkLabel} are close ({n:evDiff})."
  pa.evClosePro: "{s:betLabel} EV {n:evBet} and {s:checkLabel} EV {n:evCheck} are close ({n:evDiff})."
  pa.bluff: "Bluff needs {n:alpha} folds."
  pa.freqOnly: "Strategy is {n:topFreq} {s:topLabel}."
  pa.noEv: "Frequencies only, no per-action EV."
  pf.pos: "You are in {s:pos}, {s:situation}."
  pf.table.pure: "Chart {s:tableTitle}: {n:freqTop} {s:topLabel}."
  pf.table.mixed: "Chart {s:tableTitle}: {n:freqTop} {s:topLabel}, {n:freqSecond} {s:secondLabel}."
  pf.note: "Preflop charts give frequencies only."
  l4.note: "Heuristic approximation ({s:why}), no solver numbers."
  l4.freq: "Heuristic leans {s:top}."
  r.l4.limp: "Heuristic: {s:pos}, {n:limpers} limpers -- {s:why}."
  cf.noDraw: "Without {s:drawLabel} ({n:cfOuts} outs), {n:cfEq} < {n:needS}, fold."
  cf.biggerBet: "If bet exceeds {n:cfBet}, calling loses EV."
  cf.noFoldEquity: "If villain never folds, lose {n:cfBetEvLoss}."
  cf.noFoldEquityPro: "If villain never folds, EV is {n:cfBetEv}."
  cf.weakerDraw: "With {n:cfOuts} outs ({n:cfEq} < {n:needS}), fold."
  pf.variant: "For {s:rankText}, {s:otherClass} is {s:otherDesc}."
  r.fb.outsCall: "{n:outs} outs beat required odds."
  r.fb.outsFold: "Drawing equity {n:outsEq} below {n:need}."
  r.fb.equityCall: "Equity {n:eqRange} beats {n:need}."
  r.fb.foldShort: "Equity {n:eqRange} below {n:need}."
  r.pa.rangeAdv: "Range advantage, bet."
  r.pa.rangeAdvCheck: "Range advantage, yet check gains {n:evDiff}."
  r.pa.ev: "{s:betLabel} beats {s:checkLabel} by {n:evDiff}."
  r.pa.evCheck: "{s:checkLabel} beats {s:betLabel} by {n:evDiff}."
  r.pa.evClose: "{s:betLabel} and {s:checkLabel} are close."
  r.pa.freq: "Mostly {s:top}."
  r.pf.table: "In {s:pos}, {n:freqTop} {s:topLabel}."
  r.l4.approx: "Heuristic: {s:why}."
  hl.topOnly: "Mostly {s:top}."
  hl.topSecond: "Mostly {s:top}, {s:second}."
  hl.even: "Mix {s:top} and {s:second}."
  hl.noFoldTail: ", never fold"
  dr.grade.best: "Best play, loss {n:evLossPotPct} ({n:evLossBb})."
  dr.grade.mixed: "Mixed spot, {s:action} is {n:freqHero}."
  dr.grade.ok: "Loss {n:evLossPotPct} ({n:evLossBb}), prefer {s:best}."
  dr.grade.mistake: "Loss {n:evLossPotPct} ({n:evLossBb}), prefer {s:best}."
  dr.grade.blunder: "Blunder, loss {n:evLossPotPct} ({n:evLossBb}), should {s:best}."
  dr.grade.offTree: "Off-tree all-in, ungraded."
  dr.l1.best: "Standard {s:action} ({n:freqHero})."
  dr.l1.mixed: "Mixed {s:action} ({n:freqHero})."
  dr.l1.low: "Low freq {s:action} ({n:freqHero}), prefer {s:best}."
  dr.l1.zero: "Never {s:action} ({n:freqHero}), prefer {s:best}."
  dr.nc.best: "Not converged, {s:action} ({n:freqHero})."
  dr.nc.mixed: "Not converged, mixed {s:action} ({n:freqHero})."
  dr.nc.low: "Not converged, {s:action} ({n:freqHero}), prefer {s:best}."
  dr.nc.zero: "Not converged, never {s:action} ({n:freqHero}), prefer {s:best}."
  dr.l4.best: "Heuristic {s:action} ({n:freqHero})."
  dr.l4.mixed: "Heuristic mixed {s:action} ({n:freqHero})."
  dr.l4.low: "Heuristic low freq {s:action} ({n:freqHero}), prefer {s:best}."
  dr.l4.zero: "Heuristic never {s:action} ({n:freqHero}), prefer {s:best}."
  dr.l4.fallback: "Fallback spot, ungraded."
phrases:
  street:
    preflop: preflop
    flop: flop
    turn: turn
    river: river
  situation:
    rfi: "first to act"
    vs-rfi: "facing an open raise"
    vs-3bet: "facing a 3-bet"
    vs-4bet: "facing a 4-bet"
    vs-5bet: "facing a 5-bet"
  aux:
    occasionally: occasionally
  limpWhy:
    iso: "iso-raise"
    call: "overlimp"
    fold: "fold"
    check: "check"
  position:
    UTG: UTG
    HJ: HJ
    CO: CO
    BTN: BTN
    SB: SB
    BB: BB
  suit:
    c: clubs
    d: diamonds
    h: hearts
    s: spades
  category:
    high-card: high card
    pair: pair
    two-pair: two pair
    trips: trips
    straight: straight
    flush: flush
    full-house: full house
    quads: quads
    straight-flush: straight flush
  tier:
    nuts: nuts
    strong: strong
    medium: medium
    draw: draw
    air: air
  drawGroup:
    flush: flush draw
    straight: straight draw
    straight-flush: straight flush draw
    full-house: full house draw
    quads: quads draw
    trips: trips draw
    two-pair: two pair draw
`;

const seat = (s: number, stack: number, committed = 0): Observation["seats"][number] => ({
  seat: s,
  playerId: `p${s}`,
  name: `P${s}`,
  stack,
  committedThisStreet: committed,
  folded: false,
  allIn: false,
  inHand: true,
});

function baseObs(partial: Partial<Observation>): Observation {
  return {
    handId: 1,
    seat: 0,
    holeCards: ["Kd", "8d"],
    board: ["Td", "9d", "6h", "Qc"],
    street: "turn",
    button: 0,
    smallBlind: 50,
    bigBlind: 100,
    seats: [seat(0, 1550), seat(1, 1400, 150)],
    pot: 350,
    toAct: 0,
    legal: { seat: 0, canFold: true, canCheck: false, callAmount: 150, betRange: { kind: "raise", min: 450, max: 1700 } },
    events: [
      { type: "board", street: "flop", cards: ["Td", "9d", "6h"] },
      { type: "board", street: "turn", cards: ["Qc"] },
      { type: "action", seat: 1, street: "turn", action: { type: "bet", to: 150 }, committed: 150, allIn: false },
    ] as PublicEvent[],
    ...partial,
  };
}

function adviceOf(partial: Partial<Advice> & { spot?: SpotStrategy }): Advice {
  const { spot, ...rest } = partial;
  return {
    spot: spot ?? {
      source: "L3",
      approximate: false,
      approximations: [],
      actions: [
        { action: { kind: "fold" }, freq: 0, ev: 0 },
        { action: { kind: "call" }, freq: 0.94315, ev: 151.022 },
        { action: { kind: "raise", to: 450 }, freq: 0.05685, ev: 151.519 },
      ],
      pot: 350,
      bigBlind: 100,
    },
    layer: "L3",
    approx: false,
    approximations: [],
    offGtoLine: false,
    ranges: {},
    timing: { totalMs: 0, solveMs: 0 },
    ...rest,
  };
}

function assertNoCjkInNumbers(numbers: Record<string, NumberRef>): void {
  for (const [id, n] of Object.entries(numbers)) {
    expect(n.display.simple, `num ${id} simple`).not.toMatch(CJK);
    expect(n.display.pro, `num ${id} pro`).not.toMatch(CJK);
    expect(n.source, `num ${id} source`).not.toMatch(CJK);
    if (n.formula) expect(n.formula, `num ${id} formula`).not.toMatch(CJK);
    if (n.substituted) expect(n.substituted, `num ${id} substituted`).not.toMatch(CJK);
  }
}

afterEach(() => {
  setLocale("zh");
  registerExplainData("templates", ORIGINAL_TEMPLATES_YAML);
});

describe("packages/explain English i18n", () => {
  it("display helpers emit natural English with no CJK", () => {
    setLocale("en");
    expect(naturalFreq(0, 10)).toBe("0 times");
    expect(naturalFreq(0.004, 100)).toBe("less than 1 in 100");
    expect(naturalFreq(0.004, 100, true)).toBe("<1");
    expect(naturalFreq(0.326, 10)).toBe("about 3.3 in 10");
    expect(naturalFreq(0.3, 10, true)).toBe("3");
    expect(numberDisplay(0.2, "prob").simple).toBe("about 2 in 10");
    expect(numberDisplay(0.2, "prob").pro).toBe("20.0%");
    expect(numberDisplay(13, "bb100").simple).toBe("13 bb lost per 100 hands");
    expect(numberDisplay(7.8, "potPct").simple).toBe("about 7.8% of pot");

    const segs = renderSegs("{t:odds.pot-odds|pot odds}", {
      numbers: {},
      params: {},
      conceptIds: new Set(["odds.pot-odds"]),
      known: new Set(),
    });
    expect(segs).toEqual([{ t: "text", text: '"pot odds"' }]);
  });

  it("handtext handles both English and Chinese describeHand labels in English locale", () => {
    setLocale("en");
    const flopAK2: Card[] = ["Ah", "Kd", "2c"];
    expect(madeHandText("Pair of Aces", ["As", "Qs"], flopAK2)).toBe("top pair of Aces");
    expect(madeHandText("一对，A", ["As", "Qs"], flopAK2)).toBe("top pair of Aces");
    expect(madeHandText("Pair of Twos", ["2h", "Qs"], flopAK2)).toBe("bottom pair of Twos");
    expect(madeHandText("Pair of Nines", ["9h", "9s"], flopAK2)).toBe("pocket Nines");
    expect(madeHandText("Pair of Queens", ["Qh", "Qs"], ["7c", "5d", "2h"])).toBe("overpair of Queens");
    expect(madeHandText("Pair of Aces", ["Qs", "Js"], flopAK2)).toBe("board pair of Aces");
    expect(madeHandText("Three of a kind, Twos", ["2h", "2s"], flopAK2)).toBe("set of Twos");
    expect(madeHandText("Three of a kind, Aces", ["As", "5h"], ["Ah", "Ad", "2c"])).toBe("trips (Aces)");
    expect(madeHandText("Three of a kind, Kings", ["9h", "9s"], ["Kh", "Kd", "Kc", "2d"])).toBe("board trips (Kings)");
    expect(madeHandText("Ace high", ["As", "Qs"], ["Kd", "8c", "2h"])).toBe("Ace high");
    expect(madeHandText("高牌，A 高", ["As", "Qs"], ["Kd", "8c", "2h"])).toBe("Ace high");
    expect(bePhrase("top pair of Aces")).toBe("is top pair of Aces");
    expect(bePhrase("overpair of Queens")).toBe("is an overpair of Queens");
    expect(bePhrase("set of Twos")).toBe("is a set of Twos");
    expect(bePhrase("Ace high")).toBe("is Ace high");
  });

  it("explain() TS-produced fields (numbers, ledger scope, fallback) have no CJK under default loader", () => {
    setLocale("en");
    const villainRange: WeightedCombo[] = [
      { cards: ["Jh", "Js"], weight: 0.8 },
      { cards: ["Ah", "Qh"], weight: 0.6 },
      { cards: ["7c", "8c"], weight: 0.5 },
    ];
    const e = explain(
      adviceOf({ ranges: { 0: [{ cards: ["Kd", "8d"], weight: 1 }], 1: villainRange } }),
      baseObs({}),
    );
    assertNoCjkInNumbers(e.numbers);
    const verdict = e.chain.find((s) => s.id === "fb.verdict");
    expect(verdict?.detail?.kind).toBe("ledger");
    if (verdict?.detail?.kind === "ledger") {
      expect(verdict.detail.ledger.scope).not.toMatch(CJK);
    }

    const fb = explain(
      adviceOf({ layer: "L4", approx: true, fallback: true, approximations: ["启发式"] }),
      baseObs({}),
    );
    expect(fb.headline).not.toMatch(CJK);
    expect(fb.reason).not.toMatch(CJK);
    expect(fb.ruleOfThumb).not.toMatch(CJK);
    expect(fb.freqBar).toEqual([]);
  });

  it("explain() and explainDecision() assemble English sentences cleanly with English template stub", () => {
    setLocale("en");
    registerExplainData("templates", EN_TEMPLATES_STUB);

    // Facing bet
    const villainRange: WeightedCombo[] = [
      { cards: ["Jh", "Js"], weight: 0.8 },
      { cards: ["Ah", "Qh"], weight: 0.6 },
      { cards: ["7c", "8c"], weight: 0.5 },
    ];
    const obsA = baseObs({});
    const advA = adviceOf({ ranges: { 0: [{ cards: ["Kd", "8d"], weight: 1 }], 1: villainRange } });
    const e = explain(advA, obsA);
    assertNoCjkInNumbers(e.numbers);
    for (const step of e.chain) {
      expect(segsToText(step.text, e.numbers, "simple"), `step ${step.id} simple`).not.toMatch(CJK);
      expect(segsToText(step.text, e.numbers, "pro"), `step ${step.id} pro`).not.toMatch(CJK);
    }
    if (e.counterfactual) {
      expect(segsToText(e.counterfactual, e.numbers, "simple")).not.toMatch(CJK);
    }

    // Proactive bet/check
    const obsPa = baseObs({
      street: "flop",
      board: ["Ah", "7c", "2d"],
      holeCards: ["As", "Kd"],
      pot: 600,
      legal: { seat: 0, canFold: false, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 200, max: 1900 } },
      events: [
        { type: "board", street: "flop", cards: ["Ah", "7c", "2d"] },
        { type: "action", seat: 1, street: "flop", action: { type: "check" }, committed: 0, allIn: false },
      ] as PublicEvent[],
    });
    const advPa = adviceOf({
      layer: "L2",
      spot: {
        source: "L2",
        approximate: false,
        approximations: [],
        actions: [
          { action: { kind: "check" }, freq: 0.28, ev: 310 },
          { action: { kind: "bet", to: 200, potPct: 0.33 }, freq: 0.72, ev: 388 },
        ],
        pot: 600,
        bigBlind: 100,
      },
      ranges: {
        0: [{ cards: ["As", "Kd"], weight: 1 }, { cards: ["7h", "7s"], weight: 1 }],
        1: [{ cards: ["9c", "8c"], weight: 1 }, { cards: ["6c", "5c"], weight: 1 }],
      },
    });
    const ePa = explain(advPa, obsPa);
    assertNoCjkInNumbers(ePa.numbers);
    const heroText = segsToText(ePa.chain.find((s) => s.id === "pa.hero")!.text, ePa.numbers);
    expect(heroText).toContain("is top pair of Aces");
    expect(heroText).not.toMatch(CJK);

    // L4 simple plain approximation text
    const eL4 = explain(
      adviceOf({
        layer: "L4",
        approx: true,
        approximations: ["多人底池：启发式兜底"],
        spot: {
          source: "L4",
          approximate: true,
          approximations: ["启发式"],
          actions: [{ action: { kind: "check" }, freq: 1, ev: null }],
          pot: 350,
          bigBlind: 100,
        },
      }),
      obsPa,
    );
    expect(eL4.reason).toContain("no exact solve for multiway pots");
    expect(eL4.reason).not.toMatch(CJK);

    // Decision review TS-produced fields (notes, numbers, evLossBb/Bb100/PotPct)
    // Note: actionLabel() itself lives in @pp/coach (owned by I6); we only assert TS fields owned by @pp/explain here.
    const dr = explainDecision(
      adviceOf({
        spot: {
          source: "L3",
          approximate: false,
          approximations: [],
          actions: [
            { action: { kind: "fold" }, freq: 0, ev: 0 },
            { action: { kind: "call" }, freq: 0.72, ev: 13 },
            { action: { kind: "raise", to: 450 }, freq: 0.28, ev: 12 },
          ],
          pot: 350,
          bigBlind: 100,
        },
      }),
      obsA,
      { type: "raise", to: 450 },
    );
    assertNoCjkInNumbers(dr.numbers);
    expect(dr.notes.join(" ")).toContain("EV loss shown as 0");
    expect(dr.notes.join(" ")).not.toMatch(CJK);
  });
});
