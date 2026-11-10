// 统计口径测试：手工构造 PublicHandRecord，逐项验证每个指标的分子分母。
import { describe, expect, it } from "vitest";
import type { Action, PublicEvent, SeatIndex } from "@pp/engine";
import { computeStats, StatsTracker } from "../src/index";
import type { PublicHandRecord } from "../src/index";

const BB = 10;

function rec(events: PublicEvent[], id = 1): PublicHandRecord {
  return { handId: id, button: 5, bigBlind: BB, events };
}

function start(seats: SeatIndex[], stack = 1000, id = 1): PublicEvent {
  return {
    type: "hand-start",
    handId: id,
    button: 5,
    seats: seats.map((seat) => ({ seat, playerId: `p${seat}`, stack })),
  };
}

function blinds(sbSeat: SeatIndex, bbSeat: SeatIndex, sb = 5, bb = 10): PublicEvent[] {
  return [
    { type: "post-blind", seat: sbSeat, kind: "sb", amount: sb },
    { type: "post-blind", seat: bbSeat, kind: "bb", amount: bb },
  ];
}

function act(seat: SeatIndex, street: "preflop" | "flop" | "turn" | "river", action: Action, committed: number): PublicEvent {
  return { type: "action", seat, street, action, committed, allIn: false };
}

const END = (id = 1): PublicEvent => ({ type: "hand-end", handId: id });

describe("computeStats 口径", () => {
  it("全弃到大盲：大盲免费赢牌不算 VPIP，也不摊牌不进 WTSD", () => {
    // 6 人桌：0=UTG 1=HJ 2=CO 3=BTN 4=SB 5=BB，按钮=5（记录里的 button 字段是上一手按钮不重要，只用事件）
    const r = rec([
      start([0, 1, 2, 3, 4, 5]),
      ...blinds(4, 5),
      act(0, "preflop", { type: "fold" }, 0),
      act(1, "preflop", { type: "fold" }, 0),
      act(2, "preflop", { type: "fold" }, 0),
      act(3, "preflop", { type: "fold" }, 0),
      act(4, "preflop", { type: "fold" }, 5),
      { type: "award", seat: 5, amount: 15, potIndex: 0 },
      END(),
    ]);
    const s5 = computeStats([r], 5);
    expect(s5.hands).toBe(1);
    expect(s5.vpip).toEqual({ num: 0, den: 1, value: 0 });
    // 净赢 15（盲注 10 投入 + 收回 5 死钱... award 15 - 投入 10 = +5）
    expect(s5.bbPer100.net).toBe(5);
    expect(s5.wtsd).toEqual({ num: 0, den: 0, value: null }); // 没看到翻牌
    expect(s5.wsd).toEqual({ num: 0, den: 0, value: null });

    const s4 = computeStats([r], 4); // 小盲弃牌：下盲注不算 VPIP
    expect(s4.vpip.value).toBe(0);
    expect(s4.bbPer100.net).toBe(-5);
  });

  it("limp 算 VPIP 不算 PFR；开池加注两者都算", () => {
    const clean = rec([
      start([0, 1, 2, 3, 4, 5]),
      ...blinds(4, 5),
      act(0, "preflop", { type: "call" }, 10), // UTG limp
      act(1, "preflop", { type: "fold" }, 0),
      act(2, "preflop", { type: "raise", to: 30 }, 30), // CO 开池加注（前面有 limper 也算 raise）
      act(3, "preflop", { type: "fold" }, 0),
      act(4, "preflop", { type: "fold" }, 5),
      act(5, "preflop", { type: "call" }, 30), // BB 跟注
      act(0, "preflop", { type: "call" }, 30), // UTG 跟注
      { type: "board", street: "flop", cards: ["Ah", "Kd", "5c"] },
      act(5, "flop", { type: "check" }, 0),
      act(0, "flop", { type: "check" }, 0),
      act(2, "flop", { type: "bet", to: 40 }, 40), // CO cbet
      act(5, "flop", { type: "fold" }, 0), // BB 弃牌
      act(0, "flop", { type: "call" }, 40),
      { type: "board", street: "turn", cards: ["2h"] },
      act(0, "turn", { type: "check" }, 0),
      act(2, "turn", { type: "bet", to: 80 }, 80),
      act(0, "turn", { type: "fold" }, 0),
      { type: "award", seat: 2, amount: 255, potIndex: 0 },
      END(),
    ]);

    const utg = computeStats([clean], 0);
    expect(utg.vpip).toEqual({ num: 1, den: 1, value: 1 }); // limp 算 VPIP
    expect(utg.pfr).toEqual({ num: 0, den: 1, value: 0 }); // limp 不算 PFR
    expect(utg.wtsd).toEqual({ num: 0, den: 1, value: 0 }); // 看了翻牌没摊牌
    expect(utg.foldToCbet).toEqual({ num: 0, den: 1, value: 0 }); // 面对 cbet 跟了
    expect(utg.af).toEqual({ num: 0, den: 1, value: 0 }); // 翻后 1 次 call

    const co = computeStats([clean], 2);
    expect(co.vpip).toEqual({ num: 1, den: 1, value: 1 });
    expect(co.pfr).toEqual({ num: 1, den: 1, value: 1 });
    expect(co.cbet).toEqual({ num: 1, den: 1, value: 1 }); // 翻牌第一个下注 = cbet
    expect(co.af).toEqual({ num: 2, den: 0, value: null }); // bet+bet，无 call → null

    const bb = computeStats([clean], 5);
    expect(bb.vpip).toEqual({ num: 1, den: 1, value: 1 }); // 跟注算 VPIP
    expect(bb.foldToCbet).toEqual({ num: 1, den: 1, value: 1 }); // 面对 cbet 弃牌
    expect(bb.wtsd).toEqual({ num: 0, den: 1, value: 0 }); // 看了翻牌，弃牌没摊牌
  });

  it("3bet 机会：面对恰好一次加注且能再加注；limper 跟注后面对加注也有 3bet 机会", () => {
    const r = rec([
      start([0, 1, 2, 3, 4, 5]),
      ...blinds(4, 5),
      act(0, "preflop", { type: "raise", to: 25 }, 25), // UTG 开池
      act(1, "preflop", { type: "raise", to: 75 }, 75), // HJ 3bet
      act(2, "preflop", { type: "fold" }, 0), // CO 面对两次加注 → 不是 3bet 机会
      act(3, "preflop", { type: "fold" }, 0),
      act(4, "preflop", { type: "fold" }, 5),
      act(5, "preflop", { type: "fold" }, 10),
      act(0, "preflop", { type: "fold" }, 25), // 开池者弃牌 → foldToThreeBet
      { type: "uncalled-return", seat: 1, amount: 50 },
      { type: "award", seat: 1, amount: 60, potIndex: 0 },
      END(),
    ]);
    const hj = computeStats([r], 1);
    expect(hj.threeBet).toEqual({ num: 1, den: 1, value: 1 });
    expect(hj.pfr.value).toBe(1);
    // 净：投入 75，退回 50，award 60 → +35
    expect(hj.bbPer100.net).toBe(35);

    const utg = computeStats([r], 0);
    expect(utg.threeBet).toEqual({ num: 0, den: 0, value: null }); // 他面对的是第二次加注
    expect(utg.foldToThreeBet).toEqual({ num: 1, den: 1, value: 1 });
    expect(utg.bbPer100.net).toBe(-25);

    const co = computeStats([r], 2);
    expect(co.threeBet).toEqual({ num: 0, den: 0, value: null }); // 面对 2 次加注，不是 3bet 机会
  });

  it("limp-reraise 算 3bet；开池者跟注 3bet 不算 foldToThreeBet", () => {
    const r = rec([
      start([0, 1, 2, 3, 4, 5]),
      ...blinds(4, 5),
      act(0, "preflop", { type: "call" }, 10), // UTG limp
      act(1, "preflop", { type: "raise", to: 30 }, 30), // HJ 加注
      act(2, "preflop", { type: "fold" }, 0),
      act(3, "preflop", { type: "fold" }, 0),
      act(4, "preflop", { type: "fold" }, 5),
      act(5, "preflop", { type: "fold" }, 10),
      act(0, "preflop", { type: "raise", to: 90 }, 90), // UTG limp-reraise = 3bet
      act(1, "preflop", { type: "call" }, 90), // 开池者跟注 3bet
      { type: "board", street: "flop", cards: ["Ah", "Kd", "5c"] },
      act(0, "flop", { type: "bet", to: 60 }, 60), // UTG 是最后加注者 → cbet
      act(1, "flop", { type: "fold" }, 0),
      { type: "award", seat: 0, amount: 300, potIndex: 0 },
      END(),
    ]);
    const utg = computeStats([r], 0);
    expect(utg.threeBet).toEqual({ num: 1, den: 1, value: 1 }); // limp 后再加注仍算 3bet
    expect(utg.cbet).toEqual({ num: 1, den: 1, value: 1 });
    expect(utg.vpip.value).toBe(1);

    const hj = computeStats([r], 1);
    expect(hj.foldToThreeBet).toEqual({ num: 0, den: 1, value: 0 }); // 开池后跟注 ≠ fold
    expect(hj.foldToCbet).toEqual({ num: 1, den: 1, value: 1 });
  });

  it("WTSD/WSD：看到翻牌且摊牌的手才算；摊牌获奖才算赢", () => {
    const r = rec([
      start([0, 1, 4, 5]),
      ...blinds(4, 5),
      act(0, "preflop", { type: "call" }, 10),
      act(1, "preflop", { type: "call" }, 10),
      act(4, "preflop", { type: "fold" }, 5),
      act(5, "preflop", { type: "check" }, 10), // BB 免费过牌
      { type: "board", street: "flop", cards: ["Ah", "Kd", "5c"] },
      act(5, "flop", { type: "check" }, 0),
      act(0, "flop", { type: "check" }, 0),
      act(1, "flop", { type: "check" }, 0),
      { type: "board", street: "turn", cards: ["2h"] },
      act(5, "turn", { type: "check" }, 0),
      act(0, "turn", { type: "check" }, 0),
      act(1, "turn", { type: "check" }, 0),
      { type: "board", street: "river", cards: ["3d"] },
      act(5, "river", { type: "check" }, 0),
      act(0, "river", { type: "check" }, 0),
      act(1, "river", { type: "check" }, 0),
      { type: "showdown", seat: 5, cards: ["7h", "8h"] },
      { type: "showdown", seat: 0, cards: ["As", "Qd"] },
      { type: "showdown", seat: 1, cards: ["Jh", "Th"] },
      { type: "award", seat: 0, amount: 30, potIndex: 0 },
      END(),
    ]);
    const s0 = computeStats([r], 0);
    expect(s0.wtsd).toEqual({ num: 1, den: 1, value: 1 });
    expect(s0.wsd).toEqual({ num: 1, den: 1, value: 1 });
    expect(s0.bbPer100.net).toBe(20); // 投入 10，赢 30

    const s1 = computeStats([r], 1);
    expect(s1.wtsd).toEqual({ num: 1, den: 1, value: 1 });
    expect(s1.wsd).toEqual({ num: 0, den: 1, value: 0 }); // 摊牌输了

    const s5 = computeStats([r], 5);
    expect(s5.vpip).toEqual({ num: 0, den: 1, value: 0 }); // BB 免费 check 不算 VPIP
    expect(s5.wtsd.value).toBe(1);
    expect(s5.wsd.value).toBe(0);
    expect(s5.bbPer100.net).toBe(-10);

    const s4 = computeStats([r], 4);
    expect(s4.wtsd).toEqual({ num: 0, den: 0, value: null }); // 翻前弃牌，没看翻牌
  });

  it("cbet 机会只在翻牌圈第一注、翻前最后加注者身上", () => {
    const r = rec([
      start([0, 1, 4, 5]),
      ...blinds(4, 5),
      act(0, "preflop", { type: "raise", to: 25 }, 25), // UTG 开池
      act(1, "preflop", { type: "call" }, 25),
      act(4, "preflop", { type: "fold" }, 5),
      act(5, "preflop", { type: "call" }, 25),
      { type: "board", street: "flop", cards: ["Ah", "Kd", "5c"] },
      act(5, "flop", { type: "bet", to: 30 }, 30), // BB 先下注（donk）→ 不是 cbet
      act(0, "flop", { type: "call" }, 30), // 开池者面对 donk 注，不是 cbet 机会
      act(1, "flop", { type: "fold" }, 0), // 面对的不是 cbet（第一注不是开池者下的）
      { type: "board", street: "turn", cards: ["2h"] },
      act(5, "turn", { type: "check" }, 0),
      act(0, "turn", { type: "bet", to: 50 }, 50), // 转牌下注不是 cbet
      act(5, "turn", { type: "fold" }, 0),
      { type: "award", seat: 0, amount: 155, potIndex: 0 },
      END(),
    ]);
    const s0 = computeStats([r], 0);
    expect(s0.cbet).toEqual({ num: 0, den: 0, value: null }); // 没有 cbet 机会
    const s5 = computeStats([r], 5);
    expect(s5.cbet).toEqual({ num: 0, den: 0, value: null }); // BB 不是翻前加注者
    const s1 = computeStats([r], 1);
    expect(s1.foldToCbet).toEqual({ num: 0, den: 0, value: null }); // 面对的不是 cbet
  });

  it("溜入底池没人 cbet；af 只算翻后动作", () => {
    const r = rec([
      start([0, 1, 4, 5]),
      ...blinds(4, 5),
      act(0, "preflop", { type: "call" }, 10),
      act(1, "preflop", { type: "call" }, 10),
      act(4, "preflop", { type: "call" }, 10), // SB 补齐
      act(5, "preflop", { type: "check" }, 10),
      { type: "board", street: "flop", cards: ["Ah", "Kd", "5c"] },
      act(5, "flop", { type: "bet", to: 20 }, 20), // 无人是翻前加注者 → 不是 cbet
      act(0, "flop", { type: "raise", to: 60 }, 60),
      act(1, "flop", { type: "fold" }, 0),
      act(4, "flop", { type: "fold" }, 0),
      act(5, "flop", { type: "call" }, 60),
      { type: "board", street: "turn", cards: ["2h"] },
      act(5, "turn", { type: "check" }, 0),
      act(0, "turn", { type: "check" }, 0),
      { type: "board", street: "river", cards: ["3d"] },
      act(5, "river", { type: "check" }, 0),
      act(0, "river", { type: "check" }, 0),
      { type: "showdown", seat: 5, cards: ["7h", "8h"] },
      { type: "showdown", seat: 0, cards: ["As", "Qd"] },
      { type: "award", seat: 0, amount: 140, potIndex: 0 },
      END(),
    ]);
    const s5 = computeStats([r], 5);
    expect(s5.cbet).toEqual({ num: 0, den: 0, value: null });
    expect(s5.af).toEqual({ num: 1, den: 1, value: 1 }); // bet + call → af = 1
    const s0 = computeStats([r], 0);
    expect(s0.af).toEqual({ num: 1, den: 0, value: null }); // raise 无 call → null
    const s1 = computeStats([r], 1);
    expect(s1.af).toEqual({ num: 0, den: 0, value: null });
  });

  it("bbPer100：净输赢 = award + uncalled-return − 投入", () => {
    const r = rec([
      start([0, 1]),
      ...blinds(0, 1, 5, 10), // 单挑：0=SB(也是按钮) 1=BB
      act(0, "preflop", { type: "raise", to: 30 }, 30),
      act(1, "preflop", { type: "raise", to: 100 }, 100),
      act(0, "preflop", { type: "call" }, 100),
      { type: "board", street: "flop", cards: ["Ah", "Kd", "5c"] },
      act(1, "flop", { type: "bet", to: 100 }, 100),
      act(0, "flop", { type: "raise", to: 300 }, 300),
      act(1, "flop", { type: "fold" }, 0),
      { type: "uncalled-return", seat: 0, amount: 200 },
      { type: "award", seat: 0, amount: 400, potIndex: 0 },
      END(),
    ]);
    const s0 = computeStats([r], 0);
    // 投入 100(preflop) + 300(flop) = 400；return 200；award 400 → 净 +200
    expect(s0.bbPer100.net).toBe(200);
    expect(s0.bbPer100.value).toBe(2000); // +200 筹码 / 10bb / 1 手 * 100 = 2000 bb/100
    const s1 = computeStats([r], 1);
    expect(s1.bbPer100.net).toBe(-200); // 投入 100+100，无收获
    expect(s1.wtsd.value).toBe(0); // 看了翻牌没摊牌
  });

  it("StatsTracker 增量结果与 computeStats 一致；没发到牌的手不算 hands", () => {
    const r1 = rec([start([0, 1]), ...blinds(0, 1), act(0, "preflop", { type: "call" }, 10), act(1, "preflop", { type: "check" }, 10), END(1)], 1);
    const r2 = rec([start([0, 2]), ...blinds(0, 2), act(0, "preflop", { type: "raise", to: 25 }, 25), act(2, "preflop", { type: "fold" }, 10), { type: "award", seat: 0, amount: 35, potIndex: 0 }, END(2)], 2);
    const t = new StatsTracker(1);
    t.add(r1);
    t.add(r2); // 座位 1 没参与这手
    const inc = t.stats();
    const batch = computeStats([r1, r2], 1);
    expect(inc.hands).toBe(1);
    expect(inc).toEqual(batch);
  });
});
