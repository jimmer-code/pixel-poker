// T-43：溜入底池的翻前启发式表（PLAN 7.5）+ L4 接入 + 溜入人数识别。
// 表性质只查方向与结构性约束（没有求解器真值）：
// 大盲从不弃牌 / 人数越多隔离越窄 / 同人数 BTN ⊇ UTG / AA、KK 必隔离 / 72o 必弃。
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Observation, PublicEvent } from "@pp/engine";
import {
  HAND_CLASSES,
  combosOf,
  handClassOf,
  parseRange,
  seededRng,
  type Card,
  type HandClass,
} from "@pp/evaluator";
import type { Position6 } from "@pp/strategy";
import {
  heuristicInputFromObservation,
  heuristicSpot,
  limpedPreflopInfo,
  parseHeuristicsYaml,
  parseReasonsYaml,
  suggestActionL4,
  type HeuristicInput,
} from "../src/index";

const HEURISTICS = parseHeuristicsYaml(
  readFileSync(new URL("../../../data/coach/heuristics.yaml", import.meta.url), "utf8"),
);
const REASONS = parseReasonsYaml(
  readFileSync(new URL("../../../data/coach/reasons.zh.yaml", import.meta.url), "utf8"),
);

const POSITIONS: readonly Position6[] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
const NON_BB: readonly Position6[] = ["UTG", "HJ", "CO", "BTN", "SB"];
const BUCKETS = [1, 2, 3] as const;
const BB = 100;

const holeOf = (hc: HandClass): [Card, Card] => {
  const wc = parseRange(hc)[0];
  if (!wc) throw new Error(`no combo for ${hc}`);
  return wc.cards;
};
const freqOf = (r: ReturnType<typeof suggestActionL4>, kind: string) =>
  r.actions.filter((a) => a.action.kind === kind).reduce((s, a) => s + a.freq, 0);

/** 直接构造溜入局面输入；大盲用 toCall=0（看过牌的选项），其余位置要补 1bb。 */
function limpedInput(
  hero: [Card, Card],
  heroPos: Position6,
  limpers: number,
  over: Partial<HeuristicInput> = {},
): HeuristicInput {
  return {
    hero,
    board: [],
    villainRanges: [],
    pot: BB + limpers * BB,
    heroStack: 100 * BB,
    villainStacks: [100 * BB],
    toCall: heroPos === "BB" ? 0 : BB,
    bigBlind: BB,
    position: "ip",
    rng: seededRng(3),
    iterations: 1,
    preflop: { raises: 0, heroCold: true, heroPos, limpers },
    ...over,
  };
}

/** 表里 hero 位置在该桶对该类别的隔离频率（0..1）。 */
function isolateFreq(heroPos: Position6, limpers: number, hc: HandClass): number {
  const r = suggestActionL4(limpedInput(holeOf(hc), heroPos, limpers), HEURISTICS, REASONS);
  return r.freqs.raise ?? 0;
}

/** 隔离范围宽度：按组合数加权的 raise 频率和。 */
function isolationCombos(heroPos: Position6, limpers: number): number {
  let total = 0;
  for (const hc of HAND_CLASSES) total += combosOf(hc).length * isolateFreq(heroPos, limpers, hc);
  return total;
}

describe("溜入底池表：数据与查表", () => {
  it("heuristics.yaml 有 limped 段，尺度参数默认 3bb + 每人 1bb，6 位置 × 3 桶齐全", () => {
    const lc = HEURISTICS.limped;
    expect(lc).toBeDefined();
    expect(lc!.raiseToBaseBb).toBe(3);
    expect(lc!.raisePerLimperBb).toBe(1);
    for (const pos of POSITIONS) {
      for (const b of BUCKETS) {
        expect(lc!.positions[pos]?.[String(b) as "1" | "2" | "3"], `${pos}/${b}`).toBeDefined();
      }
    }
  });

  it("命中溜入表：firedRules 带 pf-limp-<位置>-<桶>，不再走 pf-base-* 固定兜底", () => {
    const r = suggestActionL4(limpedInput(holeOf("AA"), "BTN", 2), HEURISTICS, REASONS);
    expect(r.firedRules).toContain("pf-limp-BTN-2");
    expect(r.firedRules.some((id) => id.startsWith("pf-base-"))).toBe(false);
    // L4 输出仍带「启发式」声明
    expect(r.reasons[r.reasons.length - 1]).toContain("启发式");
    // 频率和为 1
    const sum = r.actions.reduce((s, a) => s + a.freq, 0);
    expect(sum).toBeCloseTo(1, 10);
  });

  it("大盲：任何起手牌类、任何溜入人数都是加注 + 过牌，弃牌频率 = 0", () => {
    for (const hc of HAND_CLASSES) {
      for (const n of BUCKETS) {
        const r = suggestActionL4(limpedInput(holeOf(hc), "BB", n), HEURISTICS, REASONS);
        expect(r.freqs.fold ?? 0, `${hc} @BB/${n}`).toBe(0);
        // 大盲只可能出现 raise / check 两种动作
        for (const key of Object.keys(r.freqs)) expect(["raise", "check"]).toContain(key);
        expect((r.freqs.raise ?? 0) + (r.freqs.check ?? 0)).toBeCloseTo(1, 10);
      }
    }
  });

  it("非大盲：动作只有 隔离加注 / 跟着溜入 / 弃牌，三者频率和为 1", () => {
    for (const pos of NON_BB) {
      for (const n of BUCKETS) {
        const r = suggestActionL4(limpedInput(holeOf("T9s"), pos, n), HEURISTICS, REASONS);
        for (const key of Object.keys(r.freqs)) expect(["raise", "call", "fold"]).toContain(key);
        expect((r.freqs.raise ?? 0) + (r.freqs.call ?? 0) + (r.freqs.fold ?? 0)).toBeCloseTo(1, 10);
      }
    }
  });

  it("同一位置溜入人数越多，隔离范围越窄（按组合数）", () => {
    for (const pos of POSITIONS) {
      const widths = BUCKETS.map((n) => isolationCombos(pos, n));
      expect(widths[1]!, `${pos} 1→2 人`).toBeLessThanOrEqual(widths[0]!);
      expect(widths[2]!, `${pos} 2→3 人`).toBeLessThanOrEqual(widths[1]!);
    }
  });

  it("同一溜入人数下，BTN 的隔离范围包含 UTG（按起手牌类）", () => {
    for (const n of BUCKETS) {
      for (const hc of HAND_CLASSES) {
        if (isolateFreq("UTG", n, hc) > 0) {
          expect(isolateFreq("BTN", n, hc), `${hc} @${n} 人`).toBeGreaterThan(0);
        }
      }
    }
    // 反向不成立（BTN 确实更宽）
    expect(isolationCombos("BTN", 1)).toBeGreaterThan(isolationCombos("UTG", 1));
  });

  it("AA / KK 在任何位置、任何溜入人数都高频隔离（≥ 0.9）", () => {
    for (const pos of POSITIONS) {
      for (const n of BUCKETS) {
        for (const hc of ["AA", "KK"]) {
          const r = suggestActionL4(limpedInput(holeOf(hc), pos, n), HEURISTICS, REASONS);
          expect(r.freqs.raise ?? 0, `${hc} @${pos}/${n}`).toBeGreaterThanOrEqual(0.9);
          expect(r.suggested.kind).toBe("raise");
        }
      }
    }
  });

  it("72o 在非大盲任何位置、任何溜入人数都高频弃牌（≥ 0.9）", () => {
    for (const pos of NON_BB) {
      for (const n of BUCKETS) {
        const r = suggestActionL4(limpedInput(holeOf("72o"), pos, n), HEURISTICS, REASONS);
        expect(r.freqs.fold ?? 0, `72o @${pos}/${n}`).toBeGreaterThanOrEqual(0.9);
        expect(r.suggested.kind).toBe("fold");
      }
    }
  });

  it("隔离加注尺度 = 3bb + 每个溜入者 1bb（换算成筹码、和 L4 的 to 同口径）", () => {
    for (const n of [1, 2, 3]) {
      const r = suggestActionL4(limpedInput(holeOf("AA"), "BTN", n), HEURISTICS, REASONS);
      expect(r.suggested.kind).toBe("raise");
      expect(r.suggested.to).toBe((3 + n) * BB);
      // actions 里同一个 raise 的 to 一致
      const raise = r.actions.find((a) => a.action.kind === "raise");
      expect(raise?.action.to).toBe((3 + n) * BB);
    }
    // 筹码不足时截断到有效筹码（不输出超过全下的额度）
    const short = suggestActionL4(
      limpedInput(holeOf("AA"), "BTN", 2, { heroStack: 420, villainStacks: [420] }),
      HEURISTICS,
      REASONS,
    );
    expect(short.suggested.to).toBe(420);
  });

  it("试玩原例：BTN 面对 1 个溜入，A5s 与 34o 的建议动作不同", () => {
    const a5s = suggestActionL4(limpedInput(holeOf("A5s"), "BTN", 1), HEURISTICS, REASONS);
    const o34 = suggestActionL4(limpedInput(holeOf("43o"), "BTN", 1), HEURISTICS, REASONS);
    expect(a5s.suggested.kind).toBe("call"); // 同花 Ax 跟着溜入看翻牌
    expect(o34.suggested.kind).toBe("fold"); // 垃圾牌弃掉
    expect(a5s.suggested.kind).not.toBe(o34.suggested.kind);
    expect(a5s.freqs.call).toBeGreaterThan(0.9);
    expect(o34.freqs.fold).toBeGreaterThan(0.9);
  });

  it("heuristicSpot 给溜入表命中标可辨识的近似说明（explain 层据此选模板）", () => {
    const r = suggestActionL4(limpedInput(holeOf("A5s"), "BTN", 1), HEURISTICS, REASONS);
    const spot = heuristicSpot(r, { pot: 300, bigBlind: BB });
    expect(spot.approximations).toContain("启发式");
    expect(spot.approximations).toContain("溜入底池启发式表");
  });

  it("数据健康：18 个单元格的表达式都能解析，同一类别 raise+call 频率和 ≤ 1，大盲不写 call", () => {
    const lc = HEURISTICS.limped!;
    const weightsOf = (expr?: string): Map<HandClass, number> => {
      const m = new Map<HandClass, number>();
      for (const wc of parseRange(expr ?? "")) m.set(handClassOf(wc.cards[0], wc.cards[1]), wc.weight);
      return m;
    };
    for (const pos of POSITIONS) {
      for (const b of BUCKETS) {
        const cell = lc.positions[pos]![String(b) as "1" | "2" | "3"]!;
        const raise = weightsOf(cell.raise);
        const call = weightsOf(cell.call);
        for (const [hc, w] of raise) {
          expect(w + (call.get(hc) ?? 0), `${pos}/${b} ${hc} 频率和 > 1`).toBeLessThanOrEqual(1 + 1e-9);
        }
        if (pos === "BB") expect(cell.call, "大盲没有跟注（其余全过牌）").toBeUndefined();
        else expect(raise.size + call.size, `${pos}/${b} 空单元格`).toBeGreaterThan(0);
      }
    }
  });

  it("位置拿不到 / 溜入人数缺失时不查表，保持原有兜底（pf-base-*）", () => {
    const noPos = suggestActionL4(
      limpedInput(holeOf("AA"), "BTN", 2, {
        // 模拟 7 人桌：positionOf 抛错 → heuristicInputFromObservation 不填 heroPos
        preflop: { raises: 0, heroCold: true, limpers: 2 },
      }),
      HEURISTICS,
      REASONS,
    );
    expect(noPos.firedRules).toContain("pf-base-fold");
    expect(noPos.freqs.fold).toBeCloseTo(0.8, 10);

    const noLimpers = suggestActionL4(
      limpedInput(holeOf("AA"), "BTN", 2, {
        preflop: { raises: 0, heroCold: true, heroPos: "BTN" },
      }),
      HEURISTICS,
      REASONS,
    );
    expect(noLimpers.firedRules).toContain("pf-base-fold");
    expect(noLimpers.freqs.fold).toBeCloseTo(0.8, 10);
  });
});

// ── heuristicInputFromObservation：溜入人数从公开事件算 ──────────────

const SIX_SEATS = [0, 1, 2, 3, 4, 5];
const MOD = 6;
const ringOrder = (button: number): number[] =>
  [...SIX_SEATS].sort((a, b) => ((a - button + MOD) % MOD) - ((b - button + MOD) % MOD));

type TestAction = { seat: number; type: "call" | "fold" | "raise"; to?: number };

/**
 * 造一个 6max 翻前 Observation：hand-start + 盲注 + hero 之前按行动顺序的公开动作。
 * 只覆盖测试需要的简单局面（call 一律补到 2、raise 用 to）。
 */
function preflopObs(opts: {
  heroSeat: number;
  button: number;
  hole: [Card, Card];
  actions: TestAction[];
  seats?: number[];
}): Observation {
  const seatNums = opts.seats ?? SIX_SEATS;
  const modulus = Math.max(...seatNums) + 1;
  const ring = [...seatNums].sort(
    (a, b) => ((a - opts.button + modulus) % modulus) - ((b - opts.button + modulus) % modulus),
  );
  const sbSeat = ring[1]!;
  const bbSeat = ring[2]!;
  const committed = new Map<number, number>(seatNums.map((s) => [s, 0]));
  const folded = new Set<number>();
  const events: PublicEvent[] = [
    {
      type: "hand-start",
      handId: 1,
      button: opts.button,
      seats: seatNums.map((seat) => ({ seat, playerId: `p${seat}`, stack: 10000 })),
    },
    { type: "post-blind", seat: sbSeat, kind: "sb", amount: 1 },
    { type: "post-blind", seat: bbSeat, kind: "bb", amount: 2 },
  ];
  committed.set(sbSeat, 1);
  committed.set(bbSeat, 2);
  for (const a of opts.actions) {
    if (a.type === "fold") folded.add(a.seat);
    else if (a.type === "call") committed.set(a.seat, 2);
    else committed.set(a.seat, a.to!);
    events.push({
      type: "action",
      seat: a.seat,
      street: "preflop",
      action: a.type === "fold" ? { type: "fold" } : a.type === "call" ? { type: "call" } : { type: "raise", to: a.to! },
      committed: committed.get(a.seat)!,
      allIn: false,
    });
  }
  const pot = [...committed.values()].reduce((s, v) => s + v, 0);
  const heroCommitted = committed.get(opts.heroSeat) ?? 0;
  const callAmount = Math.max(0, 2 - heroCommitted);
  return {
    handId: 1,
    seat: opts.heroSeat,
    holeCards: opts.hole,
    board: [],
    street: "preflop",
    button: opts.button,
    smallBlind: 1,
    bigBlind: 2,
    seats: seatNums.map((seat) => ({
      seat,
      playerId: `p${seat}`,
      name: `P${seat}`,
      stack: 10000,
      committedThisStreet: committed.get(seat) ?? 0,
      folded: folded.has(seat),
      allIn: false,
      inHand: true,
    })),
    pot,
    toAct: opts.heroSeat,
    legal: {
      seat: opts.heroSeat,
      canFold: true,
      canCheck: callAmount === 0,
      callAmount,
      betRange: { kind: "raise", min: 4, max: 9998 },
    },
    events,
  };
}

describe("heuristicInputFromObservation：溜入人数（公开事件）", () => {
  it("UTG 溜入、fold 到 BTN：hero 之前 1 个非盲注平跟", () => {
    // button=3 → SB=4 / BB=5，翻前顺序 0(UTG)→1(HJ)→2(CO)→3(BTN hero)
    const obs = preflopObs({
      heroSeat: 3,
      button: 3,
      hole: ["Ah", "5h"],
      actions: [
        { seat: 0, type: "call" },
        { seat: 1, type: "fold" },
        { seat: 2, type: "fold" },
      ],
    });
    const info = limpedPreflopInfo(obs);
    expect(info).toMatchObject({ limpers: 1, heroPos: "BTN", bucket: 1 });
    const input = heuristicInputFromObservation(obs, {}, seededRng(7));
    expect(input.preflop).toMatchObject({ raises: 0, heroCold: true, heroPos: "BTN", limpers: 1 });
  });

  it("小盲补齐（盲注座位的 call）不算溜入者；hero 在大盲：只数非盲注平跟", () => {
    // button=3 → SB=4 / BB=5；UTG/HJ 溜入，SB 补齐，hero=BB 看选项
    const obs = preflopObs({
      heroSeat: 5,
      button: 3,
      hole: ["7h", "2d"],
      actions: [
        { seat: 0, type: "call" },
        { seat: 1, type: "call" },
        { seat: 2, type: "fold" },
        { seat: 3, type: "fold" },
        { seat: 4, type: "call" }, // 小盲补齐：盲注座位，不算溜入
      ],
    });
    const info = limpedPreflopInfo(obs);
    expect(info).toMatchObject({ limpers: 2, heroPos: "BB", bucket: 2 });
    const input = heuristicInputFromObservation(obs, {}, seededRng(7));
    expect(input.preflop).toMatchObject({ limpers: 2, heroPos: "BB" });
    expect(input.toCall).toBe(0); // 大盲不用补钱
    // 大盲面对溜入从不弃牌
    const r = suggestActionL4(input, HEURISTICS, REASONS);
    expect(r.freqs.fold ?? 0).toBe(0);
    expect(r.freqs.check ?? 0).toBe(1); // 72o：不反加，全部过牌
  });

  it("hero 在小盲：只数 hero 之前的非盲注平跟，小盲自己不算", () => {
    // button=3 → SB=4 / BB=5；UTG 溜入，fold 到 SB
    const obs = preflopObs({
      heroSeat: 4,
      button: 3,
      hole: ["9h", "8h"],
      actions: [
        { seat: 0, type: "call" },
        { seat: 1, type: "fold" },
        { seat: 2, type: "fold" },
        { seat: 3, type: "fold" },
      ],
    });
    const info = limpedPreflopInfo(obs);
    expect(info).toMatchObject({ limpers: 1, heroPos: "SB", bucket: 1 });
    const input = heuristicInputFromObservation(obs, {}, seededRng(7));
    expect(input.toCall).toBe(1); // 小盲还差 1 个筹码补齐
  });

  it("溜入之后有人加注 → 不算溜入局面（limpers 缺省）", () => {
    const obs = preflopObs({
      heroSeat: 2,
      button: 3,
      hole: ["Ah", "Kh"],
      actions: [
        { seat: 0, type: "call" },
        { seat: 1, type: "raise", to: 6 },
      ],
    });
    expect(limpedPreflopInfo(obs)).toBeNull();
    const input = heuristicInputFromObservation(obs, {}, seededRng(7));
    expect(input.preflop?.raises).toBe(1);
    expect(input.preflop?.limpers).toBeUndefined();
  });

  it("没人溜入（前面全弃牌）→ null", () => {
    const obs = preflopObs({
      heroSeat: 2,
      button: 3,
      hole: ["Ah", "Kh"],
      actions: [
        { seat: 0, type: "fold" },
        { seat: 1, type: "fold" },
      ],
    });
    expect(limpedPreflopInfo(obs)).toBeNull();
    const input = heuristicInputFromObservation(obs, {}, seededRng(7));
    expect(input.preflop?.limpers).toBeUndefined();
  });

  it("人数不在 2..6（7 人桌）：位置拿不到 → 不查溜入表，保持原兜底", () => {
    // 7 个座位：button=0 → SB=1 / BB=2；翻前顺序 3、4、5(hero)
    const obs = preflopObs({
      heroSeat: 5,
      button: 0,
      hole: ["Ah", "As"],
      actions: [
        { seat: 3, type: "call" },
        { seat: 4, type: "fold" },
      ],
      seats: [0, 1, 2, 3, 4, 5, 6],
    });
    const info = limpedPreflopInfo(obs);
    expect(info?.limpers).toBe(1);
    expect(info?.heroPos).toBeUndefined();
    const input = heuristicInputFromObservation(obs, {}, seededRng(7));
    expect(input.preflop?.heroPos).toBeUndefined();
    const r = suggestActionL4(input, HEURISTICS, REASONS);
    expect(r.firedRules.some((id) => id.startsWith("pf-base-"))).toBe(true);
    expect(r.freqs.fold).toBeCloseTo(0.8, 10);
  });
});
