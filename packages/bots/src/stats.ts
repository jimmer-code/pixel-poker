// 公开统计：只用 PublicEvent 重放一手牌，算出单个座位的 PlayerStats。
// Bot 也用它做对手建模（PLAN 6.4.1：只统计玩家看得见的信息）。
import type { PublicEvent, SeatIndex, Street } from "@pp/engine";
import type { PlayerStats, PublicHandRecord, Ratio } from "./types";

interface Counters {
  hands: number;
  vpip: number; // 分子；分母恒为 hands
  pfr: number;
  threeBetOpp: number;
  threeBet: number;
  foldTo3bOpp: number;
  foldTo3b: number;
  cbetOpp: number;
  cbet: number;
  foldCbetOpp: number;
  foldCbet: number;
  afBetRaise: number;
  afCall: number;
  sawFlop: number;
  wtsd: number;
  wsdDen: number;
  wsd: number;
  netChips: number;
}

function emptyCounters(): Counters {
  return {
    hands: 0,
    vpip: 0,
    pfr: 0,
    threeBetOpp: 0,
    threeBet: 0,
    foldTo3bOpp: 0,
    foldTo3b: 0,
    cbetOpp: 0,
    cbet: 0,
    foldCbetOpp: 0,
    foldCbet: 0,
    afBetRaise: 0,
    afCall: 0,
    sawFlop: 0,
    wtsd: 0,
    wsdDen: 0,
    wsd: 0,
    netChips: 0,
  };
}

function ratio(num: number, den: number): Ratio {
  return { num, den, value: den === 0 ? null : num / den };
}

function toStats(c: Counters, bigBlind: number): PlayerStats {
  return {
    hands: c.hands,
    vpip: ratio(c.vpip, c.hands),
    pfr: ratio(c.pfr, c.hands),
    threeBet: ratio(c.threeBet, c.threeBetOpp),
    foldToThreeBet: ratio(c.foldTo3b, c.foldTo3bOpp),
    cbet: ratio(c.cbet, c.cbetOpp),
    foldToCbet: ratio(c.foldCbet, c.foldCbetOpp),
    af: ratio(c.afBetRaise, c.afCall),
    wtsd: ratio(c.wtsd, c.sawFlop),
    wsd: ratio(c.wsd, c.wsdDen),
    bbPer100: {
      net: c.netChips,
      value: c.hands === 0 ? null : (c.netChips / bigBlind / c.hands) * 100,
    },
  };
}

// ---------- 单体重放 ----------

interface SeatTmp {
  inHand: boolean;   // 发到牌且未弃牌
  folded: boolean;
  stack: number;     // 此刻桌面剩余筹码（含 uncalled-return 退回）
  committed: number; // 本手累计投入（含盲注，未扣退回）
  streetBet: number; // 本街已下注
  acted: boolean;    // 本街是否已主动行动过
  raiseLocked: boolean; // 被「不完整全下」锁住加注权
}

const POSTFLOP = new Set<Street>(["flop", "turn", "river"]);

/**
 * 用公开事件重放一手牌，更新 c。
 * 与引擎 internal.ts 的下注轮状态保持同一套口径（maxBet / raiseInc / 不完整全下锁），
 * 这样才能只从公开事件推出「当时能不能再加注」。
 */
function replay(rec: PublicHandRecord, seat: SeatIndex, c: Counters): void {
  const bb = rec.bigBlind;
  const seats = new Map<SeatIndex, SeatTmp>();
  let street: Street = "preflop";
  let maxBet = 0; // 本街当前最高下注（含翻前盲注）
  let raiseInc = bb; // 本街最小加注增量
  let preflopRaises = 0;
  let preflopRaiseOrder: SeatIndex[] = [];
  let lastPreflopRaiser: SeatIndex | null = null;
  let flopFirstAggressor: SeatIndex | null = null; // 翻牌圈第一个下注/加注的人
  let flopAggActions = 0; // 翻牌圈 bet+raise 总次数
  let sawFlop = false;
  let reachedShowdown = false;
  let awardSum = 0;
  let returnSum = 0;
  let invested = 0;
  let vpipHand = false;
  let pfrHand = false;

  const me = (): SeatTmp | undefined => seats.get(seat);

  for (const e of rec.events) {
    switch (e.type) {
      case "hand-start": {
        const inSeats = e.seats.some((x) => x.seat === seat);
        if (!inSeats) return; // 这手没发到牌，不算 hands
        c.hands++;
        for (const x of e.seats) {
          seats.set(x.seat, {
            inHand: true,
            folded: false,
            stack: x.stack,
            committed: 0,
            streetBet: 0,
            acted: false,
            raiseLocked: false,
          });
        }
        break;
      }
      case "post-blind": {
        const st = seats.get(e.seat);
        if (!st) break;
        st.committed += e.amount;
        st.streetBet += e.amount;
        st.stack -= e.amount;
        if (e.seat === seat) invested += e.amount;
        if (st.streetBet > maxBet) maxBet = st.streetBet;
        break;
      }
      case "board": {
        street = e.street;
        for (const st of seats.values()) {
          st.streetBet = 0;
          st.acted = false;
          st.raiseLocked = false;
        }
        maxBet = 0;
        raiseInc = bb;
        if (e.street === "flop" && me()?.inHand) {
          sawFlop = true;
          c.sawFlop++;
        }
        break;
      }
      case "uncalled-return": {
        const st = seats.get(e.seat);
        if (!st) break;
        st.stack += e.amount;
        st.committed -= e.amount;
        st.streetBet -= e.amount;
        if (e.seat === seat) returnSum += e.amount;
        break;
      }
      case "showdown": {
        if (e.seat === seat) {
          reachedShowdown = true;
          c.wsdDen++;
        }
        break;
      }
      case "award": {
        if (e.seat === seat) awardSum += e.amount;
        break;
      }
      case "hand-end":
        break;
      case "action": {
        const st = seats.get(e.seat);
        if (!st) break;
        const isTarget = e.seat === seat;
        const callAmount = Math.max(0, maxBet - st.streetBet);
        const facingBet = callAmount > 0;
        const canRaise = st.stack - callAmount > 0 && !st.raiseLocked;

        // —— 决策点统计（先判定，再应用动作）——
        if (isTarget) {
          if (e.street === "preflop") {
            if (e.action.type === "call" || e.action.type === "bet" || e.action.type === "raise") {
              vpipHand = true;
            }
            if (e.action.type === "raise") pfrHand = true;
            // 3bet 机会：恰好一手加注在前面，且自己还能再加注
            if (preflopRaises === 1 && canRaise) {
              c.threeBetOpp++;
              if (e.action.type === "raise") c.threeBet++;
            }
            // 被 3bet 机会：开池者（第一次加注）面对恰好第二次加注
            if (preflopRaises === 2 && preflopRaiseOrder[0] === seat) {
              c.foldTo3bOpp++;
              if (e.action.type === "fold") c.foldTo3b++;
            }
          } else if (e.street === "flop") {
            // cbet 机会：自己是翻前最后加注者，且翻牌圈还没人下注
            if (seat === lastPreflopRaiser && flopAggActions === 0) {
              c.cbetOpp++;
              if (e.action.type === "bet" || e.action.type === "raise") c.cbet++;
            }
            // 面对 cbet 的机会：翻牌圈第一个攻击性动作是翻前最后加注者的下注，
            // 之后没人加注过，自己面对这个下注（不是加注后的更大下注）
            if (
              seat !== lastPreflopRaiser &&
              flopFirstAggressor !== null &&
              flopFirstAggressor === lastPreflopRaiser &&
              flopAggActions === 1 &&
              facingBet
            ) {
              c.foldCbetOpp++;
              if (e.action.type === "fold") c.foldCbet++;
            }
          }
          if (POSTFLOP.has(e.street)) {
            if (e.action.type === "bet" || e.action.type === "raise") c.afBetRaise++;
            else if (e.action.type === "call") c.afCall++;
          }
        }

        // —— 应用动作 ——
        const a = e.action;
        if (a.type === "fold") {
          st.folded = true;
          st.inHand = false;
        } else if (a.type === "check") {
          st.acted = true;
        } else {
          // call/bet/raise：committed 是动作后的本街总额
          const chips = e.committed - st.streetBet;
          st.streetBet = e.committed;
          st.committed += chips;
          st.stack -= chips;
          if (isTarget) invested += chips;
          st.acted = true;
          if (a.type === "bet" || a.type === "raise") {
            const inc = a.to - maxBet;
            if (street === "preflop") {
              preflopRaises++;
              preflopRaiseOrder.push(e.seat);
              lastPreflopRaiser = e.seat;
            }
            if (street === "flop") {
              flopAggActions++;
              if (flopFirstAggressor === null) flopFirstAggressor = e.seat;
            }
            if (inc >= raiseInc) {
              raiseInc = inc;
              for (const s2 of seats.values()) s2.raiseLocked = false;
            } else {
              // 不完整全下：本街已行动过的人被锁加注权（与引擎同口径）
              for (const [si, s2] of seats) {
                if (si !== e.seat && s2.inHand && s2.acted && s2.stack > 0) s2.raiseLocked = true;
              }
            }
            if (st.streetBet > maxBet) maxBet = st.streetBet;
            // 完整加注重开下注轮：除加注者外都算未行动
            for (const [si, s2] of seats) {
              if (si !== e.seat && s2.inHand && s2.stack > 0) s2.acted = false;
            }
          }
        }
        break;
      }
    }
  }

  if (vpipHand) c.vpip++;
  if (pfrHand) c.pfr++;
  if (sawFlop && reachedShowdown) c.wtsd++;
  if (reachedShowdown && awardSum > 0) c.wsd++;
  c.netChips += awardSum + returnSum - invested;
}

// ---------- 对外 API ----------

/** 从一手公开记录算单个座位的统计；records 可以是任意多手 */
export function computeStats(records: PublicHandRecord[], seat: SeatIndex): PlayerStats {
  const c = emptyCounters();
  let bb = 0;
  for (const r of records) {
    if (bb === 0) bb = r.bigBlind;
    replay(r, seat, c);
  }
  return toStats(c, bb || 1);
}

/** 增量版：逐手喂 PublicHandRecord，随时读当前统计 */
export class StatsTracker {
  private c = emptyCounters();
  private bb = 0;

  constructor(private readonly seat: SeatIndex) {}

  add(record: PublicHandRecord): void {
    if (this.bb === 0) this.bb = record.bigBlind;
    replay(record, this.seat, this.c);
  }

  stats(): PlayerStats {
    return toStats(this.c, this.bb || 1);
  }
}
