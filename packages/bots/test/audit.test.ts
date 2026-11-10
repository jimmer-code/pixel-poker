// 公平性审计（PLAN 6.4.1 硬性要求）：
// 1. 间谍 Bot 记录收到的每一个 Observation，断言其中不含未亮出的他人底牌和未发出的牌。
// 2. Bot 试图篡改 obs（改筹码、塞底牌）无效或抛错，不影响对局。
import { describe, expect, it } from "vitest";
import { FULL_DECK, seededRng, type Card } from "@pp/evaluator";
import type { Observation, TableConfig } from "@pp/engine";
import {
  createNoviceBot,
  createRandomBot,
  runHands,
  type Bot,
  type SeatSpec,
} from "../src/index";

const CFG: TableConfig = { maxSeats: 6, smallBlind: 5, bigBlind: 10 };

/** obs 里允许出现的牌：自己的底牌 + 已发出的公共牌 + showdown 事件里亮出的牌 */
function allowedCards(obs: Observation): Set<Card> {
  const ok = new Set<Card>();
  for (const c of obs.holeCards ?? []) ok.add(c);
  for (const c of obs.board) ok.add(c);
  for (const e of obs.events) {
    if (e.type === "showdown") for (const c of e.cards) ok.add(c);
  }
  return ok;
}

function makeSpy(store: Observation[]): Bot {
  const inner = createRandomBot({ name: "spy" });
  return {
    kind: "spy",
    name: "间谍",
    decide(obs, rng) {
      store.push(obs);
      return inner.decide(obs, rng);
    },
    onHandEnd(obs) {
      store.push(obs);
    },
  };
}

describe("公平性审计", () => {
  it("间谍 Bot 2000 手收到的 obs 不含未亮出的底牌和未发出的牌", () => {
    const captured: Observation[] = [];
    const seats: SeatSpec[] = [
      { seat: 0, bot: makeSpy(captured), stack: 1000, name: "spy0" },
      { seat: 1, bot: createNoviceBot({ name: "n1" }), stack: 1000 },
      { seat: 2, bot: createRandomBot({ name: "r2" }), stack: 1000 },
      { seat: 3, bot: createNoviceBot({ name: "n3" }), stack: 1000 },
      { seat: 4, bot: createRandomBot({ name: "r4" }), stack: 1000 },
      { seat: 5, bot: createNoviceBot({ name: "n5" }), stack: 1000 },
    ];
    const res = runHands({ config: CFG, seats, hands: 2000, rng: seededRng(17) });
    expect(res.handsPlayed).toBe(2000);
    expect(captured.length).toBeGreaterThan(2000); // 决策 + onHandEnd 都收到了

    let leaks = 0;
    let firstLeak = "";
    for (const obs of captured) {
      const ok = allowedCards(obs);
      const json = JSON.stringify(obs);
      for (const c of FULL_DECK) {
        if (!ok.has(c) && json.includes(`"${c}"`)) {
          leaks++;
          if (!firstLeak) firstLeak = `hand ${obs.handId} 泄露了 ${c}: ${json.slice(0, 300)}`;
        }
      }
    }
    expect(leaks, firstLeak).toBe(0);
  });

  it("Bot 篡改 obs（改筹码、塞底牌）无效，不影响对局", () => {
    let mutateWorked = 0;
    const tamper: Bot = {
      kind: "tamper",
      name: "篡改",
      decide(obs, rng) {
        const before = obs.seats[0]?.stack;
        try {
          (obs.seats[0] as { stack: number }).stack = (before ?? 0) + 999999;
        } catch {
          /* 冻结对象：strict 下抛错也算通过 */
        }
        if (obs.seats[0]?.stack === (before ?? 0) + 999999) mutateWorked++;
        try {
          (obs.holeCards as Card[] | null)?.push("Ac");
        } catch {
          /* 同上 */
        }
        try {
          (obs as { pot: number }).pot = -100;
        } catch {
          /* 同上 */
        }
        const inner = createRandomBot();
        return inner.decide(obs, rng);
      },
    };
    const seats: SeatSpec[] = [
      { seat: 0, bot: tamper, stack: 1000 },
      { seat: 1, bot: createNoviceBot(), stack: 1000 },
      { seat: 2, bot: createNoviceBot(), stack: 1000 },
    ];
    const res = runHands({ config: CFG, seats, hands: 300, rng: seededRng(23) });
    expect(mutateWorked).toBe(0); // 篡改从未生效
    expect(res.handsPlayed).toBe(300);
    const total = Object.values(res.netChips).reduce((a, b) => a + b, 0);
    expect(total).toBe(0); // 筹码守恒没被篡改破坏
  });
});
