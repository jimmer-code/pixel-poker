// 真 WASM 集成测试（T-19）：QsQh vs 9c9d 的 check-check 线，medium 树转牌渐进求解。
// 分组说明：vitest.config 的 slow 组只收 packages/solver/test 等固定目录（配置文件不在
// 本任务白名单内），本文件只能归 fast 组——用例本身秒级完成，超时给足余量。
// 验收口径：prewarm 10s 后 advise 可剥削度 ≤1%；不预热直接 advise ≤ 转牌预算（5s）返回。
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
import { createAdvisor } from "../src/index";
import type { AdvisorDeps } from "../src/types";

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
const obsOf = (s: TableState, seat: number): Observation => observe(s, seat);

/** BTN QsQh vs BB 9c9d；翻牌 AhKd2c check-check → 转牌 7s，BB 先行动（同 T-18 集成测试线）。 */
function setup(): TableState {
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
  return s;
}

const realDeps = (): AdvisorDeps => ({
  solveLibOptions: { lib: "sample" },
  rng: seededRng(7),
  limits: { equityIterations: 100 },
});

describe("真 WASM 渐进会话（medium 树转牌）", () => {
  it("prewarm 10s 后可剥削度 ≤1%；不预热 advise 按预算返回", { timeout: 120_000 }, async () => {
    // ── 预热路径：转牌发出即 prewarm（与 advise 同一 hero 视角，缓存键一致）──
    const adv = createAdvisor(realDeps());
    const s0 = setup();
    adv.prewarm(obsOf(s0, SEAT_BTN));
    await new Promise((r) => setTimeout(r, 10_000));

    let s = play(s0, SEAT_BB, check); // BB check → BTN 决策
    const t1 = performance.now();
    const a1 = await adv.advise(obsOf(s, SEAT_BTN));
    const warmMs = performance.now() - t1;
    console.log(
      `[T-19] 预热 10s：exploitabilityPct=${a1.exploitabilityPct?.toFixed(3)}% ` +
        `iterations=${a1.iterations} adviseMs=${warmMs.toFixed(0)}ms solveMs=${a1.timing.solveMs.toFixed(0)}`,
    );
    expect(a1.layer).toBe("L3");
    expect(a1.exploitabilityPct).toBeLessThanOrEqual(1);
    expect(a1.approximations.join(" ")).not.toContain("未完全收敛");
    expect(warmMs).toBeLessThan(3_000); // 已收敛 → 只取快照

    // ── 未预热路径：直接 advise，最多再等 turnMsBudget（5s）后取当前快照 ──
    const adv2 = createAdvisor(realDeps());
    const t2 = performance.now();
    const a2 = await adv2.advise(obsOf(s, SEAT_BTN));
    const coldMs = performance.now() - t2;
    console.log(
      `[T-19] 未预热：exploitabilityPct=${a2.exploitabilityPct?.toFixed(3)}% ` +
        `iterations=${a2.iterations} adviseMs=${coldMs.toFixed(0)}ms solveMs=${a2.timing.solveMs.toFixed(0)}`,
    );
    expect(a2.layer).toBe("L3");
    expect(coldMs).toBeLessThanOrEqual(6_000); // 5s 预算 + 快照/回放开销
  });
});
