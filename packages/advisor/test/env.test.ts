// @pp/advisor 运行环境装配测试（T-20）：
// - createNodeAdvisor：solveLibDir 指向本地目录时按 <scenario>/<rep>.ppflop 读文件；
//   命中 → 翻牌 L2；目录不存在 → 翻牌 L4、不崩；真实 WASM solver 转/河出 L3。
// - createBrowserAdvisor：假 fetch 供 .ppflop 字节 → L2；404 → L4；
//   假 Worker（计数并发 + 固定解树）→ L3 经 Worker 求解。
// obs 全部由真引擎推出（注入 deck 固定底牌/公共牌），不做昂贵的宽范围真实求解。
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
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
import type { SolveInput, SolveResult } from "@pp/solver";
import { createBrowserAdvisor, createNodeAdvisor } from "../src/index";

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
const play = (s: TableState, seat: number, a: Action) => applyAction(s, seat, a);
const obsOf = (s: TableState, seat: number): Observation => observe(s, seat);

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

/** UTG/HJ/CO 弃牌 → BTN 2.5bb 开池 → SB 弃 → BB 跟注 → 翻牌圈（BB 先行动）。 */
function srpToFlop(holes: Record<number, [Card, Card]>, board: Card[]): TableState {
  let s = startHand(makeTable(), seededRng(1), { deck: buildDeck(holes, board) });
  s = play(s, 3, fold);
  s = play(s, 4, fold);
  s = play(s, 5, fold);
  s = play(s, SEAT_BTN, raise(250));
  s = play(s, SEAT_SB, fold);
  s = play(s, SEAT_BB, call);
  return s;
}

/** BTN 开池 → BB 3bet 14bb → BTN 跟注，翻牌圈（BB 先行动）。 */
function threeBetToFlop(holes: Record<number, [Card, Card]>, board: Card[]): TableState {
  let s = startHand(makeTable(), seededRng(2), { deck: buildDeck(holes, board) });
  s = play(s, 3, fold);
  s = play(s, 4, fold);
  s = play(s, 5, fold);
  s = play(s, SEAT_BTN, raise(250));
  s = play(s, SEAT_SB, fold);
  s = play(s, SEAT_BB, raise(1400));
  s = play(s, SEAT_BTN, call);
  return s;
}

const toTurn = (s: TableState) => play(play(s, SEAT_BB, check), SEAT_BTN, check);

const SAMPLE_DIR = fileURLToPath(new URL("../../../data/solves/sample", import.meta.url));
const HERO: Record<number, [Card, Card]> = {
  [SEAT_BTN]: ["Qs", "Qh"],
  [SEAT_BB]: ["9c", "9d"],
};
// AhKd2c 在 sample 解库里有解；翻牌/转/河牌面固定
const BOARD: Card[] = ["Ah", "Kd", "2c", "7s", "4h"];

// ── createNodeAdvisor ─────────────────────────────────────────

describe("createNodeAdvisor", () => {
  it("本地解库目录命中 → 翻牌 L2", async () => {
    let s = srpToFlop(HERO, BOARD);
    s = play(s, SEAT_BB, check); // 到 BTN
    const adv = createNodeAdvisor({ solveLibDir: SAMPLE_DIR });
    const a = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a.layer).toBe("L2");
    expect(a.spot.actions.reduce((t, x) => t + x.freq, 0)).toBeCloseTo(1, 2);
  });

  it("解库目录不存在 → 翻牌 L4（含『翻牌未求解』说明）、不崩", async () => {
    const s = srpToFlop(HERO, BOARD);
    const adv = createNodeAdvisor({ solveLibDir: "/nonexistent/pp-solves" });
    const a = await adv.advise(obsOf(s, SEAT_BB));
    expect(a.layer).toBe("L4");
    expect(a.approximations.join(" ")).toContain("翻牌未求解");
  });

  it("显式指定不存在目录 → 翻牌 L4、不崩", async () => {
    const s = srpToFlop(HERO, BOARD);
    const adv = createNodeAdvisor({ solveLibDir: "/nonexistent/pp-solves-default" });
    const a = await adv.advise(obsOf(s, SEAT_BB));
    expect(a.layer).toBe("L4");
  });

  it("默认真实解库同时命中 SRP 与 3bet 翻牌 → L2", async () => {
    const srp = srpToFlop(HERO, BOARD);
    const srpAdv = createNodeAdvisor();
    const srpAdvice = await srpAdv.advise(obsOf(play(srp, SEAT_BB, check), SEAT_BTN));
    expect(srpAdvice.layer).toBe("L2");
    expect(srpAdvice.spot.actions.reduce((t, x) => t + x.freq, 0)).toBeCloseTo(1, 2);

    const threeBet = threeBetToFlop(HERO, BOARD);
    const threeBetAdv = createNodeAdvisor();
    const threeBetAdvice = await threeBetAdv.advise(obsOf(threeBet, SEAT_BB));
    expect(threeBetAdvice.layer).toBe("L2");
    expect(threeBetAdvice.spot.actions.reduce((t, x) => t + x.freq, 0)).toBeCloseTo(1, 2);
  });

  it("翻牌缺失时转/河仍走 L3（真 WASM 求解，收紧时间预算保证快）", { timeout: 30_000 }, async () => {
    // 用不存在的目录强制翻牌 L4；L3 不受解库目录影响。
    const adv = createNodeAdvisor({
      solveLibDir: "/nonexistent/pp-solves",
      limits: { solve: { turnMsBudget: 50, riverMsBudget: 50, maxIterations: 20 } },
    });
    let s = toTurn(srpToFlop(HERO, BOARD));
    s = play(s, SEAT_BB, check); // 转牌到 BTN
    const a1 = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a1.layer).toBe("L3");
    expect(a1.approximations.join(" ")).toContain("翻牌未求解");
    expect(a1.spot.actions.reduce((t, x) => t + x.freq, 0)).toBeCloseTo(1, 2);

    s = play(s, SEAT_BTN, check); // 转牌 BTN check → 河牌
    s = play(s, SEAT_BB, check); // 河牌 BB check → BTN
    const a2 = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a2.layer).toBe("L3");
    expect(a2.spot.actions.reduce((t, x) => t + x.freq, 0)).toBeCloseTo(1, 2);
  });
});

// ── createBrowserAdvisor ──────────────────────────────────────

/** 按 URL 尾段从 data/solves/sample 目录取字节；其它一律 404。 */
function installFakeFetch() {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: unknown) => {
    const url = String((input as { url?: string })?.url ?? input);
    calls.push(url);
    const m = url.match(/([^/]+)\/([^/]+\.ppflop)$/);
    if (m) {
      try {
        const bytes = await readFile(
          `${SAMPLE_DIR}/${m[1]}/${m[2]}`,
        );
        return new Response(bytes, { status: 200 });
      } catch {
        /* fallthrough → 404 */
      }
    }
    return new Response("not found", { status: 404 });
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createBrowserAdvisor", () => {
  it("假 fetch 供解库文件 → 翻牌 L2，且按 <base>/<scenario>/<rep>.ppflop 取文件", async () => {
    const calls = installFakeFetch();
    let s = srpToFlop(HERO, BOARD);
    s = play(s, SEAT_BB, check);
    const adv = createBrowserAdvisor({
      solveLibBaseUrl: "https://static.example.com/solves/lib",
      worker: false,
    });
    const a = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a.layer).toBe("L2");
    expect(
      calls.some((u) =>
        u.startsWith("https://static.example.com/solves/lib/srp-btn-vs-bb/") &&
        u.endsWith(".ppflop"),
      ),
    ).toBe(true);
  });

  it("fetch 404（该翻牌无解）→ 翻牌 L4、不崩", async () => {
    installFakeFetch();
    const s = srpToFlop(HERO, ["As", "7d", "2c", "6h", "3s"]); // 代表翻牌不在 sample
    const adv = createBrowserAdvisor({
      solveLibBaseUrl: "https://static.example.com/solves/lib",
      worker: false,
    });
    const a = await adv.advise(obsOf(s, SEAT_BB));
    expect(a.layer).toBe("L4");
    expect(a.approximations.join(" ")).toContain("翻牌未求解");
  });

  it("worker: true → L3 走 Web Worker 求解（假 Worker 返回固定解树）", async () => {
    installFakeFetch();
    const posts: unknown[] = [];
    const scope = vi.stubGlobal(
      "Worker",
      class {
        onmessage: ((e: { data: { result?: SolveResult; error?: string } }) => void) | null =
          null;
        constructor(
          readonly url: URL,
          readonly opts?: { type?: string },
        ) {}
        postMessage(msg: { input: SolveInput }) {
          posts.push(msg);
          const result = fakeTreeFromInput(msg.input);
          queueMicrotask(() => this.onmessage?.({ data: { result } }));
        }
      },
    );
    void scope;
    let s = toTurn(srpToFlop(HERO, BOARD));
    s = play(s, SEAT_BB, check); // 转牌到 BTN
    const adv = createBrowserAdvisor({
      solveLibBaseUrl: "https://static.example.com/solves/lib",
      worker: true,
    });
    const a = await adv.advise(obsOf(s, SEAT_BTN));
    expect(a.layer).toBe("L3");
    expect(posts).toHaveLength(1);
    const msg = posts[0] as { input: SolveInput };
    expect(msg.input.board).toHaveLength(4);
    // 假解面上全部 check → BTN 应拿到 check 频率 1
    const checkStat = a.spot.actions.find((x) => x.action.kind === "check");
    expect(checkStat?.freq).toBeCloseTo(1, 6);
  });
});

// ── 工具 ─────────────────────────────────────────────────────

/** 范围字符串 → 4 字符具体组合名列表（"AsKd:0.5,KhQh" → ["AsKd","KhQh"]）。 */
function handsOf(range: string): string[] {
  return range
    .split(",")
    .map((t) => t.split(":")[0]!.trim())
    .filter((h) => /^[2-9TJQKA][cdhs][2-9TJQKA][cdhs]$/.test(h));
}

/** 按求解输入生成固定解树：OOP [check,bet]，check 后 IP [check,bet]，bet 后 IP [fold,call]。 */
function fakeTreeFromInput(input: SolveInput): SolveResult {
  const mk = (hands: string[], freqs: number[]) =>
    hands.map((hand) => ({ hand, freqs, evs: freqs.map(() => 0), ev: 0 }));
  const oopHands = handsOf(input.oopRange);
  const ipHands = handsOf(input.ipRange);
  return {
    exploitability: 0,
    exploitabilityPct: 0,
    iterations: 10,
    memoryBytes: 1024,
    ms: 1,
    oopHands,
    ipHands,
    root: {
      kind: "decision",
      player: "oop",
      actions: [{ kind: "check" }, { kind: "bet", amount: 300 }],
      hands: mk(oopHands, [1, 0]),
      children: [
        {
          kind: "decision",
          player: "ip",
          actions: [{ kind: "check" }, { kind: "bet", amount: 300 }],
          hands: mk(ipHands, [1, 0]),
          children: [],
        },
        {
          kind: "decision",
          player: "ip",
          actions: [{ kind: "fold" }, { kind: "call" }],
          hands: mk(ipHands, [0, 1]),
          children: [],
        },
      ],
    },
  };
}
