// 场景测试：规则 1–14逐条覆盖。
import { describe, expect, it } from "vitest";
import { parseCards, seededRng, FULL_DECK, type Card } from "@pp/evaluator";
import {
  applyAction,
  createTable,
  handHistory,
  IllegalActionError,
  legalActions,
  observe,
  setSittingOut,
  sitDown,
  standUp,
  startHand,
  type Action,
  type LegalActions,
  type TableState,
} from "../src/index";
import { autoPlay, dealOrderFor, holeDeck, makeConfig, randomAction, sit, testEvaluate } from "./helpers";

const CFG = () => makeConfig({ maxSeats: 6, smallBlind: 5, bigBlind: 10 });
const rng = () => seededRng(42);

function table3(stack = 1000): TableState {
  let s = createTable(CFG());
  s = sit(s, 0, stack);
  s = sit(s, 1, stack);
  s = sit(s, 2, stack);
  return s;
}

function cards(s: string): Card[] {
  return parseCards(s);
}

function hand(s: TableState): NonNullable<TableState["hand"]> {
  if (!s.hand) throw new Error("no hand");
  return s.hand;
}

function totalChips(s: TableState): number {
  const stacks = s.seats.reduce((a, x) => a + (x?.stack ?? 0), 0);
  const h = s.hand;
  if (!h) return stacks;
  return stacks + h.pot + h.streetBet.reduce((a, b) => a + b, 0);
}

function eventsOfType(s: TableState, type: string) {
  return hand(s).events.filter((e) => e.type === type);
}

describe("规则1 开局条件", () => {
  it("不足两个有筹码且未坐出的玩家时 startHand 抛错", () => {
    expect(() => startHand(createTable(CFG()), rng())).toThrow();
    let s = sit(createTable(CFG()), 0);
    expect(() => startHand(s, rng())).toThrow();
    s = sit(s, 1);
    s = setSittingOut(s, 1, true);
    expect(() => startHand(s, rng())).toThrow();
    let t = createTable(CFG());
    t = sitDown(t, 0, { playerId: "a", name: "a", stack: 0 });
    t = sitDown(t, 1, { playerId: "b", name: "b", stack: 0 });
    expect(() => startHand(t, rng())).toThrow();
  });

  it("stack 为 0 的人不发牌、不在 hand-start 名单里", () => {
    let s = table3();
    s = sitDown(s, 3, { playerId: "z", name: "z", stack: 0 });
    s = startHand(s, rng());
    const h = hand(s);
    expect(h.holeCards[3]).toBeNull();
    const ev0 = h.events[0]!;
    if (ev0.type === "hand-start") {
      expect(ev0.seats.map((x) => x.seat).sort()).toEqual([0, 1, 2]);
    } else throw new Error("first event should be hand-start");
  });
});

describe("规则2 按钮轮转", () => {
  it("第一手放最小座位，之后顺时针移到下一个参与座位", () => {
    let s = createTable(CFG());
    s = sit(s, 2);
    s = sit(s, 5);
    s = sit(s, 0);
    s = startHand(s, rng());
    expect(s.button).toBe(0);
    s = autoPlay(s, rng());
    s = startHand(s, rng());
    expect(s.button).toBe(2);
    s = autoPlay(s, rng());
    s = startHand(s, rng());
    expect(s.button).toBe(5);
    s = autoPlay(s, rng());
    s = startHand(s, rng());
    expect(s.button).toBe(0);
  });

  it("按钮跳过不参与的座位", () => {
    let s = createTable(CFG());
    s = sit(s, 0);
    s = sit(s, 1);
    s = sit(s, 2);
    s = startHand(s, rng());
    s = autoPlay(s, rng());
    s = setSittingOut(s, 1, true);
    s = startHand(s, rng());
    expect(s.button).toBe(2);
  });
});

describe("规则3 盲注与单挑", () => {
  it("三人桌盲注位置与金额正确", () => {
    let s = table3();
    s = startHand(s, rng());
    const posts = eventsOfType(s, "post-blind");
    expect(posts).toEqual([
      { type: "post-blind", seat: 1, kind: "sb", amount: 5 },
      { type: "post-blind", seat: 2, kind: "bb", amount: 10 },
    ]);
    expect(s.seats[1]!.stack).toBe(995);
    expect(s.seats[2]!.stack).toBe(990);
  });

  it("筹码不够盲注就全下", () => {
    let s = createTable(CFG());
    s = sit(s, 0, 1000);
    s = sit(s, 1, 3); // 小盲只有 3
    s = sit(s, 2, 1000);
    s = startHand(s, rng());
    const posts = eventsOfType(s, "post-blind");
    expect(posts[0]).toMatchObject({ seat: 1, kind: "sb", amount: 3 });
    expect(s.seats[1]!.stack).toBe(0);
  });

  it("单挑：按钮下小盲，翻前按钮先行动，翻后按钮最后行动", () => {
    let s = createTable(CFG());
    s = sit(s, 0, 1000);
    s = sit(s, 1, 1000);
    s = startHand(s, rng());
    expect(s.button).toBe(0);
    const posts = eventsOfType(s, "post-blind");
    expect(posts[0]).toMatchObject({ seat: 0, kind: "sb" });
    expect(posts[1]).toMatchObject({ seat: 1, kind: "bb" });
    // 翻前：按钮（SB）先行动
    expect(hand(s).toAct).toBe(0);
    s = applyAction(s, 0, { type: "call" });
    // BB option：可以过牌
    expect(legalActions(s)!.seat).toBe(1);
    expect(legalActions(s)!.canCheck).toBe(true);
    s = applyAction(s, 1, { type: "check" });
    // 翻牌：按钮最后行动 → 另一家（BB）先行动
    expect(hand(s).street).toBe("flop");
    expect(hand(s).toAct).toBe(1);
  });
});

describe("规则4 发牌", () => {
  it("opts.deck 按顺序发牌：底牌与公共牌位置正确", () => {
    let s = table3();
    const order = dealOrderFor([0, 1, 2], 0); // [1,2,0]
    const deck = holeDeck({
      dealOrder: order,
      holes: { 0: ["As", "Kd"], 1: ["2c", "3d"], 2: ["4h", "5s"] },
      board: cards("6c7d8h9sTc"),
    });
    s = startHand(s, rng(), { deck });
    const h = hand(s);
    // order=[1,2,0]：seat1 第一张=deck[0]，第二圈=deck[3]
    expect(h.holeCards[1]).toEqual(["2c", "3d"]);
    expect(h.holeCards[2]).toEqual(["4h", "5s"]);
    expect(h.holeCards[0]).toEqual(["As", "Kd"]);
    // 翻完牌验证公共牌顺序
    while (hand(s).street !== "river") {
      const la = legalActions(s);
      if (!la) break;
      s = applyAction(s, la.seat, { type: la.canCheck ? "check" : "call" });
    }
    expect(hand(s).board).toEqual(cards("6c7d8h9sTc"));
    const boardEvents = eventsOfType(s, "board");
    expect(boardEvents.map((e) => (e.type === "board" ? e.cards.length : 0))).toEqual([3, 1, 1]);
  });

  it("同一种子洗出同样的牌；牌堆是不重复的 52 张", () => {
    const a = startHand(table3(), seededRng(7));
    const b = startHand(table3(), seededRng(7));
    expect(hand(a).holeCards).toEqual(hand(b).holeCards);
    const seen = new Set<string>();
    for (const hc of hand(a).holeCards) {
      if (!hc) continue;
      for (const c of hc) {
        expect(seen.has(c)).toBe(false);
        seen.add(c);
      }
    }
    for (const c of hand(a).board) {
      expect(seen.has(c)).toBe(false);
      seen.add(c);
    }
    expect(seen.size).toBe(6); // 3 人 × 2 张底牌，互不重复
  });
});

describe("规则5 行动顺序", () => {
  it("翻前从大盲左边开始，翻后从按钮左边开始", () => {
    let s = table3();
    s = startHand(s, rng()); // button=0, SB=1, BB=2
    expect(hand(s).toAct).toBe(0); // BB 左边 = seat0
    // 全员跟注到翻牌
    s = applyAction(s, 0, { type: "call" });
    s = applyAction(s, 1, { type: "call" });
    s = applyAction(s, 2, { type: "check" }); // BB option
    expect(hand(s).street).toBe("flop");
    expect(hand(s).toAct).toBe(1); // 按钮(0)左边 = seat1
  });
});

describe("规则6 下注规则", () => {
  function toFlop(): TableState {
    let s = table3();
    s = startHand(s, rng());
    s = applyAction(s, 0, { type: "call" });
    s = applyAction(s, 1, { type: "call" });
    s = applyAction(s, 2, { type: "check" });
    return s; // 翻牌圈，toAct=1
  }

  it("最小下注 = 大盲", () => {
    const s = toFlop();
    const la = legalActions(s)!;
    expect(la.betRange).toEqual({ kind: "bet", min: 10, max: 990 }); // seat1 已投盲注+跟注，剩 990
    expect(() => applyAction(s, 1, { type: "bet", to: 9 })).toThrow(IllegalActionError);
    const s2 = applyAction(s, 1, { type: "bet", to: 10 });
    expect(hand(s2).streetBet[1]).toBe(10);
  });

  it("最小加注 = 当前最高下注 + 上一次完整加注增量", () => {
    let s = toFlop(); // seat1 下注
    s = applyAction(s, 1, { type: "bet", to: 30 }); // 开池 30 → 增量 30
    const la2 = legalActions(s)!; // seat2
    expect(la2.betRange).toEqual({ kind: "raise", min: 60, max: 990 });
    s = applyAction(s, 2, { type: "raise", to: 60 });
    const la3 = legalActions(s)!; // seat0
    expect(la3.betRange!.min).toBe(90); // 60 + 30
    expect(() => applyAction(s, 0, { type: "raise", to: 89 })).toThrow(IllegalActionError);
  });

  it("翻前最小加注 = 2×大盲，之后按上次加注幅度", () => {
    let s = table3();
    s = startHand(s, rng());
    const la = legalActions(s)!; // seat0, maxBet=10
    expect(la.betRange).toEqual({ kind: "raise", min: 20, max: 1000 });
    s = applyAction(s, 0, { type: "raise", to: 20 });
    const la2 = legalActions(s)!; // seat1
    expect(la2.betRange!.min).toBe(30); // 20 + 10
  });

  it("不完整全下加注不重新开放行动：已行动者只能跟注或弃牌", () => {
    // 三人翻后：1 下注30，2 跟注，0 全下到 40（不足最小加注 60）
    let s = createTable(makeConfig({ maxSeats: 6, smallBlind: 5, bigBlind: 10 }));
    s = sit(s, 0, 50); // 翻前跟注 10 后剩 40
    s = sit(s, 1, 1000);
    s = sit(s, 2, 1000);
    s = startHand(s, rng());
    s = applyAction(s, 0, { type: "call" });
    s = applyAction(s, 1, { type: "call" });
    s = applyAction(s, 2, { type: "check" });
    // 翻后顺序 1,2,0
    s = applyAction(s, 1, { type: "bet", to: 30 });
    s = applyAction(s, 2, { type: "call" });
    const la0 = legalActions(s)!; // seat0 stack=40，只能全下到 40
    expect(la0.betRange).toEqual({ kind: "raise", min: 40, max: 40 });
    s = applyAction(s, 0, { type: "raise", to: 40 }); // 全下，不完整（40-30=10<30）
    // seat0 已全下；seat1、seat2 已行动过 → 被锁，只能 call/fold
    const la1 = legalActions(s)!;
    expect(la1.seat).toBe(1);
    expect(la1.betRange).toBeNull();
    expect(la1.callAmount).toBe(10); // 40-30
    expect(() => applyAction(s, 1, { type: "raise", to: 100 })).toThrow(IllegalActionError);
    s = applyAction(s, 1, { type: "call" });
    const la2 = legalActions(s)!;
    expect(la2.betRange).toBeNull();
    s = applyAction(s, 2, { type: "call" });
    // seat0 全下、seat1/seat2 有筹码 → 进入下一街而不是结束
    expect(hand(s).street).toBe("turn");
  });

  it("未行动过的人在不完整全下后仍可加注", () => {
    // 四人翻后：1 bet30，2 call，3 全下短加注，0 未行动可正常加注
    let s = createTable(makeConfig({ maxSeats: 6, smallBlind: 5, bigBlind: 10 }));
    s = sit(s, 0, 500);
    s = sit(s, 1, 500);
    s = sit(s, 2, 500);
    s = sit(s, 3, 45); // seat3 翻前跟注 10 后剩 35
    s = startHand(s, rng());
    // 翻前顺序：BB(2) 左边 = seat3 先行动
    s = applyAction(s, 3, { type: "call" });
    s = applyAction(s, 0, { type: "call" });
    s = applyAction(s, 1, { type: "call" });
    s = applyAction(s, 2, { type: "check" }); // BB option
    // 翻后顺序：按钮(0) 左边 = seat1
    s = applyAction(s, 1, { type: "bet", to: 30 });
    s = applyAction(s, 2, { type: "call" });
    // seat3 行动：stack=35，betRange 只能全下
    const la3 = legalActions(s)!;
    expect(la3.betRange).toEqual({ kind: "raise", min: 35, max: 35 });
    s = applyAction(s, 3, { type: "raise", to: 35 }); // 不完整全下（35-30=5<30）
    // seat0 未行动过 → 仍可加注到 35+30=65
    const la0 = legalActions(s)!;
    expect(la0.betRange).toEqual({ kind: "raise", min: 65, max: 490 });
    // seat1、seat2 已行动 → 被锁
    s = applyAction(s, 0, { type: "call" });
    const la1 = legalActions(s)!;
    expect(la1.betRange).toBeNull();
    expect(la1.callAmount).toBe(5);
  });

  it("call 金额超过筹码时自动变成跟注全下", () => {
    let s = createTable(makeConfig({ maxSeats: 6, smallBlind: 5, bigBlind: 10 }));
    s = sit(s, 0, 1000);
    s = sit(s, 1, 1000);
    s = sit(s, 2, 15); // seat2 短码
    s = startHand(s, rng());
    s = applyAction(s, 0, { type: "call" });
    s = applyAction(s, 1, { type: "call" });
    // seat2 BB stack=5? 15-10=5，跟注需 0？不对——BB 已下 10，还需 0，check
    // 让 seat0 在翻后下大注逼 seat2 全下跟注：翻前全 call
    s = applyAction(s, 2, { type: "check" });
    // 翻后顺序 1,2,0：seat1 bet 100
    s = applyAction(s, 1, { type: "bet", to: 100 });
    // seat2 stack=5，callAmount=95 → 自动全下跟注 5
    const la = legalActions(s)!;
    expect(la.seat).toBe(2);
    expect(la.callAmount).toBe(5);
    s = applyAction(s, 2, { type: "call" });
    expect(hand(s).streetBet[2]).toBe(5);
    expect(s.seats[2]!.stack).toBe(0);
    expect(hand(s).events.at(-1)).toMatchObject({ type: "action", allIn: true });
  });
});

describe("规则7 动作可用性", () => {
  it("没有下注时只能 check/bet/fold；有下注时只能 fold/call/raise", () => {
    function toFlop(): TableState {
      let s = table3();
      s = startHand(s, rng());
      s = applyAction(s, 0, { type: "call" });
      s = applyAction(s, 1, { type: "call" });
      s = applyAction(s, 2, { type: "check" });
      return s;
    }
    let s = toFlop(); // 无下注
    let la = legalActions(s)!;
    expect(la.canCheck).toBe(true);
    expect(la.callAmount).toBe(0);
    expect(la.betRange!.kind).toBe("bet");
    expect(() => applyAction(s, 1, { type: "call" })).toThrow(IllegalActionError);
    expect(() => applyAction(s, 1, { type: "raise", to: 50 })).toThrow(IllegalActionError);
    expect(() => applyAction(s, 1, { type: "check" })).not.toThrow();
    s = applyAction(s, 1, { type: "check" });
    s = applyAction(s, 2, { type: "bet", to: 20 }); // seat2 下注
    la = legalActions(s)!; // seat0 面对下注
    expect(la.seat).toBe(0);
    expect(la.canCheck).toBe(false);
    expect(la.callAmount).toBe(20);
    expect(la.betRange!.kind).toBe("raise");
    expect(() => applyAction(s, 0, { type: "check" })).toThrow(IllegalActionError);
    expect(() => applyAction(s, 0, { type: "bet", to: 50 })).toThrow(IllegalActionError);
    expect(() => applyAction(s, 0, { type: "call" })).not.toThrow();
  });
});

describe("规则8 全下自动发完公共牌", () => {
  it("所有人全下后自动发完 5 张公共牌并摊牌", () => {
    let s = createTable(CFG());
    s = sit(s, 0, 10);
    s = sit(s, 1, 10);
    s = startHand(s, rng());
    // seat0=SB posts5余5，seat1=BB posts10全下；seat0 call5 全下
    s = applyAction(s, 0, { type: "call" });
    expect(hand(s).finished).toBe(true);
    expect(hand(s).board).toHaveLength(5);
    expect(eventsOfType(s, "board")).toHaveLength(3);
    expect(eventsOfType(s, "showdown")).toHaveLength(2);
    expect(eventsOfType(s, "hand-end")).toHaveLength(1);
  });

  it("只剩一个没全下且下注已平时自动发完", () => {
    let s = createTable(CFG());
    s = sit(s, 0, 1000);
    s = sit(s, 1, 10);
    s = sit(s, 2, 10);
    s = startHand(s, rng());
    s = applyAction(s, 0, { type: "call" });
    s = applyAction(s, 1, { type: "call" }); // seat1 全下
    // seat2 BB stack0 已全下 → 无人能下注 → 直接跑完
    expect(hand(s).finished).toBe(true);
    expect(hand(s).board).toHaveLength(5);
    // seat0 有筹码但没有翻后行动（自动发完）
    const streets = hand(s).events.filter((e) => e.type === "board");
    expect(streets).toHaveLength(3);
  });
});

describe("规则9 未跟注下注退回", () => {
  it("没人跟注的下注退回并产生 uncalled-return", () => {
    function toFlop(): TableState {
      let s = table3();
      s = startHand(s, rng());
      s = applyAction(s, 0, { type: "call" });
      s = applyAction(s, 1, { type: "call" });
      s = applyAction(s, 2, { type: "check" });
      return s;
    }
    let s = toFlop();
    const before = s.seats[1]!.stack;
    s = applyAction(s, 1, { type: "bet", to: 100 });
    s = applyAction(s, 2, { type: "fold" });
    s = applyAction(s, 0, { type: "fold" });
    expect(hand(s).finished).toBe(true);
    const evs = eventsOfType(s, "uncalled-return");
    expect(evs).toEqual([{ type: "uncalled-return", seat: 1, amount: 100 }]);
    // seat1 投入 100 又退回 100，最终拿走底池 30
    expect(s.seats[1]!.stack).toBe(before - 100 + 100 + 30);
  });

  it("全下多出的部分退回", () => {
    // seat2 短码跟注不满，seat1 多下注的部分退回
    let s = createTable(makeConfig({ maxSeats: 6, smallBlind: 5, bigBlind: 10 }));
    s = sit(s, 0, 1000);
    s = sit(s, 1, 1000);
    s = sit(s, 2, 110);
    s = startHand(s, rng());
    s = applyAction(s, 0, { type: "call" });
    s = applyAction(s, 1, { type: "call" });
    s = applyAction(s, 2, { type: "check" }); // BB option
    // 翻后顺序 1,2,0：seat1 下注 500，seat2 只能全下跟注 100
    s = applyAction(s, 1, { type: "bet", to: 500 });
    s = applyAction(s, 2, { type: "call" }); // 全下跟注
    s = applyAction(s, 0, { type: "fold" });
    expect(hand(s).finished).toBe(true);
    // seat1 投入 510（含翻前 10），seat2 只有 110 → 退回 400
    const rets = eventsOfType(s, "uncalled-return");
    expect(rets).toEqual([{ type: "uncalled-return", seat: 1, amount: 400 }]);
    expect(totalChips(s)).toBe(2110);
  });
});

describe("规则10 边池与平分", () => {
  it("三人不同深度全下产生边池，弃牌者筹码留池但不能赢", () => {
    // stacks: seat0=100, seat1=50, seat2=30；盲注 seat1=SB seat2=BB
    let s = createTable(CFG());
    s = sit(s, 0, 100);
    s = sit(s, 1, 50);
    s = sit(s, 2, 30);
    const order = dealOrderFor([0, 1, 2], 0);
    const deck = holeDeck({
      dealOrder: order,
      holes: { 0: ["As", "Ah"], 1: ["Kd", "Kc"], 2: ["2c", "3d"] },
      board: cards("Ts4d7c2hJs"), // 杂色无顺子，AA 最大
    });
    s = startHand(s, rng(), { deck });
    // seat0 raise all-in 100
    s = applyAction(s, 0, { type: "raise", to: 100 });
    // seat1 call all-in 50
    s = applyAction(s, 1, { type: "call" });
    // seat2 call all-in 30
    s = applyAction(s, 2, { type: "call" });
    expect(hand(s).finished).toBe(true);
    // 边池：levels 30,50,100 → 三个池（30 层 3 人、50 层 2 人、100 层 1 人已退回）
    // uncalled: 顶层 100 独一份 → 退回 50
    const rets = eventsOfType(s, "uncalled-return");
    expect(rets).toEqual([{ type: "uncalled-return", seat: 0, amount: 50 }]);
    // 池：0-30:90, 30-50:40 → potIndex0=90(3人), potIndex1=40(2人: seat0,seat1)
    // seat0 AA 最大 → 赢全部
    const awards = eventsOfType(s, "award");
    expect(awards.filter((e) => e.type === "award").every((e) => e.type === "award" && e.seat === 0)).toBe(true);
    expect(awards).toHaveLength(2);
    expect(s.seats[0]!.stack).toBe(180); // 50 退回 + 130 奖金
    expect(s.seats[1]!.stack).toBe(0);
    expect(s.seats[2]!.stack).toBe(0);
    expect(totalChips(s)).toBe(180);
  });

  it("平分底池奇数筹码按按钮左边顺时针第一个赢家优先", () => {
    // seat0=A, seat1=B(stack7 短), seat2=C；B 翻前弃牌留 5 筹码死钱
    let s = createTable(CFG());
    s = sit(s, 0, 100, "A");
    s = sit(s, 1, 7, "B");
    s = sit(s, 2, 100, "C");
    const order = dealOrderFor([0, 1, 2], 0); // [1,2,0]
    const deck = holeDeck({
      dealOrder: order,
      holes: { 0: ["2c", "3d"], 1: ["7c", "8c"], 2: ["4c", "5d"] },
      board: cards("AsAhKdKcQh"), // 双对 A,A,K,K,Q —— A、C 平分
    });
    s = startHand(s, rng(), { deck });
    s = applyAction(s, 0, { type: "call" }); // A call 10
    s = applyAction(s, 1, { type: "fold" }); // B 弃牌，留下 5 死钱
    s = applyAction(s, 2, { type: "check" }); // C BB option
    // 翻后双方过牌到摊牌
    while (!hand(s).finished) {
      const la = legalActions(s)!;
      s = applyAction(s, la.seat, { type: la.canCheck ? "check" : "call" });
    }
    // 池：potIndex0 = 5*3=15（A,B死,C 都有份），potIndex1 = 5*2=10（A,C）
    // A、C 平分 pot0=15 → 奇数筹码给按钮(0)左边顺时针第一个赢家 = seat2
    const awards = eventsOfType(s, "award").filter((e) => e.type === "award");
    const pot0 = awards.filter((e) => e.type === "award" && e.potIndex === 0);
    expect(pot0).toEqual([
      { type: "award", seat: 2, amount: 8, potIndex: 0 },
      { type: "award", seat: 0, amount: 7, potIndex: 0 },
    ]);
    const pot1 = awards.filter((e) => e.type === "award" && e.potIndex === 1);
    expect(pot1).toEqual([
      { type: "award", seat: 2, amount: 5, potIndex: 1 },
      { type: "award", seat: 0, amount: 5, potIndex: 1 },
    ]);
    // B 不亮牌
    expect(eventsOfType(s, "showdown").map((e) => (e.type === "showdown" ? e.seat : -1)).sort()).toEqual([0, 2]);
    expect(totalChips(s)).toBe(207);
  });
});

describe("规则11 摊牌", () => {
  it("摊牌时所有在手的人亮牌，顺序为 showdown→award→hand-end", () => {
    let s = table3();
    const order = dealOrderFor([0, 1, 2], 0);
    const deck = holeDeck({
      dealOrder: order,
      holes: { 0: ["As", "Kd"], 1: ["2c", "3d"], 2: ["4h", "5s"] },
      board: cards("6c7d8h9sTc"),
    });
    s = startHand(s, rng(), { deck });
    while (!hand(s).finished) {
      const la = legalActions(s)!;
      s = applyAction(s, la.seat, { type: la.canCheck ? "check" : "call" });
    }
    const types = hand(s).events.map((e) => e.type);
    const sd = types.lastIndexOf("showdown");
    const aw = types.indexOf("award");
    const he = types.indexOf("hand-end");
    expect(sd).toBeGreaterThan(-1);
    expect(aw).toBeGreaterThan(sd);
    expect(he).toBeGreaterThan(aw);
    expect(eventsOfType(s, "showdown")).toHaveLength(3);
  });

  it("没摊牌就结束的手不亮任何底牌", () => {
    let s = table3();
    s = startHand(s, rng());
    s = applyAction(s, 0, { type: "fold" });
    s = applyAction(s, 1, { type: "fold" });
    expect(hand(s).finished).toBe(true);
    expect(eventsOfType(s, "showdown")).toHaveLength(0);
    expect(eventsOfType(s, "award").length).toBeGreaterThan(0);
  });
});

describe("规则12 筹码守恒（场景级）", () => {
  it("每手结束后桌上筹码总和不变", () => {
    const rng2 = seededRng(123);
    let s = table3(777);
    for (let i = 0; i < 20; i++) {
      s = startHand(s, rng2);
      const before = totalChips(s);
      s = autoPlay(s, rng2);
      expect(totalChips(s)).toBe(before);
      expect(hand(s).finished).toBe(true);
    }
  });
});

describe("规则13 纯函数", () => {
  function deepFreeze(x: unknown): void {
    if (x && typeof x === "object") {
      for (const v of Object.values(x)) deepFreeze(v);
      Object.freeze(x);
    }
  }

  it("输入状态不被修改（freeze 后调用各 API）", () => {
    let s = table3();
    s = startHand(s, rng());
    s = applyAction(s, 0, { type: "call" });
    const before = JSON.stringify(s);
    deepFreeze(s);
    const la = legalActions(s)!;
    const next = applyAction(s, la.seat, randomAction(la, seededRng(1)));
    observe(s, la.seat);
    handHistory(s);
    expect(JSON.stringify(s)).toBe(before);
    expect(next).not.toBe(s);
    expect(next.hand).not.toBe(s.hand);
  });

  it("sitDown/standUp/setSittingOut 不修改输入", () => {
    let s = createTable(CFG());
    const before = JSON.stringify(s);
    const s2 = sit(s, 0);
    expect(JSON.stringify(s)).toBe(before);
    expect(() => standUp(s2, 0)).not.toThrow();
    const s3 = setSittingOut(sit(s, 0), 0, true);
    expect(s3.seats[0]!.sittingOut).toBe(true);
    expect(sit(s, 0).seats[0]!.sittingOut).toBe(false);
  });
});

describe("规则14 observe 公平性", () => {
  it("只能看到自己的底牌；他人底牌只在 showdown 事件出现", () => {
    let s = table3();
    const order = dealOrderFor([0, 1, 2], 0);
    const deck = holeDeck({
      dealOrder: order,
      holes: { 0: ["As", "Kd"], 1: ["2c", "3d"], 2: ["4h", "5s"] },
      board: cards("6c7d8h9sTc"),
    });
    s = startHand(s, rng(), { deck });
    const h0 = hand(s).holeCards[0]!;
    const obs0 = observe(s, 0);
    expect(obs0.holeCards).toEqual(h0);
    const json0 = JSON.stringify(obs0);
    // 其他人的底牌不出现
    for (const seat of [1, 2]) {
      for (const c of hand(s).holeCards[seat]!) {
        expect(json0).not.toContain(`"${c}"`);
      }
    }
    // 未发出的牌不出现：牌堆剩余 + 未翻公共牌
    const unseen = new Set<string>(FULL_DECK.map(String));
    for (const hc of hand(s).holeCards) {
      if (!hc) continue;
      for (const c of hc) unseen.delete(c);
    }
    for (const c of hand(s).board) unseen.delete(c);
    for (const c of unseen) expect(json0).not.toContain(`"${c}"`);
    // legal 只在轮到自己时非空（翻前 toAct=0）
    expect(obs0.legal).not.toBeNull();
    expect(obs0.legal!.seat).toBe(0);
  });

  it("轮到自己时 legal 非空；不在本手的座位 holeCards 为 null", () => {
    let s = table3();
    s = sitDown(s, 3, { playerId: "z", name: "z", stack: 500 });
    s = setSittingOut(s, 3, true); // 坐出不参与本手
    s = startHand(s, rng());
    const toAct = hand(s).toAct!;
    const obs = observe(s, toAct);
    expect(obs.legal).not.toBeNull();
    expect(obs.legal!.seat).toBe(toAct);
    // seat3 没参与本手
    expect(observe(s, 3).holeCards).toBeNull();
    // 其他座位 legal 为 null
    for (const seat of [0, 1, 2]) {
      if (seat !== toAct) expect(observe(s, seat).legal).toBeNull();
    }
    // pot = 已入池 + 本街下注
    expect(obs.pot).toBe(hand(s).pot + hand(s).streetBet.reduce((a, b) => a + b, 0));
  });

  it("摊牌后他人底牌通过 showdown 事件可见", () => {
    let s = table3();
    s = startHand(s, rng());
    while (!hand(s).finished) {
      const la = legalActions(s)!;
      s = applyAction(s, la.seat, { type: la.canCheck ? "check" : "call" });
    }
    const obs = observe(s, 0);
    const shown = new Set<string>();
    for (const e of obs.events) if (e.type === "showdown") for (const c of e.cards) shown.add(c);
    for (const seat of [1, 2]) {
      for (const c of hand(s).holeCards[seat]!) {
        expect(shown.has(c)).toBe(true);
        expect(JSON.stringify(obs)).toContain(`"${c}"`);
      }
    }
    expect(obs.toAct).toBeNull();
    expect(obs.legal).toBeNull();
  });
});

describe("非法动作", () => {
  it("不是你行动 / 金额低于最小 / 高于筹码 / 手结束后行动 均被拒", () => {
    let s = table3();
    s = startHand(s, rng());
    // toAct=0，seat1 不能行动
    expect(() => applyAction(s, 1, { type: "fold" })).toThrow(IllegalActionError);
    // seat0 raise to=5 低于最小 20
    expect(() => applyAction(s, 0, { type: "raise", to: 5 })).toThrow(IllegalActionError);
    // seat0 raise to=2000 高于筹码（maxTo=1000）
    expect(() => applyAction(s, 0, { type: "raise", to: 2000 })).toThrow(IllegalActionError);
    // 打完一手后不能再行动
    s = autoPlay(s, rng());
    expect(hand(s).finished).toBe(true);
    expect(() => applyAction(s, hand(s).button, { type: "fold" })).toThrow(IllegalActionError);
    // legalActions 在结束后为 null
    expect(legalActions(s)).toBeNull();
  });

  it("startHand 在手牌未结束时抛错；sitDown 占座、standUp 局中抛错", () => {
    let s = table3();
    s = startHand(s, rng());
    expect(() => startHand(s, rng())).toThrow();
    expect(() => sitDown(s, 0, { playerId: "x", name: "x", stack: 1 })).toThrow();
    expect(() => standUp(s, 0)).toThrow();
    s = autoPlay(s, rng());
    const s2 = standUp(s, 0);
    expect(s2.seats[0]).toBeNull();
  });
});

describe("handHistory", () => {
  it("记录底牌、公共牌、事件与起止筹码", () => {
    let s = table3(500);
    s = startHand(s, rng());
    const hh = handHistory(s);
    expect(hh.id).toBe(1);
    expect(Object.keys(hh.startingStacks).sort()).toEqual(["0", "1", "2"]);
    expect(hh.startingStacks[0]).toBe(500);
    s = autoPlay(s, rng());
    const hh2 = handHistory(s);
    expect(hh2.board.length).toBeGreaterThanOrEqual(3);
    const total = Object.values(hh2.finalStacks).reduce((a, b) => a + b, 0);
    expect(total).toBe(1500);
  });
});
