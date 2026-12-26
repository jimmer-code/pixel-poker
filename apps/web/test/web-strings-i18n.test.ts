import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import { seededRng } from "@pp/evaluator";
import type { Observation } from "@pp/engine";
import type { RoomSnapshot, SeatInfo } from "@pp/protocol";
import { generateSpots } from "../src/training/spots";
import { makeSpotFromObs } from "../src/training/store";
import {
  BOT_DIFFICULTIES,
  BOT_DIFFICULTY_LABELS,
  BOT_STYLES,
  BOT_STYLE_LABELS,
  STATUS_LABELS,
  difficultyLabel,
  seatStatusText,
  styleLabel,
} from "../src/online/ui/format";
import { buildOnlineGameView } from "../src/online/table/adapter";
import { initialOnlineView } from "../src/online/net/types";
import { PREFLOP_DATA, RUNTIME_DEPENDENCIES, SOLVER } from "../src/about/credits";
import { renderToStaticMarkup } from "react-dom/server";
import { Card } from "../src/table/Card";

const CJK = /[\u3400-\u9fff]/;

function humanSeat(overrides: Partial<SeatInfo> = {}): SeatInfo {
  return {
    seat: 0,
    playerId: "p1",
    name: "Alice",
    kind: "human",
    stack: 200,
    sittingOut: false,
    connected: true,
    inHand: false,
    folded: false,
    allIn: false,
    committedThisStreet: 0,
    ...overrides,
  };
}

const sampleObs: Observation = {
  handId: 7,
  seat: 0,
  holeCards: ["As", "Kd"],
  board: ["Qh", "Jd", "Tc"],
  street: "flop",
  button: 0,
  smallBlind: 1,
  bigBlind: 2,
  seats: [
    { seat: 0, playerId: "hero", name: "Hero", stack: 100, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
    { seat: 1, playerId: "villain", name: "Villain", stack: 100, committedThisStreet: 0, folded: false, allIn: false, inHand: true },
  ],
  pot: 10,
  toAct: 0,
  legal: { seat: 0, canFold: false, canCheck: true, callAmount: 0, betRange: { kind: "bet", min: 2, max: 100 } },
  events: [],
};

describe("web strings i18n", () => {
  afterEach(() => {
    setLocale("zh");
  });

  it("localizes training spot generator and store labels in en and zh", async () => {
    setLocale("en");
    const preflop = await generateSpots({ count: 4, rng: seededRng(42), origins: ["preflop"] });
    const flop = await generateSpots({ count: 12, rng: seededRng(123), origins: ["flop"] });
    expect(preflop.length).toBeGreaterThan(0);
    expect(flop.length).toBeGreaterThan(0);
    for (const s of [...preflop, ...flop]) {
      expect(s.label).not.toMatch(CJK);
    }
    expect(flop.some((s) => s.label.startsWith("OOP first to act"))).toBe(true);
    expect(flop.some((s) => s.label.startsWith("IP vs check"))).toBe(true);
    expect(flop.some((s) => s.label.startsWith("IP vs c-bet"))).toBe(true);

    const fromObs = makeSpotFromObs(sampleObs, 0, "hand");
    expect(fromObs.label).not.toMatch(CJK);
    expect(fromObs.label).toContain("Hand #7");
    expect(fromObs.label).toContain("Flop");

    setLocale("zh");
    const fromObsZh = makeSpotFromObs(sampleObs, 0, "hand");
    expect(fromObsZh.label).toContain("第 7 手");
    expect(fromObsZh.label).toContain("翻牌");
  });

  it("localizes online format helpers and adapter labels in en and zh", () => {
    setLocale("en");
    for (const style of BOT_STYLES) {
      expect(BOT_STYLE_LABELS[style]).not.toMatch(CJK);
      expect(styleLabel(style)).not.toMatch(CJK);
    }
    for (const diff of BOT_DIFFICULTIES) {
      expect(BOT_DIFFICULTY_LABELS[diff]).not.toMatch(CJK);
      expect(difficultyLabel(diff)).not.toMatch(CJK);
    }
    for (const status of ["lobby", "running", "paused"] as const) {
      expect(STATUS_LABELS[status]).not.toMatch(CJK);
    }

    const baseOpts = { now: 10_000, disconnectSince: new Map([[0, 5_000]]), toAct: 0, deadlineAt: 18_000, graceMs: 60_000 };
    const cases: SeatInfo[] = [
      { ...humanSeat(), kind: "bot", style: "rock", difficulty: "hard" },
      { ...humanSeat(), kind: "bot", style: "gto" },
      humanSeat({ connected: false, sittingOut: true }),
      humanSeat({ connected: false }),
      humanSeat({ connected: false, seat: 1 }),
      humanSeat({ connected: true }),
      humanSeat({ sittingOut: true }),
      humanSeat({ inHand: true, folded: true }),
      humanSeat({ inHand: true, allIn: true }),
      humanSeat({ inHand: true }),
      humanSeat({ stack: 0 }),
      humanSeat(),
    ];
    for (const seat of cases) {
      expect(seatStatusText(seat, baseOpts)).not.toMatch(CJK);
    }
    expect(seatStatusText(humanSeat({ connected: false }), { ...baseOpts, toAct: null })).toMatch(/^Reconnecting /);
    expect(seatStatusText(humanSeat({ inHand: true, folded: true }), { ...baseOpts, toAct: null })).toBe("Folded");

    const room: RoomSnapshot = {
      roomId: "room1234",
      config: { seats: 6, smallBlind: 1, bigBlind: 2, startStack: 200, actionTimeoutMs: 30_000, allowRebuy: true, maxStack: 200 },
      status: "running",
      hostId: "p1",
      seats: [humanSeat({ connected: false }), null, null, null, null, null],
      unseated: [],
      hand: null,
      reconnectGraceMs: 60_000,
    };
    const view = { ...initialOnlineView(), status: "online" as const, playerId: "p1", seat: 0, room };
    const gv = buildOnlineGameView(view, { now: 10_000, disconnectSince: new Map([[0, 5_000]]) });
    expect(gv.tableLabel).not.toMatch(CJK);
    expect(gv.tableLabel).toBe("Online table");
    const note = (gv.seats[0] as { note?: string | null } | undefined)?.note;
    expect(note).not.toMatch(CJK);
    expect(note).toMatch(/^Reconnecting /);

    setLocale("zh");
    expect(BOT_STYLE_LABELS.rock).toBe("岩石");
    expect(STATUS_LABELS.paused).toBe("已暂停");
    expect(buildOnlineGameView(view, { now: 10_000, disconnectSince: new Map() }).tableLabel).toBe("联机桌");
  });

  it("localizes credits metadata and Card aria-label in en and zh", () => {
    setLocale("en");
    expect(PREFLOP_DATA.author).not.toMatch(CJK);
    expect(PREFLOP_DATA.changes).not.toMatch(CJK);
    expect(SOLVER.note).not.toMatch(CJK);
    for (const dep of RUNTIME_DEPENDENCIES) {
      expect(dep.version).not.toMatch(CJK);
      expect(dep.use).not.toMatch(CJK);
    }
    const cardEn = renderToStaticMarkup(Card({ card: "As" }));
    expect(cardEn).not.toMatch(CJK);
    expect(cardEn).toContain('aria-label="A of Spades"');

    setLocale("zh");
    expect(PREFLOP_DATA.changes).toMatch(CJK);
    expect(SOLVER.note).toMatch(CJK);
    const cardZh = renderToStaticMarkup(Card({ card: "As" }));
    expect(cardZh).toContain('aria-label="黑桃A"');
  });
});
