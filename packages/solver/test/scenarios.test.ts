// data/scenarios/6max-100bb.yaml 的正确性：
// 1. 每个启用场景的双方范围与 @pp/strategy 的 rangeOf 输出等价（组合→权重集合一致）；
// 2. pot/effectiveStack 与开池尺度公式一致；
// 3. srp-btn-vs-sb 被禁用（上游表 SB 对 BTN 无 call 分支）。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { parseRange, type WeightedCombo } from "@pp/evaluator";
import { getPreflopTable, rangeOf, type PreflopActionName, type PreflopSpot } from "@pp/strategy";

interface ScenarioYaml {
  id: string;
  kind: "srp" | "3bet";
  enabled: boolean;
  note?: string;
  pot: number;
  effectiveStack: number;
  oop: { pos: string; table: string; action: PreflopActionName; classes: number; combos: number };
  ip: { pos: string; table: string; action: PreflopActionName; classes: number; combos: number };
  oopRange: string;
  ipRange: string;
}

const doc = parseYaml(
  readFileSync(
    fileURLToPath(new URL("../../../data/scenarios/6max-100bb.yaml", import.meta.url)),
    "utf8",
  ),
) as { scenarios: ScenarioYaml[] };

const POSTFLOP = ["SB", "BB", "UTG", "HJ", "CO", "BTN"]; // 小位先动

/** "6max-100bb/vs-rfi/BB-vs-BTN" 这种 table 键 → PreflopSpot。 */
function spotOfTableKey(key: string): PreflopSpot {
  const [game, kind, rest] = key.split("/") as [string, string, string];
  if (game !== "6max-100bb") throw new Error(`bad table key ${key}`);
  if (kind === "rfi") return { kind: "rfi", hero: rest as never };
  const [hero, , other] = rest.split("-") as [never, string, never];
  if (kind === "vs-rfi") return { kind: "vs-rfi", hero, opener: other };
  if (kind === "vs-3bet") return { kind: "vs-3bet", hero, threeBettor: other };
  if (kind === "vs-4bet") return { kind: "vs-4bet", hero, fourBettor: other };
  if (kind === "vs-5bet") return { kind: "vs-5bet", hero, fiveBettor: other };
  throw new Error(`bad table key ${key}`);
}

/** rangeOf 输出 → Map<组合, 权重>（组合键 = 两牌按字符串序拼接）。 */
function comboMap(combos: readonly WeightedCombo[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const wc of combos) {
    const [a, b] = wc.cards;
    const k = a < b ? `${a}${b}` : `${b}${a}`;
    m.set(k, wc.weight);
  }
  return m;
}

function expectSameCombos(actual: Map<string, number>, expected: Map<string, number>, label: string) {
  expect(actual.size, `${label} combo count`).toBe(expected.size);
  for (const [k, w] of expected) {
    expect(actual.get(k), `${label} ${k}`).toBeCloseTo(w, 5);
  }
}

describe("data/scenarios/6max-100bb.yaml", () => {
  const enabled = doc.scenarios.filter((s) => s.enabled !== false);

  it("范围与 rangeOf 输出一致（组合集合 + 权重）", () => {
    for (const s of enabled) {
      for (const side of ["oop", "ip"] as const) {
        const part = s[side];
        const spot = spotOfTableKey(part.table);
        const expected = comboMap(rangeOf(spot, part.action));
        const actual = comboMap(parseRange(s[`${side}Range`]));
        expectSameCombos(actual, expected, `${s.id} ${side}`);
        // combos/classes 数字与数据一致
        expect(part.classes).toBeGreaterThan(0);
        expect(Math.abs(part.combos - [...expected.values()].reduce((a, b) => a + b, 0))).toBeLessThan(0.5);
      }
    }
  });

  it("pot / effectiveStack = 开池尺度公式（1bb=100 筹码）", () => {
    for (const s of enabled) {
      // 找出加注方的表：srp → rfi/<opener>；3bet → vs-rfi/<3bettor>-vs-<opener>
      const line = s.kind === "srp" ? s.ip.action === "raise" ? s.ip : s.oop : s.oop.action === "raise" ? s.oop : s.ip;
      const sizeBb = getPreflopTable(spotOfTableKey(line.table))!.raiseSizeBb!;
      const players = [s.oop.pos, s.ip.pos];
      const dead = 1.5 - (players.includes("SB") ? 0.5 : 0) - (players.includes("BB") ? 1 : 0);
      expect(s.pot, s.id).toBe(Math.round((2 * sizeBb + dead) * 100));
      expect(s.effectiveStack, s.id).toBe(Math.round((100 - sizeBb) * 100));
    }
  });

  it("OOP 是翻后先行动方（位置序更小）", () => {
    for (const s of enabled) {
      expect(POSTFLOP.indexOf(s.oop.pos)).toBeLessThan(POSTFLOP.indexOf(s.ip.pos));
    }
  });

  it("srp-btn-vs-sb 存在但禁用并注明原因", () => {
    const s = doc.scenarios.find((x) => x.id === "srp-btn-vs-sb")!;
    expect(s).toBeDefined();
    expect(s.enabled).toBe(false);
    expect(s.note).toMatch(/call/);
  });
});
