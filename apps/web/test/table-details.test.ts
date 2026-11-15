// T-42 牌桌细节：AI 昵称池、显式风格字段（旧记录/联机退回名字判断）、
// 翻前弃牌座位的 foldedPreflop 标记（快练/复盘收成空位）。
import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import type { Observation, PublicEvent } from "@pp/engine";
import { createNoviceBot, type Bot } from "@pp/bots";
import { GameController, seatStyleOfBot } from "../src/game/controller";
import {
  MIXED_SEATS,
  NICKNAME_POOLS,
  opponentNames,
  rosterBots,
  seatNickname,
  seatsOf,
  type TableRoster,
} from "../src/game/roster";
import {
  SEAT_STYLE_MARK,
  SEAT_STYLES,
  effectiveSeatStyle,
  isAnonymousSeat,
  seatColor,
  seatStyleFromName,
} from "../src/table/seatStyle";
import { foldedPreflopSeats, frameFromObservation, framesFromEvents } from "../src/table/frame";

const MIXED_ROSTER: TableRoster = { mode: "mixed", seats: ["novice", "novice", "novice", "novice", "novice"], difficulty: "normal" };

describe("AI 昵称池", () => {
  it("每个风格 ≥6 个、2–3 个汉字、池内与池间都不重名", () => {
    const all = new Set<string>();
    for (const style of SEAT_STYLES) {
      const pool = NICKNAME_POOLS[style];
      expect(pool.length, style).toBeGreaterThanOrEqual(6);
      expect(new Set(pool).size, style).toBe(pool.length);
      for (const name of pool) {
        expect(name, style).toMatch(/^[\u4e00-\u9fa5]{2,3}$/);
        expect(all.has(name), `昵称 ${name} 在两个风格池里重复`).toBe(false);
        all.add(name);
      }
    }
  });

  it("同桌不重名：新手桌 5 个新手、混合桌、自选同桌多同风格", () => {
    const tables: TableRoster[] = [
      MIXED_ROSTER,
      { mode: "beginner", seats: ["novice", "novice", "novice", "novice", "novice"], difficulty: "normal" },
      { mode: "custom", seats: ["fish", "fish", "fish", "fish", "fish"], difficulty: "easy" },
      { mode: "custom", seats: ["gto", "gto", "gto", "gto", "gto"], difficulty: "hard" },
    ];
    for (const roster of tables) {
      const names = opponentNames(roster);
      expect(names, roster.mode).toHaveLength(5);
      expect(new Set(names).size, roster.mode).toBe(5);
      seatsOf(roster).forEach((style, i) => {
        expect(names[i], `${roster.mode} seat ${i + 1}`).toBe(seatNickname(style, i + 1));
        expect(NICKNAME_POOLS[style]).toContain(names[i]!);
      });
    }
  });

  it("rosterBots 的座位名和选对手预览完全一致", () => {
    const bots = rosterBots(MIXED_ROSTER);
    expect(bots.map((b) => b.name)).toEqual(opponentNames(MIXED_ROSTER));
    expect(new Set(bots.map((b) => b.name)).size).toBe(5);
  });
});

describe("显式风格字段 / 旧数据退回名字判断", () => {
  it("旧格式「岩石·2」「新手·A」和联机 GTO·2 都能认出风格", () => {
    expect(seatStyleFromName("岩石·2")).toBe("rock");
    expect(seatStyleFromName("新手·A")).toBe("novice");
    expect(seatStyleFromName("疯子·3")).toBe("maniac");
    expect(seatStyleFromName("鱼·4")).toBe("fish");
    expect(seatStyleFromName("老手·5")).toBe("reg");
    expect(seatStyleFromName("GTO·2")).toBe("gto");
    expect(seatStyleFromName("阿鱼")).toBe("fish"); // 新复盘记录只存昵称
    expect(seatStyleFromName("老周")).toBe("rock");
    expect(seatStyleFromName("BTN")).toBeNull();
    expect(isAnonymousSeat("p3")).toBe(true);
  });

  it("显式风格优先于名字前缀；没给才退回名字", () => {
    expect(effectiveSeatStyle("fish", "岩石·2")).toBe("fish");
    expect(effectiveSeatStyle(undefined, "岩石·2")).toBe("rock");
    expect(effectiveSeatStyle(undefined, "新手·A")).toBe("novice");
    expect(effectiveSeatStyle(undefined, "BTN")).toBeNull();
  });

  it("头像色 / 风格标记覆盖 6 种风格，颜色沿用原配色", () => {
    for (const style of SEAT_STYLES) {
      expect(seatColor(style)).toMatch(/^#[0-9a-f]{6}$/);
      expect(SEAT_STYLE_MARK[style].length).toBeGreaterThan(0);
      // 旧名字和昵称都能拿到同一个颜色
      expect(seatColor(`岩石·2`)).toBe(seatColor("rock"));
    }
    expect(seatColor("BTN")).toMatch(/^#[0-9a-f]{6}$/);
    expect(seatColor(null)).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("从 Bot.kind 解析显式风格", () => {
    const bots: Bot[] = [
      rosterBots(MIXED_ROSTER)[0]!,
      createNoviceBot({ name: "小胖" }),
      { ...createNoviceBot({ name: "未知" }), kind: "custom" } as Bot,
    ];
    expect(seatStyleOfBot(bots[0]!)).toBe("rock");
    expect(seatStyleOfBot(bots[1]!)).toBe("novice");
    expect(seatStyleOfBot(bots[2]!)).toBeNull();
  });

  it("控制器座位视图带显式风格，名字只是展示", () => {
    const controller = new GameController({
      rng: seededRng(42),
      speed: "max",
      sleep: () => Promise.resolve(),
      bots: rosterBots(MIXED_ROSTER),
    });
    const view = controller.getSnapshot();
    expect(view.seats.map((s) => s.seat)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(view.seats[0]!.name).toBe("玩家");
    expect(view.seats[0]!.style).toBeUndefined();
    expect(view.seats.slice(1).map((s) => s.style)).toEqual([...MIXED_SEATS]);
    expect(view.seats.slice(1).map((s) => s.name)).toEqual(opponentNames(MIXED_ROSTER));
    controller.stop();
  });
});

describe("翻前弃牌的座位标记", () => {
  const seats = [
    { seat: 0, playerId: "a", stack: 100 },
    { seat: 1, playerId: "b", stack: 100 },
    { seat: 2, playerId: "c", stack: 100 },
  ] as const;
  const events: PublicEvent[] = [
    { type: "hand-start", handId: 1, button: 0, seats: [...seats] },
    { type: "post-blind", seat: 1, kind: "sb", amount: 1 },
    { type: "post-blind", seat: 2, kind: "bb", amount: 2 },
    // 座位 0 翻前弃牌；座位 1 翻后弃牌
    { type: "action", seat: 0, street: "preflop", action: { type: "fold" }, committed: 0, allIn: false },
    { type: "action", seat: 1, street: "preflop", action: { type: "call" }, committed: 2, allIn: false },
    { type: "board", street: "flop", cards: ["As", "Kd", "7c"] },
    { type: "action", seat: 1, street: "flop", action: { type: "fold" }, committed: 0, allIn: false },
  ];
  const metas = [
    { seat: 0, name: "岩石·2" },
    { seat: 1, name: "新手·A" },
    { seat: 2, name: "你" },
  ] as const;

  it("只标记翻前就弃牌且之后没有动作的座位", () => {
    expect([...foldedPreflopSeats(events)]).toEqual([0]);
    const frames = framesFromEvents({ events, heroSeat: 2, heroCards: null, seats: [...metas], bigBlind: 2 });
    expect(frames).toHaveLength(events.length + 1);
    expect(frames[2]!.seats.find((s) => s.seat === 0)!.foldedPreflop).toBe(false); // 还没弃牌
    const last = frames[frames.length - 1]!;
    expect(last.seats.find((s) => s.seat === 0)!.foldedPreflop).toBe(true);
    expect(last.seats.find((s) => s.seat === 1)!.foldedPreflop).toBe(false);
    expect(last.seats.find((s) => s.seat === 2)!.foldedPreflop).toBe(false);
  });

  it("观测帧同样带标记（快练 / 复盘缩略图用）", () => {
    const obs: Observation = {
      handId: 1,
      seat: 2,
      holeCards: null,
      board: ["As", "Kd", "7c"],
      street: "flop",
      button: 0,
      smallBlind: 1,
      bigBlind: 2,
      seats: [
        { seat: 0, playerId: "a", name: "岩石·2", stack: 100, committedThisStreet: 0, folded: true, allIn: false, inHand: true },
        { seat: 1, playerId: "b", name: "新手·A", stack: 100, committedThisStreet: 2, folded: true, allIn: false, inHand: true },
        { seat: 2, playerId: "c", name: "你", stack: 98, committedThisStreet: 2, folded: false, allIn: false, inHand: true },
      ],
      pot: 4,
      toAct: null,
      legal: null,
      events,
    };
    const frame = frameFromObservation(obs);
    expect(frame.seats.find((s) => s.seat === 0)!.foldedPreflop).toBe(true);
    expect(frame.seats.find((s) => s.seat === 1)!.foldedPreflop).toBe(false);
  });
});
