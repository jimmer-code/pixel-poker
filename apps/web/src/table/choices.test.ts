// P0-3：动作按钮集合必须独立于 solver/GTO 建议，避免通过是否出现 Raise 等按钮泄露答案。
import { describe, expect, it } from "vitest";
import type { Advice } from "@pp/advisor";
import { grade, type ActionStat, type GradingConfig } from "@pp/coach";
import type { LegalActions, PublicEvent } from "@pp/engine";
import {
  adviceChoices,
  betContextOfView,
  buildChoices,
  isLegal,
  legalChoices,
  preflopCountsFromEvents,
  type BetContext,
} from "./choices";

function makeAdvice(
  actions: ActionStat[],
  opts: { source?: "L1" | "L2" | "L3" | "L4"; pot?: number; bigBlind?: number } = {},
): Advice {
  const source = opts.source ?? "L1";
  const pot = opts.pot ?? 150;
  const bigBlind = opts.bigBlind ?? 100;
  return {
    spot: { source, approximate: source === "L4", approximations: [], actions, pot, bigBlind },
    layer: source,
    approx: source === "L4",
    approximations: [],
    offGtoLine: false,
    ranges: {},
  } as unknown as Advice;
}

const GRADING_CFG: GradingConfig = {
  bestEpsPotPct: 0.5,
  okMaxPotPct: 2,
  mistakeMaxPotPct: 8,
  mixedMinFreq: 0.1,
  l1: { lowFreqGrade: "ok", zeroFreqGrade: "mistake" },
};

const rfiLegal: LegalActions = {
  seat: 2,
  canFold: true,
  canCheck: false,
  callAmount: 100,
  betRange: { kind: "raise", min: 200, max: 10_000 },
};

const rfiCtx = (): BetContext => ({
  legal: rfiLegal,
  pot: 150,
  bigBlind: 100,
  committed: 0,
  street: "preflop",
  limpers: 0,
  preflopRaises: 0,
});

const flopCheckLegal: LegalActions = {
  seat: 0,
  canFold: true,
  canCheck: true,
  callAmount: 0,
  betRange: { kind: "bet", min: 100, max: 10_000 },
};

const flopCtx = (pot = 1000): BetContext => ({
  legal: flopCheckLegal,
  pot,
  bigBlind: 100,
  committed: 0,
  street: "flop",
});

describe("buildChoices / decoupled action buttons", () => {
  it("(a) 100%-fold RFI spot still includes standard Raise and All-in buttons", () => {
    const foldOnly = makeAdvice([{ action: { kind: "fold" }, freq: 1, ev: null }], { source: "L1" });
    const out = buildChoices(rfiCtx(), "preflop", foldOnly);

    expect(out.map((c) => c.key)).toEqual(["fold", "call", "raise:250", "raise:10000"]);
    const raise = out.find((c) => c.kind === "raise");
    expect(raise).toBeTruthy();
    expect(raise?.action).toEqual({ type: "raise", to: 250 });
    expect(raise?.freq).toBe(0);
    expect(raise?.lossBb).toBeNull();
    expect(out.find((c) => c.kind === "fold")?.freq).toBe(1);
    expect(out.find((c) => c.kind === "call")?.freq).toBe(0);
    expect(out.find((c) => c.kind === "allin")?.freq).toBe(0);
    for (const c of out) expect(isLegal(c.action, rfiLegal)).toBe(true);
  });

  it("(b) BTN vs 2 limpers produces a standard iso-raise button (3bb + 1bb/limper = 5bb)", () => {
    const events: PublicEvent[] = [
      { type: "hand-start", handId: 1, button: 4, seats: [] },
      { type: "post-blind", seat: 5, kind: "sb", amount: 50 },
      { type: "post-blind", seat: 0, kind: "bb", amount: 100 },
      { type: "action", seat: 1, street: "preflop", action: { type: "call" }, committed: 100, allIn: false },
      { type: "action", seat: 2, street: "preflop", action: { type: "call" }, committed: 100, allIn: false },
      { type: "action", seat: 3, street: "preflop", action: { type: "fold" }, committed: 0, allIn: false },
    ];
    expect(preflopCountsFromEvents(events, 4)).toEqual({ limpers: 2, preflopRaises: 0 });

    const ctx = betContextOfView({
      legal: { seat: 4, canFold: true, canCheck: false, callAmount: 100, betRange: { kind: "raise", min: 200, max: 10_000 } },
      seats: [{ seat: 4, committedThisStreet: 0 }],
      heroSeat: 4,
      pot: 350,
      bigBlind: 100,
      street: "preflop",
      events,
    })!;

    const withoutAdvice = buildChoices(ctx, "preflop");
    const withAdvice = buildChoices(
      ctx,
      "preflop",
      makeAdvice(
        [
          { action: { kind: "fold" }, freq: 0.6, ev: null },
          { action: { kind: "call" }, freq: 0.4, ev: null },
        ],
        { source: "L4", pot: 350 },
      ),
    );

    expect(withoutAdvice.map((c) => c.key)).toEqual(["fold", "call", "raise:500", "raise:10000"]);
    expect(withAdvice.map((c) => c.key)).toEqual(withoutAdvice.map((c) => c.key));
    expect(withAdvice.find((c) => c.kind === "raise")?.freq).toBe(0);
    expect(withAdvice.find((c) => c.kind === "call")?.freq).toBeCloseTo(0.4);
  });

  it("preflop 3-bet uses ~3x and 4-bet uses ~2.2x standard sizes", () => {
    const vsOpenEvents: PublicEvent[] = [
      { type: "post-blind", seat: 5, kind: "sb", amount: 50 },
      { type: "post-blind", seat: 0, kind: "bb", amount: 100 },
      { type: "action", seat: 1, street: "preflop", action: { type: "raise", to: 250 }, committed: 250, allIn: false },
    ];
    const vsOpenCtx = betContextOfView({
      legal: { seat: 4, canFold: true, canCheck: false, callAmount: 250, betRange: { kind: "raise", min: 400, max: 10_000 } },
      seats: [{ seat: 4, committedThisStreet: 0 }],
      heroSeat: 4,
      pot: 400,
      bigBlind: 100,
      street: "preflop",
      events: vsOpenEvents,
    })!;
    expect(legalChoices(vsOpenCtx, "preflop").find((c) => c.kind === "raise")?.action).toEqual({ type: "raise", to: 750 });

    const vs3betEvents: PublicEvent[] = [
      ...vsOpenEvents,
      { type: "action", seat: 4, street: "preflop", action: { type: "raise", to: 750 }, committed: 750, allIn: false },
    ];
    const vs3betCtx = betContextOfView({
      legal: { seat: 1, canFold: true, canCheck: false, callAmount: 500, betRange: { kind: "raise", min: 1250, max: 10_000 } },
      seats: [{ seat: 1, committedThisStreet: 250 }],
      heroSeat: 1,
      pot: 1150,
      bigBlind: 100,
      street: "preflop",
      events: vs3betEvents,
    })!;
    expect(legalChoices(vs3betCtx, "preflop").find((c) => c.kind === "raise")?.action).toEqual({ type: "raise", to: 1650 });
  });

  it("(c) button set with advice matches without advice, except out-of-tolerance extra solver sizes", () => {
    // 翻前 L1：100% fold 与 100% raise（即使表内尺度为 2bb 或 OOP 3bet 14bb）按钮集合完全一致，不泄题
    const basePreflop = legalChoices(rfiCtx(), "preflop").map((c) => c.key);
    const l1Fold = adviceChoices(makeAdvice([{ action: { kind: "fold" }, freq: 1, ev: null }], { source: "L1" }), rfiCtx());
    const l1Raise2 = adviceChoices(makeAdvice([{ action: { kind: "raise", to: 200 }, freq: 1, ev: null }], { source: "L1" }), rfiCtx());
    expect(l1Fold.map((c) => c.key)).toEqual(basePreflop);
    expect(l1Raise2.map((c) => c.key)).toEqual(basePreflop);

    // 翻后：标准尺度 33%/75%/all-in 在没有额外尺度时严格相等
    const baseFlop = legalChoices(flopCtx(1000), "flop").map((c) => c.key);
    expect(baseFlop).toEqual(["check", "bet:330", "bet:750", "bet:10000"]);
    const matchingFlop = buildChoices(
      flopCtx(1000),
      "flop",
      makeAdvice(
        [
          { action: { kind: "check" }, freq: 0.4, ev: 100 },
          { action: { kind: "bet", to: 300, potPct: 0.3 }, freq: 0.6, ev: 110 },
        ],
        { source: "L2", pot: 1000 },
      ),
    );
    expect(matchingFlop.map((c) => c.key)).toEqual(baseFlop);

    // 翻后：超出 10% pot 容差的 125% 超池作为额外按钮插入，同时保留全部标准按钮
    const extraFlop = buildChoices(
      flopCtx(1000),
      "flop",
      makeAdvice(
        [
          { action: { kind: "check" }, freq: 0.2, ev: 100 },
          { action: { kind: "bet", to: 1250, potPct: 1.25 }, freq: 0.8, ev: 130 },
        ],
        { source: "L2", pot: 1000 },
      ),
    );
    expect(extraFlop.map((c) => c.key)).toEqual(["check", "bet:330", "bet:750", "bet:1250", "bet:10000"]);
    expect(extraFlop.find((c) => c.key === "bet:330")?.freq).toBe(0);
    expect(extraFlop.find((c) => c.key === "bet:330")?.lossBb).toBeNull();
    expect(extraFlop.find((c) => c.key === "bet:750")?.freq).toBe(0);
    expect(extraFlop.find((c) => c.key === "bet:750")?.lossBb).toBeNull();
  });

  it("(d) frequencies and EV loss land on the right buttons", () => {
    const out = buildChoices(
      flopCtx(1000),
      "flop",
      makeAdvice(
        [
          { action: { kind: "check" }, freq: 0.25, ev: 200 },
          { action: { kind: "bet", to: 330, potPct: 0.33 }, freq: 0.45, ev: 250 },
          { action: { kind: "bet", to: 800, potPct: 0.8 }, freq: 0.2, ev: 220 },
          { action: { kind: "allin", to: 10_000 }, freq: 0.1, ev: 150 },
        ],
        { source: "L3", pot: 1000 },
      ),
    );
    expect(out.find((c) => c.key === "check")?.freq).toBeCloseTo(0.25);
    expect(out.find((c) => c.key === "check")?.lossBb).toBeCloseTo(0.5);
    expect(out.find((c) => c.key === "bet:330")?.freq).toBeCloseTo(0.45);
    expect(out.find((c) => c.key === "bet:330")?.lossBb).toBeCloseTo(0);
    // 80% pot 在 75% pot 的 10% 容差内 → 并入标准 75% 按钮
    expect(out.find((c) => c.key === "bet:750")?.freq).toBeCloseTo(0.2);
    expect(out.find((c) => c.key === "bet:750")?.lossBb).toBeCloseTo(0.3);
    expect(out.find((c) => c.key === "bet:10000")?.freq).toBeCloseTo(0.1);
    expect(out.find((c) => c.key === "bet:10000")?.lossBb).toBeCloseTo(1);
  });

  it("L1 OOP 3-bet with larger solver raise size still maps onto the single standard 3x button", () => {
    const events: PublicEvent[] = [
      { type: "post-blind", seat: 5, kind: "sb", amount: 50 },
      { type: "post-blind", seat: 0, kind: "bb", amount: 100 },
      { type: "action", seat: 4, street: "preflop", action: { type: "raise", to: 250 }, committed: 250, allIn: false },
    ];
    const bbCtx = betContextOfView({
      legal: { seat: 0, canFold: true, canCheck: false, callAmount: 150, betRange: { kind: "raise", min: 400, max: 10_000 } },
      seats: [{ seat: 0, committedThisStreet: 100 }],
      heroSeat: 0,
      pot: 400,
      bigBlind: 100,
      street: "preflop",
      events,
    })!;
    const out = buildChoices(
      bbCtx,
      "preflop",
      makeAdvice(
        [
          { action: { kind: "fold" }, freq: 0.7, ev: null },
          { action: { kind: "raise", to: 1400 }, freq: 0.3, ev: null },
        ],
        { source: "L1", pot: 400 },
      ),
    );
    expect(out.map((c) => c.key)).toEqual(legalChoices(bbCtx, "preflop").map((c) => c.key));
    expect(out.find((c) => c.kind === "raise")?.freq).toBeCloseTo(0.3);
  });

  it("grading works when hero clicks an unmatched standard button without inventing EV", () => {
    // 100% fold preflop L1：点标准 Raise 2.5bb → mistake，evLoss 为 null
    const l1FoldAdvice = makeAdvice([{ action: { kind: "fold" }, freq: 1, ev: null }], { source: "L1" });
    const raiseBtn = buildChoices(rfiCtx(), "preflop", l1FoldAdvice).find((c) => c.kind === "raise")!;
    const l1Grade = grade(l1FoldAdvice.spot, { kind: "raise", to: (raiseBtn.action as { to: number }).to }, GRADING_CFG);
    expect(l1Grade.grade).toBe("mistake");
    expect(l1Grade.evLossBb).toBeNull();
    expect(l1Grade.evLossPotPct).toBeNull();

    // 翻后 solver 只有 check（无 bet 动作）：点标准 Bet 33% → mistake，不编造 EV
    const checkOnlyAdvice = makeAdvice([{ action: { kind: "check" }, freq: 1, ev: 100 }], { source: "L2", pot: 1000 });
    const bet33Btn = buildChoices(flopCtx(1000), "flop", checkOnlyAdvice).find((c) => c.key === "bet:330")!;
    const postGrade = grade(checkOnlyAdvice.spot, { kind: "bet", to: (bet33Btn.action as { to: number }).to }, GRADING_CFG);
    expect(postGrade.grade).toBe("mistake");
    expect(postGrade.evLossBb).toBeNull();
    expect(postGrade.evLossPotPct).toBeNull();

    // 翻后 solver 只有 50% 底池下注（超出 10% 容差，作为额外按钮插入）：
    // 点标准 33% 按钮时由 sizemap 映射到 50% 尺度并带近似说明，不编造 EV
    const midAdvice = makeAdvice(
      [
        { action: { kind: "check" }, freq: 0.3, ev: 100 },
        { action: { kind: "bet", to: 500, potPct: 0.5 }, freq: 0.7, ev: 120 },
      ],
      { source: "L2", pot: 1000 },
    );
    const midChoices = buildChoices(flopCtx(1000), "flop", midAdvice);
    expect(midChoices.map((c) => c.key)).toEqual(["check", "bet:330", "bet:500", "bet:750", "bet:10000"]);
    expect(midChoices.find((c) => c.key === "bet:330")?.freq).toBe(0);
    expect(midChoices.find((c) => c.key === "bet:330")?.lossBb).toBeNull();
    const mappedGrade = grade(midAdvice.spot, { kind: "bet", to: 330 }, GRADING_CFG);
    expect(mappedGrade.grade).toBe("best");
    expect(mappedGrade.evLossBb).toBe(0);
    expect(mappedGrade.notes.length).toBeGreaterThan(0);
  });

  it("SB completing (limping) counts as a limper facing BB", () => {
    const events: PublicEvent[] = [
      { type: "post-blind", seat: 5, kind: "sb", amount: 50 },
      { type: "post-blind", seat: 0, kind: "bb", amount: 100 },
      { type: "action", seat: 1, street: "preflop", action: { type: "call" }, committed: 100, allIn: false },
      { type: "action", seat: 5, street: "preflop", action: { type: "call" }, committed: 100, allIn: false },
    ];
    expect(preflopCountsFromEvents(events, 0)).toEqual({ limpers: 2, preflopRaises: 0 });
    const bbCtx = betContextOfView({
      legal: { seat: 0, canFold: true, canCheck: true, callAmount: 0, betRange: { kind: "raise", min: 200, max: 10_000 } },
      seats: [{ seat: 0, committedThisStreet: 100 }],
      heroSeat: 0,
      pot: 300,
      bigBlind: 100,
      street: "preflop",
      events,
    })!;
    expect(legalChoices(bbCtx, "preflop").find((c) => c.kind === "raise")?.action).toEqual({ type: "raise", to: 500 });
  });
});
