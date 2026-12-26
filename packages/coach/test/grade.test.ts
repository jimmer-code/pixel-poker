// EV 损失与评级（PLAN 7.4 / 6.1B）：阈值、混合策略、L1 频率规则、尺度映射混合 EV。
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@pp/i18n";
import {
  grade,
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
  });
});
