// EV 损失与评级（PLAN 7.4 / 6.1B）：阈值、混合策略、L1 频率规则、尺度映射混合 EV。
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import {
  actionLabel,
  grade,
  matchPlayerAction,
  OFF_TREE_ALLIN_MAX_POT_RATIO,
  OFF_TREE_ALLIN_MAX_SIZE_RATIO,
  heuristicSpot,
  spotFromActions,
  spotFromPreflop,
  type ActionStat,
  type GradingConfig,
  type SpotStrategy,
} from "../src/index";

const CFG: GradingConfig = {
  bestEpsPotPct: 0.5,
  okMaxPotPct: 2,
  mistakeMaxPotPct: 8,
  mixedMinFreq: 0.1,
  l1: { lowFreqGrade: "ok", zeroFreqGrade: "mistake" },
};

const ctx = { pot: 100, bigBlind: 10 };

function evSpot(): SpotStrategy {
  const actions: ActionStat[] = [
    { action: { kind: "bet", to: 75, potPct: 0.75 }, freq: 0.9, ev: 100 },
    { action: { kind: "check" }, freq: 0.05, ev: 90 },
    { action: { kind: "fold" }, freq: 0.05, ev: 0 },
  ];
  return spotFromActions("L3", actions, ctx);
}

describe("grade：有 EV 的局面", () => {
  it("选最优动作 → best，EV 损失 0", () => {
    const r = grade(evSpot(), { kind: "bet", to: 75 }, CFG);
    expect(r.grade).toBe("best");
    expect(r.evLossPotPct).toBeCloseTo(0, 10);
    expect(r.evLossBb).toBeCloseTo(0, 10);
    expect(r.reasonKey).toBe("grade.best");
  });

  it("EV 损失按底池百分比与 bb 两档输出，阈值 0.5/2/8", () => {
    // check ev=90：损失 10 筹码 = 10% pot = 1bb → blunder
    const r = grade(evSpot(), { kind: "check" }, CFG);
    expect(r.grade).toBe("blunder");
    expect(r.evLossPotPct).toBeCloseTo(10, 10);
    expect(r.evLossBb).toBeCloseTo(1, 10);
    expect(r.reasonKey).toBe("grade.blunder");
  });

  it("边界：≤0.5% best / <2% ok / ≤8% mistake / >8% blunder", () => {
    const mk = (ev: number): SpotStrategy =>
      spotFromActions(
        "L3",
        [
          { action: { kind: "bet", to: 75, potPct: 0.75 }, freq: 0.95, ev: 100 },
          { action: { kind: "check" }, freq: 0.05, ev },
        ],
        ctx,
      );
    expect(grade(mk(99.5), { kind: "check" }, CFG).grade).toBe("best"); // 0.5% 边界
    expect(grade(mk(99), { kind: "check" }, CFG).grade).toBe("ok"); // 1%
    expect(grade(mk(98), { kind: "check" }, CFG).grade).toBe("mistake"); // 恰 2% → 失误
    expect(grade(mk(92), { kind: "check" }, CFG).grade).toBe("mistake"); // 恰 8%
    expect(grade(mk(91.9), { kind: "check" }, CFG).grade).toBe("blunder"); // >8%
  });

  it("混合策略：玩家动作频率 ≥10% 直接算 best（grade.mixed）", () => {
    const s = spotFromActions(
      "L3",
      [
        { action: { kind: "bet", to: 75, potPct: 0.75 }, freq: 0.5, ev: 100 },
        { action: { kind: "check" }, freq: 0.5, ev: 95 },
      ],
      ctx,
    );
    const r = grade(s, { kind: "check" }, CFG);
    expect(r.mixed).toBe(true);
    expect(r.grade).toBe("best");
    expect(r.reasonKey).toBe("grade.mixed");
    // check 的 EV 损失其实有 5%，但混合策略内动作不罚
  });

  it("玩家尺度不在树里 → 伪谐波映射混合两个尺度的 EV，并带近似说明", () => {
    const s = spotFromActions(
      "L3",
      [
        { action: { kind: "bet", to: 33, potPct: 0.33 }, freq: 0.2, ev: 90 },
        { action: { kind: "bet", to: 75, potPct: 0.75 }, freq: 0.7, ev: 100 },
        { action: { kind: "check" }, freq: 0.1, ev: 80 },
      ],
      ctx,
    );
    const r = grade(s, { kind: "bet", to: 50 }, CFG); // 0.5 pot，在 0.33/0.75 之间
    // 伪谐波 w(0.33)=(.75-.5)(1.33)/(.42*1.5)≈0.528 → 混合 EV ≈ .528*90+.472*100≈94.7 → 损失约 5.3%
    const wA = (0.25 * 1.33) / (0.42 * 1.5);
    expect(r.evLossPotPct).toBeCloseTo(100 - (wA * 90 + (1 - wA) * 100), 1);
    expect(r.notes.some((n) => n.includes("尺度近似"))).toBe(true);
    expect(r.grade).toBe("mistake");
  });

  it("全下动作：玩家 shove 精确匹配 allin", () => {
    const s = spotFromActions(
      "L3",
      [
        { action: { kind: "allin", to: 400 }, freq: 0.3, ev: 150 },
        { action: { kind: "bet", to: 100, potPct: 1 }, freq: 0.4, ev: 120 },
        { action: { kind: "check" }, freq: 0.3, ev: 100 },
      ],
      ctx,
    );
    const r = grade(s, { kind: "allin", to: 400 }, CFG);
    expect(r.grade).toBe("best"); // allin freq 0.3 ≥ 10% → 混合分支
    expect(r.reasonKey).toBe("grade.mixed");
  });

  it("动作不在策略视图里（例如树里没有的加注）→ freq 0 → zeroFreqGrade", () => {
    const r = grade(evSpot(), { kind: "raise", to: 200 }, CFG);
    expect(r.grade).toBe("mistake");
    expect(r.reasonKey).toBe("l1.freq.zero");
  });
});

describe("grade：L1 翻前表（无 EV 按频率评级）", () => {
  const pctx = { pot: 15, bigBlind: 10 };

  it("rfi BTN AA 加注 → best", () => {
    const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "AA", pctx)!;
    const r = grade(s, { kind: "raise", to: 25 }, CFG);
    expect(r.grade).toBe("best");
    expect(r.evLossPotPct).toBeNull();
    expect(r.evLossBb).toBeNull();
    expect(r.reasonKey).toBe("l1.freq.best");
  });

  it("rfi BTN Q2s（fold/raise 各半）选 raise → 混合 best", () => {
    const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "Q2s", pctx)!;
    const r = grade(s, { kind: "raise", to: 25 }, CFG);
    expect(r.grade).toBe("best");
    expect(r.mixed).toBe(true);
    expect(r.reasonKey).toBe("l1.freq.mixed");
  });

  it("rfi BTN 72o 加注 → freq 0 → mistake（l1.freq.zero）", () => {
    const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "72o", pctx)!;
    const r = grade(s, { kind: "raise", to: 25 }, CFG);
    expect(r.grade).toBe("mistake");
    expect(r.reasonKey).toBe("l1.freq.zero");
  });

  it("0 < 频率 < 混合阈值 → lowFreqGrade（构造的 L1 视图）", () => {
    const s = spotFromActions(
      "L1",
      [
        { action: { kind: "fold" }, freq: 0.95, ev: null },
        { action: { kind: "call" }, freq: 0.05, ev: null },
      ],
      pctx,
    );
    const r = grade(s, { kind: "call" }, CFG);
    expect(r.grade).toBe("ok");
    expect(r.reasonKey).toBe("l1.freq.low");
  });

  describe("争议格（suspect.json）", () => {
    afterEach(() => {
      setLocale("zh");
    });

    it("BTN RFI 76s（争议格）：偏离动作从 mistake 封顶到 ok，并标 disputed", () => {
      const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "76s", pctx)!;
      expect(s.disputed).toBe(true);
      const r = grade(s, { kind: "raise", to: 25 }, CFG);
      expect(r.grade).toBe("ok");
      expect(r.disputed).toBe(true);
      expect(r.reasonKey).toBe("l1.freq.zero");
      expect(r.notes).toContain("翻前表数据有争议");
    });

    it("英文 locale 下争议格 note 输出 Table data disputed", () => {
      setLocale("en");
      const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "76s", pctx)!;
      const r = grade(s, { kind: "allin", to: 1000 }, CFG);
      expect(r.grade).toBe("ok");
      expect(r.disputed).toBe(true);
      expect(r.notes).toContain("Table data disputed");
    });

    it("争议格里选 best 动作仍保持 best（只封顶 mistake/blunder）", () => {
      const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "76s", pctx)!;
      const r = grade(s, { kind: "fold" }, CFG);
      expect(r.grade).toBe("best");
      expect(r.disputed).toBe(true);
      expect(r.notes).toContain("翻前表数据有争议");
    });

    it("带 EV 且标 disputed 的局面：blunder 同样封顶到 ok", () => {
      const s: SpotStrategy = { ...evSpot(), disputed: true };
      const r = grade(s, { kind: "check" }, CFG);
      expect(r.grade).toBe("ok");
      expect(r.disputed).toBe(true);
      expect(r.notes).toContain("翻前表数据有争议");
    });

    it("非争议格（BTN RFI 72o）：保持 mistake 且不标 disputed", () => {
      const s = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "72o", pctx)!;
      expect(s.disputed).toBeUndefined();
      const r = grade(s, { kind: "raise", to: 25 }, CFG);
      expect(r.grade).toBe("mistake");
      expect(r.disputed).toBeUndefined();
      expect(r.notes).toEqual([]);
    });

    it("English locale: actionLabel and grade notes/params contain no CJK", () => {
      setLocale("en");
      expect(actionLabel({ kind: "fold" })).toBe("Fold");
      expect(actionLabel({ kind: "check" })).toBe("Check");
      expect(actionLabel({ kind: "call" })).toBe("Call");
      expect(actionLabel({ kind: "allin" })).toBe("All-in");
      expect(actionLabel({ kind: "bet", potPct: 0.33 })).toBe("Bet 33% pot");
      expect(actionLabel({ kind: "raise", to: 90 })).toBe("Raise to 90");

      const mappedSpot = spotFromActions(
        "L3",
        [
          { action: { kind: "bet", to: 33, potPct: 0.33 }, freq: 0.5, ev: 10 },
          { action: { kind: "bet", to: 75, potPct: 0.75 }, freq: 0.5, ev: 12 },
        ],
        ctx,
      );
      const r = grade(mappedSpot, { kind: "bet", to: 50 }, CFG);
      expect(r.notes.length).toBeGreaterThan(0);
      for (const n of r.notes) expect(n).not.toMatch(/[\u3400-\u9fff]/);
      for (const v of Object.values(r.params)) expect(String(v)).not.toMatch(/[\u3400-\u9fff]/);

      const disputed = spotFromPreflop({ kind: "rfi", hero: "BTN" }, "76s", pctx)!;
      const dr = grade(disputed, { kind: "raise", to: 25 }, CFG);
      for (const n of dr.notes) expect(n).not.toMatch(/[\u3400-\u9fff]/);
      for (const v of Object.values(dr.params)) expect(String(v)).not.toMatch(/[\u3400-\u9fff]/);

      const fb = heuristicSpot(
        {
          source: "L4",
          suggested: { kind: "fold" },
          actions: [{ action: { kind: "fold" }, freq: 1, ev: null }],
          freqs: { fold: 1 },
          reasons: [],
          firedRules: ["pf-base-fold"],
          equity: 0,
          spr: 0,
        },
        ctx,
      );
      const fr = grade(fb, { kind: "fold" }, CFG);
      expect(fr.notes.length).toBeGreaterThan(0);
      for (const n of fr.notes) expect(n).not.toMatch(/[\u3400-\u9fff]/);
      for (const v of Object.values(fr.params)) expect(String(v)).not.toMatch(/[\u3400-\u9fff]/);
    });
  });
});

describe("grade：超出解树的全下（P1-6）", () => {
  // 复现试玩报告：24bb 底池、解树只有 33%/75% 下注和过牌（无 allin 节点），推 88.5bb（3.7x pot）。
  const reportSpot = (): SpotStrategy =>
    spotFromActions(
      "L2",
      [
        { action: { kind: "check" }, freq: 0.3, ev: 116 },
        { action: { kind: "bet", to: 79, potPct: 0.33 }, freq: 0.65, ev: 120 },
        { action: { kind: "bet", to: 180, potPct: 0.75 }, freq: 0.05, ev: 116 },
      ],
      { pot: 240, bigBlind: 10 },
    );

  it("无 allin 节点且大幅超推（88.5bb 进 24bb 池）→ ungraded/off-tree，不按 75% 判 ok", () => {
    const s = reportSpot();
    expect(matchPlayerAction(s, { kind: "allin", to: 885 }).stats).toEqual([]);
    const r = grade(s, { kind: "allin", to: 885 }, CFG);
    expect(r.grade).toBe("ungraded");
    expect(r.ungradedReason).toBe("off-tree");
    expect(r.evLossBb).toBeNull();
    expect(r.evLossPotPct).toBeNull();
    expect(r.mixed).toBe(false);
    expect(r.reasonKey).toBe("grade.offTree");
  });

  it("阈值内的小幅超推保持原有映射行为", () => {
    const s = reportSpot();
    // 24bb 池，最大下注 18bb（180）；推 24bb（240 = 1.33x 最大注、1x 底池）仍在阈值内。
    const normal = grade(s, { kind: "allin", to: 240 }, CFG);
    expect(normal.grade).toBe("ok");
    expect(normal.ungradedReason).toBeUndefined();
    expect(normal.evLossBb).toBeCloseTo(0.4, 10);

    // 恰好落在 1.5x 最大尺度边界（270）也保持原行为。
    const exactMax = Math.round(180 * OFF_TREE_ALLIN_MAX_SIZE_RATIO);
    expect(grade(s, { kind: "allin", to: exactMax }, CFG).grade).toBe("ok");

    // 超过 1.5x 最大尺度（271）→ off-tree。
    const justOver = grade(s, { kind: "allin", to: exactMax + 1 }, CFG);
    expect(justOver.grade).toBe("ungraded");
    expect(justOver.ungradedReason).toBe("off-tree");
  });

  it("解树带大超池但无 allin 节点时，超过 2x 底池同样判 off-tree", () => {
    const s = spotFromActions(
      "L3",
      [
        { action: { kind: "check" }, freq: 0.4, ev: 100 },
        { action: { kind: "bet", to: 150, potPct: 1.5 }, freq: 0.6, ev: 105 },
      ],
      { pot: 100, bigBlind: 10 },
    );
    const overPot = Math.round(100 * OFF_TREE_ALLIN_MAX_POT_RATIO) + 10; // 210 = 1.4x max bet, 2.1x pot
    const r = grade(s, { kind: "allin", to: overPot }, CFG);
    expect(r.grade).toBe("ungraded");
    expect(r.ungradedReason).toBe("off-tree");
    expect(r.evLossBb).toBeNull();
    expect(r.evLossPotPct).toBeNull();
  });

  it("解树只有弃牌（无尺度动作）时，不误判为 off-tree", () => {
    const s = spotFromActions("L1", [{ action: { kind: "fold" }, freq: 1, ev: null }], {
      pot: 15,
      bigBlind: 10,
    });
    const r = grade(s, { kind: "allin", to: 1000 }, CFG);
    expect(r.grade).toBe("mistake");
    expect(r.ungradedReason).toBeUndefined();
    expect(r.reasonKey).toBe("l1.freq.zero");
  });
});

describe("grade：固定兜底（fallback）局面不评级", () => {
  it("spot.fallback=true → ungraded / heuristic / EV null", () => {
    const s = spotFromActions(
      "L4",
      [
        { action: { kind: "fold" }, freq: 0.8, ev: null },
        { action: { kind: "call" }, freq: 0.15, ev: null },
        { action: { kind: "raise" }, freq: 0.05, ev: null },
      ],
      ctx,
      { approximations: ["启发式", "翻前未覆盖：固定兜底"], fallback: true },
    );
    expect(s.fallback).toBe(true);
    expect(s.approximate).toBe(true);
    const r = grade(s, { kind: "raise" }, CFG);
    expect(r.grade).toBe("ungraded");
    expect(r.ungradedReason).toBe("heuristic");
    expect(r.evLossBb).toBeNull();
    expect(r.evLossPotPct).toBeNull();
    expect(r.mixed).toBe(false);
    expect(r.reasonKey).toBe("l4.fallback");
  });

  it("具体启发式规则（L4、非兜底）也不评级，但保留按频率的理由 key", () => {
    const s = spotFromActions("L4", [{ action: { kind: "fold" }, freq: 1, ev: null }], ctx, { approximations: ["启发式"] });
    const r = grade(s, { kind: "raise", to: 40 }, CFG);
    expect(r.grade).toBe("ungraded");
    expect(r.ungradedReason).toBe("heuristic");
    expect(r.reasonKey).toBe("l1.freq.zero");
  });

  it("heuristicSpot：只命中 pf-base-fold 时标 fallback=true；命中具体 pf-* 规则时不标", () => {
    const baseOnly = heuristicSpot(
      {
        source: "L4",
        suggested: { kind: "fold" },
        actions: [
          { action: { kind: "fold" }, freq: 0.8, ev: null },
          { action: { kind: "call" }, freq: 0.15, ev: null },
          { action: { kind: "raise" }, freq: 0.05, ev: null },
        ],
        freqs: { fold: 0.8, call: 0.15, raise: 0.05 },
        reasons: [],
        firedRules: ["pf-base-fold"],
        equity: 0.3,
        spr: 10,
      },
      ctx,
    );
    expect(baseOnly.fallback).toBe(true);

    const specific = heuristicSpot(
      {
        source: "L4",
        suggested: { kind: "fold" },
        actions: [{ action: { kind: "fold" }, freq: 1, ev: null }],
        freqs: { fold: 1 },
        reasons: [],
        firedRules: ["pf-base-fold", "pf-vs3bet-fold"],
        equity: 0.3,
        spr: 10,
      },
      ctx,
    );
    expect(specific.fallback).toBeUndefined();
  });
});
