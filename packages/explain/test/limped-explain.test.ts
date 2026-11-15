// T-43：溜入底池的讲解（explain 层）。用教练真实链路（Observation → L4 → Advice → explain）
// 验证试玩原例：同样 BTN 面对 1 个溜入，A5s 和 43o 的结论与理由不同。
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { Advice } from "@pp/advisor";
import {
  heuristicInputFromObservation,
  heuristicSpot,
  parseHeuristicsYaml,
  parseReasonsYaml,
  suggestActionL4,
} from "@pp/coach";
import type { Observation, PublicEvent } from "@pp/engine";
import { seededRng, type Card } from "@pp/evaluator";
import { explain, segsToText } from "../src/index";

const HEURISTICS = parseHeuristicsYaml(
  readFileSync(new URL("../../../data/coach/heuristics.yaml", import.meta.url), "utf8"),
);
const REASONS = parseReasonsYaml(
  readFileSync(new URL("../../../data/coach/reasons.zh.yaml", import.meta.url), "utf8"),
);

const SIX = [0, 1, 2, 3, 4, 5];
type TestAction = { seat: number; type: "call" | "fold" };

/** 6max 翻前 Observation：hand-start + 盲注 + hero 之前按顺序的 call/fold。 */
function preflopObs(opts: {
  heroSeat: number;
  button: number;
  hole: [Card, Card];
  actions: TestAction[];
}): Observation {
  const modulus = 6;
  const ring = [...SIX].sort(
    (a, b) => ((a - opts.button + modulus) % modulus) - ((b - opts.button + modulus) % modulus),
  );
  const sbSeat = ring[1]!;
  const bbSeat = ring[2]!;
  const committed = new Map<number, number>(SIX.map((s) => [s, 0]));
  const folded = new Set<number>();
  const events: PublicEvent[] = [
    {
      type: "hand-start",
      handId: 1,
      button: opts.button,
      seats: SIX.map((seat) => ({ seat, playerId: `p${seat}`, stack: 10000 })),
    },
    { type: "post-blind", seat: sbSeat, kind: "sb", amount: 1 },
    { type: "post-blind", seat: bbSeat, kind: "bb", amount: 2 },
  ];
  committed.set(sbSeat, 1);
  committed.set(bbSeat, 2);
  for (const a of opts.actions) {
    if (a.type === "fold") folded.add(a.seat);
    else committed.set(a.seat, 2);
    events.push({
      type: "action",
      seat: a.seat,
      street: "preflop",
      action: a.type === "fold" ? { type: "fold" } : { type: "call" },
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
    seats: SIX.map((seat) => ({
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

/** 用教练真实链路把 Observation 变成 L4 Advice（和 advisor.preflopFallback 同款）。 */
function adviceOf(obs: Observation): Advice {
  const input = heuristicInputFromObservation(obs, {}, seededRng(7));
  const res = suggestActionL4(input, HEURISTICS, REASONS);
  const spot = heuristicSpot(res, { pot: obs.pot, bigBlind: obs.bigBlind });
  return {
    spot,
    layer: "L4",
    approx: true,
    approximations: [...spot.approximations, "翻前启发式"],
    offGtoLine: true,
    ranges: {},
    timing: { totalMs: 0, solveMs: 0 },
  };
}

/** BTN（座位 3）面对 1 个 UTG 溜入：按钮 3 → SB=4 / BB=5，行动顺序 0→1→2→hero。 */
function btnVsOneLimper(hole: [Card, Card], limpers = 1): Observation {
  const actions: TestAction[] = [];
  const seats = [0, 1, 2]; // UTG / HJ / CO 在 hero BTN 之前
  seats.forEach((seat, i) => {
    actions.push({ seat, type: i < limpers ? "call" : "fold" });
  });
  return preflopObs({ heroSeat: 3, button: 3, hole, actions });
}

const textOf = (e: ReturnType<typeof explain>) =>
  [(e.headline ?? ""), e.reason, ...e.chain.map((s) => segsToText(s.text, e.numbers))].join("\n");

describe("溜入底池讲解（T-43）", () => {
  it("试玩原例：A5s 与 43o 同一局面（BTN vs 1 个溜入）结论和理由都不同", () => {
    const a5sObs = btnVsOneLimper(["Ah", "5h"]);
    const o34Obs = btnVsOneLimper(["3d", "4c"]);
    const ea = explain(adviceOf(a5sObs), a5sObs);
    const e34 = explain(adviceOf(o34Obs), o34Obs);

    // 结论不同：A5s 跟着溜入，43o 弃牌
    expect(ea.headline).toContain("跟注");
    expect(e34.headline).toContain("弃牌");
    // 理由不同，且都标「启发式」、都提到引擎数出的溜入人数
    expect(ea.reason).toContain("启发式");
    expect(e34.reason).toContain("启发式");
    expect(ea.reason).toContain("跟着溜入");
    expect(e34.reason).toContain("太弱");
    expect(ea.reason).not.toBe(e34.reason);
    // 数字来自引擎：1 个溜入者、位置 = 按钮位
    expect(ea.numbers["limpers"]?.value).toBe(1);
    expect(e34.numbers["limpers"]?.value).toBe(1);
    expect(ea.reason).toContain("按钮位");
    expect(e34.reason).toContain("按钮位");
  });

  it("隔离加注的理由：BTN 拿 AA 面对 1 个溜入 → 讲「加注隔离、拿主动权」", () => {
    const obs = btnVsOneLimper(["Ah", "As"]);
    const e = explain(adviceOf(obs), obs);
    expect(e.headline).toContain("加注");
    expect(e.reason).toContain("启发式");
    expect(e.reason).toContain("加注隔离");
    expect(e.reason).toContain("主动权");
    // 推理链里有一条专门的溜入理由步
    expect(e.chain.some((s) => s.id === "l4.limp")).toBe(true);
  });

  it("大盲面对溜入：讲「不补钱、过牌、从不弃牌」，不出现弃牌建议", () => {
    // button=3 → SB=4 / BB=5；UTG 溜入、其余弃牌到 hero 大盲（看选项）
    const obs = preflopObs({
      heroSeat: 5,
      button: 3,
      hole: ["7h", "2d"],
      actions: [
        { seat: 0, type: "call" },
        { seat: 1, type: "fold" },
        { seat: 2, type: "fold" },
        { seat: 3, type: "fold" },
        { seat: 4, type: "call" }, // 小盲补齐（盲注座位，不算溜入）
      ],
    });
    const e = explain(adviceOf(obs), obs);
    expect(e.headline).toContain("过牌");
    expect(e.headline).not.toContain("弃牌");
    expect(e.freqBar.some((s) => s.kind === "fold" && s.freq > 0)).toBe(false);
    expect(e.reason).toContain("大盲");
    expect(e.reason).toContain("从不弃牌");
    expect(e.numbers["limpers"]?.value).toBe(1);
  });

  it("溜入人数变化会体现在句子里（3 个溜入者）", () => {
    const obs = btnVsOneLimper(["Ah", "5h"], 3);
    // BTN 之前只有 UTG/HJ/CO 三个座位，3 人全部溜入
    const e = explain(adviceOf(obs), obs);
    expect(e.numbers["limpers"]?.value).toBe(3);
    expect(textOf(e)).toContain("3 个溜入者");
  });

  it("非溜入 L4 局面不走溜入模板（仍走原来的启发式近似说明）", () => {
    // 没人溜入的 BTN 翻前（分类命中 RFI 表，L1）不在本测试范围；
    // 这里用同样 L4 但没有溜入标记的旧式 advice 检查不误用新模板。
    const obs = btnVsOneLimper(["Ah", "5h"]);
    const base = adviceOf(obs);
    const noMarker: Advice = {
      ...base,
      approximations: ["启发式", "翻前启发式"],
    };
    const e = explain(noMarker, obs);
    expect(e.reason).not.toContain("个溜入者");
  });
});
