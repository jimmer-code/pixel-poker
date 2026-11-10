// 训练场题库自洽性测试：每个题型每档难度各生成 200 题，
// 断言答案自洽（outs 与独立枚举一致、翻前与表一致、数值题与公式一致）、
// 同种子可复现、判分边界正确。
import { describe, expect, it } from "vitest";
import {
  describeHand,
  equityExact,
  evaluate,
  FULL_DECK,
  parseCards,
  seededRng,
  type Card,
  type HandCategory,
} from "@pp/evaluator";
import {
  getPreflopTable,
  mdf,
  polarizedBluffShare,
  potOdds,
  preflopFrequencies,
  type Position6,
  type PreflopActionName,
  type PreflopSpot,
} from "@pp/strategy";
import {
  DRILL_KINDS,
  generate,
  grade,
  type Difficulty,
  type Drill,
  type DrillKind,
} from "../src/index";

const DIFFICULTIES: Difficulty[] = ["easy", "medium", "hard"];
const N = 200;

function gen(kind: DrillKind, d: Difficulty, i: number): Drill {
  return generate(kind, d, seededRng(1_000_003 + i * 7919 + d.length * 131 + kind.length));
}

// ---------- 独立复算工具（与 src 实现分开写，验证口径一致） ----------

function spotOf(key: string): PreflopSpot {
  const p = key.split("|");
  if (p[0] === "rfi") return { kind: "rfi", hero: p[1] as Position6 };
  if (p[0] === "vs-rfi") return { kind: "vs-rfi", hero: p[1] as Position6, opener: p[2] as Position6 };
  if (p[0] === "vs-3bet") return { kind: "vs-3bet", hero: p[1] as Position6, threeBettor: p[2] as Position6 };
  if (p[0] === "vs-4bet") return { kind: "vs-4bet", hero: p[1] as Position6, fourBettor: p[2] as Position6 };
  return { kind: "vs-5bet", hero: p[1] as Position6, fiveBettor: p[2] as Position6 };
}

/** 独立数 outs：每张活牌发出来后 hero 是否严格领先 */
function countOuts(hero: [Card, Card], villain: [Card, Card], board: Card[]): number {
  const dead = new Set([...hero, ...villain, ...board]);
  let n = 0;
  for (const c of FULL_DECK) {
    if (dead.has(c)) continue;
    if (evaluate([...hero, ...board, c]) > evaluate([...villain, ...board, c])) n++;
  }
  return n;
}

const CAT_ORDER: HandCategory[] = [
  "high-card", "pair", "two-pair", "trips", "straight",
  "flush", "full-house", "quads", "straight-flush",
];

/** 独立重建对手继续范围：成牌 ≥ 两对，或恰好一张底牌配牌面最高点（顶对） */
function continueSet(board: Card[]): [Card, Card][] {
  const dead = new Set(board);
  const top = Math.max(...board.map((c) => "23456789TJQKA".indexOf(c[0]!)));
  const out: [Card, Card][] = [];
  for (let i = 0; i < FULL_DECK.length; i++) {
    for (let j = i + 1; j < FULL_DECK.length; j++) {
      const h: [Card, Card] = [FULL_DECK[i]!, FULL_DECK[j]!];
      if (dead.has(h[0]) || dead.has(h[1])) continue;
      const cat = describeHand([...h, ...board]).category;
      if (CAT_ORDER.indexOf(cat) >= CAT_ORDER.indexOf("two-pair")) {
        out.push(h);
        continue;
      }
      const hit =
        ("23456789TJQKA".indexOf(h[0][0]!) === top ? 1 : 0) +
        ("23456789TJQKA".indexOf(h[1][0]!) === top ? 1 : 0);
      if (cat === "pair" && hit === 1) out.push(h);
    }
  }
  return out;
}

// ---------- 通用形状 ----------

describe("题目形状", () => {
  it("每道题 prompt/explanation 非空、choice 题选项与答案下标一致", () => {
    for (const kind of DRILL_KINDS) {
      for (const d of DIFFICULTIES) {
        const drill = gen(kind, d, 0);
        expect(drill.prompt.length).toBeGreaterThan(10);
        expect(typeof drill.meta["explanation"]).toBe("string");
        expect((drill.meta["explanation"] as string).length).toBeGreaterThan(10);
        if (drill.answerKind === "choice") {
          expect(Array.isArray(drill.options)).toBe(true);
          const acc = drill.answer as number[];
          expect(acc.length).toBeGreaterThan(0);
          for (const i of acc) expect(i).toBeLessThan(drill.options!.length);
        } else {
          expect(typeof drill.answer).toBe("number");
        }
      }
    }
  });

  it("同种子出同样的题", () => {
    for (const kind of DRILL_KINDS) {
      for (const d of DIFFICULTIES) {
        const a = generate(kind, d, seededRng(424242));
        const b = generate(kind, d, seededRng(424242));
        expect(a).toEqual(b);
      }
    }
  });
});

// ---------- 翻前范围 ----------

describe("preflop：答案与翻前表一致（≥25% 都收）", () => {
  for (const d of DIFFICULTIES) {
    it(`${d} × ${N}`, () => {
      for (let i = 0; i < N; i++) {
        const drill = gen("preflop", d, i);
        const spot = spotOf(drill.meta["spot"] as string);
        const hand = drill.meta["hand"] as string;
        const table = getPreflopTable(spot);
        expect(table).not.toBeNull();
        const freqs = preflopFrequencies(spot, hand);
        const actionOf: PreflopActionName[] =
          d === "hard" ? ["raise", "allin", "call", "fold"] : ["raise", "call", "fold"];
        const expected = actionOf
          .map((a, idx) => ({ a, idx }))
          .filter(({ a }) => (freqs[a] ?? 0) >= 0.25)
          .map(({ idx }) => idx);
        expect(drill.answer as number[]).toEqual(expected);
        // 判分：任一可接受动作都对，其余错
        for (let o = 0; o < drill.options!.length; o++) {
          expect(grade(drill, o).correct).toBe(expected.includes(o));
        }
      }
    });
  }
});

// ---------- 数 outs ----------

describe("outs：答案与独立枚举一致", () => {
  for (const d of DIFFICULTIES) {
    it(`${d} × ${N}`, () => {
      for (let i = 0; i < N; i++) {
        const drill = gen("outs", d, i);
        const hero = parseCards(drill.meta["hero"] as string) as [Card, Card];
        const villain = parseCards(drill.meta["villain"] as string) as [Card, Card];
        const board = parseCards(drill.meta["board"] as string);
        const n = countOuts(hero, villain, board);
        expect(drill.answer).toBe(n);
        expect(grade(drill, n).correct).toBe(true);
        if (n > 0) expect(grade(drill, n - 1).correct).toBe(false);
      }
    });
  }
});

// ---------- 估胜率 ----------

describe("equity：精确值来自 equityExact，±5 个百分点判对", () => {
  for (const d of DIFFICULTIES) {
    it(`${d} × ${N}`, () => {
      for (let i = 0; i < N; i++) {
        const drill = gen("equity", d, i);
        const hero = parseCards(drill.meta["hero"] as string) as [Card, Card];
        const villain = parseCards(drill.meta["villain"] as string) as [Card, Card];
        const board = parseCards(drill.meta["board"] as string);
        const exact = equityExact([hero, villain], board).equity[0]!;
        expect(drill.meta["exact"] as number).toBeCloseTo(exact, 10);
        const pct = exact * 100;
        expect(grade(drill, Math.round(pct)).correct).toBe(true);
        expect(grade(drill, pct + 5).correct).toBe(true); // 边界含端点
        expect(grade(drill, pct - 5).correct).toBe(true);
        expect(grade(drill, pct + 5.5).correct).toBe(false);
        expect(grade(drill, pct - 5.5).correct).toBe(false);
      }
    });
  }
});

// ---------- 底池赔率 ----------

describe("pot-odds：答案 = b/(p+2b)，±1 个百分点", () => {
  for (const d of DIFFICULTIES) {
    it(`${d} × ${N}`, () => {
      for (let i = 0; i < N; i++) {
        const drill = gen("pot-odds", d, i);
        const p = drill.meta["p"] as number;
        const b = drill.meta["b"] as number;
        const need = potOdds(p, b) * 100;
        const ans = drill.answer as number;
        expect(ans).toBeCloseTo(need, 0);
        expect(grade(drill, need).correct).toBe(true);
        expect(grade(drill, ans + 1).correct).toBe(true);   // 边界含端点
        expect(grade(drill, ans + 1.5).correct).toBe(false);
        expect(grade(drill, ans - 1.5).correct).toBe(false);
      }
    });
  }
});

// ---------- MDF / 诈唬比 ----------

describe("mdf-bluff：答案 = MDF 或极化诈唬占比公式", () => {
  for (const d of DIFFICULTIES) {
    it(`${d} × ${N}`, () => {
      for (let i = 0; i < N; i++) {
        const drill = gen("mdf-bluff", d, i);
        const p = drill.meta["p"] as number;
        const b = drill.meta["b"] as number;
        const ask = drill.meta["ask"] as string;
        const expected = (ask === "mdf" ? mdf(p, b) : polarizedBluffShare(p, b)) * 100;
        const ans = drill.answer as number;
        expect(ans).toBeCloseTo(expected, 0);
        expect(grade(drill, expected).correct).toBe(true);
        expect(grade(drill, ans + 1.2).correct).toBe(false);
      }
    });
  }
});

// ---------- 牌面纹理 ----------

describe("texture：答案与实算权益/坚果占比自洽", () => {
  for (const d of DIFFICULTIES) {
    it(`${d} × ${N}`, () => {
      for (let i = 0; i < N; i++) {
        const drill = gen("texture", d, i);
        const eqBtn = drill.meta["eqBtn"] as number;
        const eqBb = drill.meta["eqBb"] as number;
        const nutBtn = drill.meta["nutBtn"] as number;
        const nutBb = drill.meta["nutBb"] as number;
        const idx = (drill.answer as number[])[0]!;
        const rangeAdvBtn = idx === 0 || idx === 1;
        const nutAdvBtn = idx === 0 || idx === 3;
        expect(rangeAdvBtn).toBe(eqBtn > eqBb);
        expect(nutAdvBtn).toBe(nutBtn > nutBb);
        for (let o = 0; o < 4; o++) {
          expect(grade(drill, o).correct).toBe(o === idx);
        }
      }
    });
  }
});

// ---------- 阻断牌 ----------

describe("blockers：答案 = 剩余继续组合最少的手牌（独立重建）", () => {
  for (const d of DIFFICULTIES) {
    it(`${d} × ${N}`, () => {
      for (let i = 0; i < N; i++) {
        const drill = gen("blockers", d, i);
        const board = parseCards(drill.meta["board"] as string);
        const cards = (drill.meta["cards"] as string).split(",").map(parseCards);
        const cont = continueSet(board);
        expect(drill.meta["continue"] as number).toBe(cont.length);
        const remain = cards.map(
          (h) => cont.filter((c) => c[0] !== h[0] && c[1] !== h[1] && c[0] !== h[1] && c[1] !== h[0]).length,
        );
        expect(drill.meta["remain"] as string).toBe(remain.join(","));
        const best = remain.indexOf(Math.min(...remain));
        expect(remain.filter((x) => x === remain[best]).length).toBe(1);
        expect((drill.answer as number[])[0]).toBe(best);
        for (let o = 0; o < cards.length; o++) {
          expect(grade(drill, o).correct).toBe(o === best);
        }
      }
    });
  }
});

// ---------- 判分边界 ----------

describe("判分边界", () => {
  const choiceDrill: Drill = {
    kind: "preflop",
    difficulty: "easy",
    prompt: "x",
    options: ["a", "b", "c"],
    answerKind: "choice",
    answer: [0, 2],
    meta: { explanation: "e" },
  };
  it("choice：任一可接受下标都对，其余和非整数都错", () => {
    expect(grade(choiceDrill, 0).correct).toBe(true);
    expect(grade(choiceDrill, 2).correct).toBe(true);
    expect(grade(choiceDrill, 1).correct).toBe(false);
    expect(grade(choiceDrill, 3).correct).toBe(false);
    expect(grade(choiceDrill, 0.5).correct).toBe(false);
  });
  it("数值：边界含端点、越界错、outs 非整数错", () => {
    const numDrill: Drill = {
      kind: "pot-odds",
      difficulty: "easy",
      prompt: "x",
      answerKind: "number",
      answer: 25,
      meta: { explanation: "e" },
    };
    expect(grade(numDrill, 25).correct).toBe(true);
    expect(grade(numDrill, 26).correct).toBe(true); // +1 恰好
    expect(grade(numDrill, 24).correct).toBe(true);
    expect(grade(numDrill, 26.01).correct).toBe(false);
    const outsDrill: Drill = { ...numDrill, kind: "outs", answer: 8 };
    expect(grade(outsDrill, 8).correct).toBe(true);
    expect(grade(outsDrill, 8.0).correct).toBe(true);
    expect(grade(outsDrill, 7).correct).toBe(false);
    expect(grade(outsDrill, 8.5).correct).toBe(false);
  });
});
