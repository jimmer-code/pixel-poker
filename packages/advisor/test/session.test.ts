// 渐进求解会话（T-19）测试——假会话：
// - prewarm 开后台迭代，advise 命中已收敛会话立即返回
// - 未收敛时 advise 按街预算等待后取当前快照，并带「未完全收敛（可剥削度 x%）」说明
// - 同一手同一街同一输入只开一个会话；换手释放旧会话
// - 无 startSession 接口的 solver 回退一次性 solve（原有路径，见 advisor.test.ts）
// 所有 obs 由真引擎推出（同 advisor.test.ts 的造牌方式），求解器为可控假实现。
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
import type { SolveResult, SolveSpec } from "@pp/solver";
import { createAdvisor } from "../src/index";
import type { AdvisorDeps, SolverLike, SolverSessionLike } from "../src/types";

const SB = 50;
const BB = 100;
const STACK = 10_000;
const SEAT_BTN = 0;
const SEAT_SB = 1;
const SEAT_BB = 2;

const fold: Action = { type: "fold" };
const check: Action = { type: "check" };
const call: Action = { type: "call" };
const raise = (to: number): Action => ({ type: "raise", to });

function makeTable(): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: SB, bigBlind: BB });
  for (let i = 0; i < 6; i++) {
    s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack: STACK });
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

function play(s: TableState, seat: number, a: Action): TableState {
  return applyAction(s, seat, a);
}

function srpToFlop(holes: Record<number, [Card, Card]>, board: Card[]): TableState {
  let s = startHand(makeTable(), seededRng(1), {
    deck: buildDeck(holes, board),
  });
  s = play(s, 3, fold);
  s = play(s, 4, fold);
  s = play(s, 5, fold);
  s = play(s, SEAT_BTN, raise(250));
  s = play(s, SEAT_SB, fold);
  s = play(s, SEAT_BB, call);
  return s;
}

/** 翻牌 check-check → 转牌，BB 先行动。 */
function reachTurn(): TableState {
  const s = srpToFlop(
    { [SEAT_BB]: ["Ah", "Kh"], [SEAT_BTN]: ["As", "Qs"] },
    ["Qd", "Jd", "Tc", "7h", "9c"],
  );
  return play(play(s, SEAT_BB, check), SEAT_BTN, check);
}

const obsOf = (s: TableState, seat: number): Observation => observe(s, seat);

/**
 * 假解面（频率全非零，走过哪个分支都不出树）：
 * OOP [check,bet] → check 后 IP [check,bet]；IP bet 后回到 OOP [fold,call]；
 * OOP bet 后 IP [fold,call]。
 */
function fakeTreeResult(oopHands: string[], ipHands: string[]): SolveResult {
  const mk = (hands: string[], freqs: number[][]) =>
    hands.map((hand, i) => ({ hand, freqs: freqs[i]!, evs: freqs[i]!.map(() => 0), ev: 0 }));
  const oopFreqs = oopHands.map(() => [0.5, 0.5]);
  const ipFreqs = ipHands.map(() => [0.5, 0.5]);
  const oopRespFreqs = oopHands.map(() => [0.2, 0.8]);
  const ipRespFreqs = ipHands.map(() => [0.5, 0.5]);
  return {
    exploitability: 0,
    exploitabilityPct: 0,
    iterations: 0,
    memoryBytes: 1024,
    ms: 1,
    oopHands,
    ipHands,
    root: {
      kind: "decision",
      player: "oop",
      actions: [{ kind: "check" }, { kind: "bet", amount: 300 }],
      hands: mk(oopHands, oopFreqs),
      children: [
        {
          kind: "decision",
          player: "ip",
          actions: [{ kind: "check" }, { kind: "bet", amount: 300 }],
          hands: mk(ipHands, ipFreqs),
          children: [
            { kind: "chance", possibleCards: 46 },
            {
              kind: "decision",
              player: "oop",
              actions: [{ kind: "fold" }, { kind: "call" }],
              hands: mk(oopHands, oopRespFreqs),
              children: [],
            },
          ],
        },
        {
          kind: "decision",
          player: "ip",
          actions: [{ kind: "fold" }, { kind: "call" }],
          hands: mk(ipHands, ipRespFreqs),
          children: [],
        },
      ],
    },
  };
}

interface FakeSessionRec {
  spec: SolveSpec;
  iters: number;
  pct: number;
  stepCalls: number;
  disposed: boolean;
}

/**
 * 可控假会话求解器：step 每次批把可剥削度线性降到 finalPct；
 * neverConverge 时永远不报 converged（用于测预算截断路径）。
 */
function fakeSessionSolver(opts: {
  startPct?: number;
  finalPct?: number;
  dropPerStep?: number;
  neverConverge?: boolean;
  /** 模拟真实求解：每批 step 耗时。 */
  stepDelayMs?: number;
}) {
  const sessions: FakeSessionRec[] = [];
  const hands = ["AhKh", "AsQs", "7d6d"];
  const solver: SolverLike = {
    solve: async () => fakeTreeResult(hands, hands),
    startSession: async (spec) => {
      const rec: FakeSessionRec = {
        spec,
        iters: 0,
        pct: opts.startPct ?? 20,
        stepCalls: 0,
        disposed: false,
      };
      sessions.push(rec);
      const target = spec.targetExploitabilityPct ?? 0.5;
      const session: SolverSessionLike = {
        step: async (n) => {
          if (opts.stepDelayMs) {
            await new Promise((r) => setTimeout(r, opts.stepDelayMs));
          }
          rec.stepCalls++;
          rec.iters += n;
          rec.pct = Math.max(opts.finalPct ?? 0.2, rec.pct - (opts.dropPerStep ?? 5));
          return {
            iterations: rec.iters,
            exploitability: (rec.pct * spec.pot) / 100,
            exploitabilityPct: rec.pct,
            converged: opts.neverConverge ? false : rec.pct <= target,
          };
        },
        snapshot: async () => ({
          ...fakeTreeResult(hands, hands),
          exploitability: (rec.pct * spec.pot) / 100,
          exploitabilityPct: rec.pct,
          iterations: rec.iters,
        }),
        dispose: () => {
          rec.disposed = true;
        },
      };
      return session;
    },
  };
  return { solver, sessions };
}

/** 轮询等待条件成立（假会话后台泵跑若干批）。 */
async function waitFor(cond: () => boolean, timeoutMs = 3000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error("waitFor 超时");
    await new Promise((r) => setTimeout(r, 10));
  }
}

function deps(solver: SolverLike, limits: AdvisorDeps["limits"] = {}): AdvisorDeps {
  return {
    solveLibOptions: { lib: "sample" },
    solver,
    limits: { equityIterations: 100, ...limits },
  };
}

describe("渐进求解会话（假会话）", () => {
  it("prewarm 收敛后 advise 立即返回 L3，且同输入只开一个会话", async () => {
    const { solver, sessions } = fakeSessionSolver({ finalPct: 0.2 });
    const s = reachTurn();
    const obs = obsOf(s, SEAT_BB);
    const adv = createAdvisor(deps(solver));
    adv.prewarm(obs);
    // 后台泵把可剥削度降到目标以下（假实现每批 -5，20→0.2 共 4 批）
    await waitFor(() => sessions.length > 0 && sessions[0]!.stepCalls >= 4);

    const t0 = performance.now();
    const advice = await adv.advise(obs);
    const ms = performance.now() - t0;
    expect(advice.layer).toBe("L3");
    expect(advice.exploitabilityPct).toBeLessThanOrEqual(0.5);
    expect(advice.iterations).toBeGreaterThan(0);
    expect(advice.approximations.join(" ")).not.toContain("未完全收敛");
    // 会话已收敛：advise 只取快照，不该花几百毫秒等迭代
    expect(ms).toBeLessThan(500);
    expect(sessions).toHaveLength(1);
  });

  it("未收敛时 advise 最多等本街预算后取快照，近似说明带可剥削度", async () => {
    const { solver, sessions } = fakeSessionSolver({
      neverConverge: true,
      startPct: 8,
      finalPct: 8,
      dropPerStep: 0,
      stepDelayMs: 50,
    });
    const s = reachTurn();
    const obs = obsOf(s, SEAT_BB);
    const adv = createAdvisor(
      deps(solver, { solve: { turnMsBudget: 200, maxIterations: 40 } }),
    );
    const advice = await adv.advise(obs);
    expect(advice.layer).toBe("L3");
    expect(advice.approximations.join(" ")).toContain("转牌求解未完全收敛（可剥削度 8.00%）");
    expect(advice.exploitabilityPct).toBeCloseTo(8, 1);
    // 确实等了 ~200ms 预算（而不是拿到第一个快照就返回）
    expect(advice.timing.solveMs).toBeGreaterThanOrEqual(150);
    expect(advice.timing.solveMs).toBeLessThan(2000);
    expect(sessions).toHaveLength(1);
  });

  it("换手释放旧会话（新手牌 prewarm 后旧会话已 dispose）", async () => {
    const { solver, sessions } = fakeSessionSolver({ finalPct: 0.2 });
    let s = reachTurn();
    const adv = createAdvisor(deps(solver));
    const a1 = await adv.advise(obsOf(s, SEAT_BB));
    expect(a1.layer).toBe("L3");
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.disposed).toBe(false);

    // 打到下一手：弃牌收官 → startHand → 新手牌 handId 递增
    s = play(s, SEAT_BB, fold); // BB 弃牌，BTN 收池，本手结束
    s = startHand(s, seededRng(2));
    adv.prewarm(obsOf(s, SEAT_BTN));
    await waitFor(() => sessions[0]!.disposed);
  });

  it("同一手同一街同一输入只开一个会话（prewarm + advise + 二次 advise）", async () => {
    const { solver, sessions } = fakeSessionSolver({ finalPct: 0.2 });
    let s = reachTurn();
    const adv = createAdvisor(deps(solver));
    adv.prewarm(obsOf(s, SEAT_BB));
    const a1 = await adv.advise(obsOf(s, SEAT_BB));
    expect(a1.layer).toBe("L3");
    // BB check → BTN bet → BB 再决策：同一街同一街初快照 → 同缓存键，不能再开会话
    s = play(s, SEAT_BB, check);
    s = play(s, SEAT_BTN, { type: "bet", to: 300 });
    const a2 = await adv.advise(obsOf(s, SEAT_BB));
    expect(a2.layer).toBe("L3");
    expect(a2.spot.actions.find((a) => a.action.kind === "call")?.freq).toBeCloseTo(0.8, 6);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.disposed).toBe(false);
  });

  it("河牌街同样走渐进会话（prewarm 河牌后 advise 命中）", async () => {
    const { solver, sessions } = fakeSessionSolver({ finalPct: 0.1 });
    let s = reachTurn();
    // 转牌 check-check → 河牌（board 里的第 5 张 9c 已随 deck 发出）
    s = play(s, SEAT_BB, check);
    s = play(s, SEAT_BTN, check);
    const obs = obsOf(s, SEAT_BB);
    const adv = createAdvisor(deps(solver));
    adv.prewarm(obs);
    await waitFor(() => sessions.length > 0 && sessions[0]!.stepCalls > 0);
    const advice = await adv.advise(obs);
    expect(advice.layer).toBe("L3");
    expect(advice.exploitabilityPct).toBeLessThanOrEqual(0.5);
    // 转牌会话 + 河牌会话各一个：转牌会话要活到本手结束（回放转牌动作还要用它的快照）
    expect(sessions).toHaveLength(2);
    expect(sessions[0]!.disposed).toBe(false);
    expect(sessions[1]!.disposed).toBe(false);
  });
});
