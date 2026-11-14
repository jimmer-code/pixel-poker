// 事件循环回归测试（T-26）：真 WASM L3 求解期间 Node 事件循环不能被长时间独占。
// T-19 引入分步会话 + 批间 setTimeout(0) 让出；T-26 实测 stepBatchIters=4 时
// 单批同步 ~155ms，node env 默认降到 1（单批 ~55ms）。本测试守护这条性质：
// 冷 advise 等满转牌预算（秒级）期间，20ms 心跳必须持续触发、单次间隔有上界。
// 若有人改回一次性 solve / 去掉让出 / 批次调大，5s 求解会让心跳整段停摆 → 本测试挂。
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
import { fileURLToPath } from "node:url";
import { createNodeAdvisor } from "../src/index";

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

/** BTN QsQh vs BB 9c9d；翻牌 AhKd2c check-check → 转牌 7s（同 turn-real 测试线）。 */
function turnSpot(): { state: TableState; obs: Observation } {
  let s = startHand(makeTable(), seededRng(1), {
    deck: buildDeck(
      { [SEAT_BTN]: ["Qs", "Qh"], [SEAT_BB]: ["9c", "9d"] },
      ["Ah", "Kd", "2c", "7s", "4h"],
    ),
  });
  s = play(s, 3, fold);
  s = play(s, 4, fold);
  s = play(s, 5, fold);
  s = play(s, SEAT_BTN, raise(250));
  s = play(s, SEAT_SB, fold);
  s = play(s, SEAT_BB, call);
  s = play(s, SEAT_BB, check);
  s = play(s, SEAT_BTN, check);
  s = play(s, SEAT_BB, check); // 转牌 BB 再过 → BTN 决策点（L3 转牌求解）
  return { state: s, obs: observe(s, SEAT_BTN) };
}

describe("L3 求解期间事件循环保持响应", () => {
  it(
    "真 WASM 转牌渐进求解（stepBatchIters=1）：advise 全程心跳持续触发",
    { timeout: 60_000 },
    async () => {
      const solveLibDir = fileURLToPath(new URL("../../../data/solves/sample", import.meta.url));
      const advisor = createNodeAdvisor({ solveLibDir });
      const { obs } = turnSpot();

      // 20ms 心跳：记录 advise 等待期间每次实际触发间隔的最大值与触发次数。
      const gaps: number[] = [];
      let last = performance.now();
      let beats = 0;
      const heartbeat = setInterval(() => {
        const now = performance.now();
        gaps.push(now - last);
        last = now;
        beats++;
      }, 20);

      const a = await advisor.advise(obs, SEAT_BTN);
      clearInterval(heartbeat);

      // L3 确实发生（求解等待数秒级；若走不到 L3 本测试无意义）。
      expect(a.layer).toBe("L3");
      expect(a.timing.solveMs).toBeGreaterThan(500);
      // 等待期间心跳多次触发（一次性阻塞 ~5s 的同步求解会是 0~1 次）。
      expect(beats).toBeGreaterThanOrEqual(5);
      // 单次心跳间隔上界：单批 ~55ms + 会话建立 ~70ms，取 2.5s 宽松阈值——
      // 仍然能抓住「整段 5s 预算被一次同步调用占满」这类回归。
      expect(Math.max(...gaps)).toBeLessThan(2_500);
    },
  );
});
