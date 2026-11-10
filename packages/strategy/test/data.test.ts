// 数据健康检查：生成的翻前范围表的结构、频率、合理性。
import { describe, expect, it } from "vitest";
import { combosOf, HAND_CLASSES, type HandClass } from "@pp/evaluator";
import {
  getPreflopTable,
  loadPreflopTables,
  preflopFrequencies,
  type Position6,
  type PreflopActionName,
  type PreflopSpot,
} from "../src/index";

const TABLES = loadPreflopTables();
const CLASS_SET = new Set<string>(HAND_CLASSES);
const POSITIONS: Position6[] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
const idx = (p: Position6) => POSITIONS.indexOf(p);
const ALL_ACTIONS: PreflopActionName[] = ["fold", "call", "raise", "allin"];

/** 各局面里允许出现的动作名 */
const ALLOWED: Record<PreflopSpot["kind"], PreflopActionName[]> = {
  rfi: ["fold", "raise"],
  "vs-rfi": ["fold", "call", "raise", "allin"],
  "vs-3bet": ["fold", "call", "raise", "allin"],
  "vs-4bet": ["fold", "call", "allin"],
  "vs-5bet": ["fold", "call", "allin"],
};

const combos = (hc: string) => combosOf(hc as HandClass).length;

describe("范围表覆盖", () => {
  it("共 65 张表：5 RFI + 4×15 单挑局面", () => {
    expect(TABLES).toHaveLength(65);
    const count = (kind: PreflopSpot["kind"]) =>
      TABLES.filter((t) => t.spot.kind === kind).length;
    expect(count("rfi")).toBe(5);
    expect(count("vs-rfi")).toBe(15);
    expect(count("vs-3bet")).toBe(15);
    expect(count("vs-4bet")).toBe(15);
    expect(count("vs-5bet")).toBe(15);
    // id 与局面一一对应，没有重复
    expect(new Set(TABLES.map((t) => t.id)).size).toBe(65);
  });

  it("每个合法位置对都能查到对应局面", () => {
    for (const a of POSITIONS) {
      for (const b of POSITIONS) {
        if (a === b) continue;
        const after = idx(a) > idx(b); // a 在 b 之后行动
        const spots: [PreflopSpot, boolean][] = [
          [{ kind: "vs-rfi", hero: a, opener: b }, after],
          [{ kind: "vs-3bet", hero: a, threeBettor: b }, !after],
          [{ kind: "vs-4bet", hero: a, fourBettor: b }, after],
          [{ kind: "vs-5bet", hero: a, fiveBettor: b }, !after],
        ];
        for (const [spot, expected] of spots) {
          const t = getPreflopTable(spot);
          if (expected) {
            expect(t, JSON.stringify(spot)).not.toBeNull();
            expect(t!.spot).toEqual(spot);
          } else {
            expect(t, JSON.stringify(spot)).toBeNull();
          }
        }
      }
    }
    // 同一位置对阵不存在
    for (const p of POSITIONS) {
      expect(getPreflopTable({ kind: "vs-rfi", hero: p, opener: p })).toBeNull();
    }
    // loadPreflopTables 返回副本，改返回值不影响查询
    const copy = loadPreflopTables();
    copy.push({} as never);
    expect(loadPreflopTables()).toHaveLength(65);
  });
});

describe("表结构和频率", () => {
  it("每张表字段齐全、类别名合法、动作与局面匹配", () => {
    for (const t of TABLES) {
      expect(t.id).toMatch(/^6max-100bb\//);
      expect(t.game).toBe("6max-cash-100bb");
      expect(t.source.title).toContain("Leakproof");
      expect(t.source.url).toContain("github.com/a-hanamoto/leakproof-preflop-ranges");
      expect(t.source.terms).toContain("CC BY 4.0");
      // 有定尺加注动作才记 raiseSizeBb
      const hasRaise = Object.values(t.strategy).some((f) => f.raise !== undefined);
      expect(t.raiseSizeBb !== undefined, t.id).toBe(hasRaise);
      if (t.raiseSizeBb !== undefined) expect(t.raiseSizeBb).toBeGreaterThan(0);
      for (const [hc, freqs] of Object.entries(t.strategy)) {
        expect(CLASS_SET.has(hc), `${t.id} ${hc}`).toBe(true);
        const allowed = ALLOWED[t.spot.kind];
        let sum = 0;
        for (const [a, f] of Object.entries(freqs)) {
          expect(ALL_ACTIONS, `${t.id} ${hc} ${a}`).toContain(a);
          expect(allowed, `${t.id} ${hc} ${a}`).toContain(a);
          expect(f, `${t.id} ${hc} ${a}`).toBeGreaterThan(0);
          expect(f, `${t.id} ${hc} ${a}`).toBeLessThanOrEqual(1);
          sum += f;
        }
        expect(Math.abs(sum - 1), `${t.id} ${hc} sum=${sum}`).toBeLessThan(1e-5);
      }
    }
  });

  it("reach 只出现在 vs-3bet 及更深的局面，取值合法且类别在 strategy 内", () => {
    for (const t of TABLES) {
      const reach = t.reach ?? {};
      if (t.spot.kind === "rfi" || t.spot.kind === "vs-rfi") {
        expect(Object.keys(reach), t.id).toHaveLength(0);
      } else {
        expect(Object.keys(reach).length, t.id).toBeGreaterThan(0);
      }
      for (const [hc, r] of Object.entries(reach)) {
        expect(r, `${t.id} ${hc}`).toBeGreaterThan(0);
        expect(r, `${t.id} ${hc}`).toBeLessThan(1);
        expect(t.strategy[hc as HandClass], `${t.id} ${hc}`).toBeDefined();
      }
    }
  });
});

describe("preflopFrequencies", () => {
  it("未覆盖的类别按 100% fold 处理", () => {
    // vs-3bet UTG-vs-BB 只含 UTG 开池范围里的类别；72o 不在其中
    expect(
      preflopFrequencies({ kind: "vs-3bet", hero: "UTG", threeBettor: "BB" }, "72o"),
    ).toEqual({ fold: 1 });
    // 不存在的局面
    expect(
      preflopFrequencies({ kind: "vs-rfi", hero: "UTG", opener: "HJ" }, "AA"),
    ).toEqual({ fold: 1 });
  });

  it("返回的频率都归一化", () => {
    for (const t of TABLES) {
      for (const hc of HAND_CLASSES) {
        const f = preflopFrequencies(t.spot, hc);
        let sum = 0;
        for (const v of Object.values(f)) sum += v ?? 0;
        expect(Math.abs(sum - 1), `${t.id} ${hc}`).toBeLessThan(1e-5);
      }
    }
  });
});

describe("RFI 合理性", () => {
  const openShare = (hero: Position6) => {
    const t = getPreflopTable({ kind: "rfi", hero })!;
    let weighted = 0;
    for (const [hc, f] of Object.entries(t.strategy)) {
      weighted += combos(hc) * ((f.raise ?? 0) + (f.allin ?? 0));
    }
    return weighted / 1326;
  };

  it("开池率单调、在常识范围内", () => {
    const pct = Object.fromEntries(
      POSITIONS.filter((p) => p !== "BB").map((p) => [p, openShare(p) * 100]),
    );
    console.info("RFI 开池率:", pct);
    expect(pct.UTG!).toBeLessThan(pct.HJ!);
    expect(pct.HJ!).toBeLessThan(pct.CO!);
    expect(pct.CO!).toBeLessThan(pct.BTN!);
    expect(pct.BTN!).toBeGreaterThan(35);
    expect(pct.BTN!).toBeLessThan(55);
    expect(pct.UTG!).toBeGreaterThan(10);
    expect(pct.UTG!).toBeLessThan(22);
  });

  it("AA/KK 在所有 RFI 表里 100% 加注", () => {
    for (const hero of POSITIONS.filter((p) => p !== "BB")) {
      for (const hc of ["AA", "KK"] as HandClass[]) {
        const f = preflopFrequencies({ kind: "rfi", hero }, hc);
        expect((f.raise ?? 0) + (f.allin ?? 0), `${hero} ${hc}`).toBe(1);
      }
    }
  });

  it("UTG 的 72o 100% fold", () => {
    expect(preflopFrequencies({ kind: "rfi", hero: "UTG" }, "72o")).toEqual({ fold: 1 });
  });
});
