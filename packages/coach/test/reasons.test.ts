// 一句话原因模板：reasons.zh.yaml ≥15 个模板，每个都有渲染测试。
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseReasonsYaml, renderReason } from "../src/index";

const TABLE = parseReasonsYaml(
  readFileSync(new URL("../../../data/coach/reasons.zh.yaml", import.meta.url), "utf8"),
);

const P: Record<string, string | number> = {
  lossPct: 3.5,
  lossBb: 0.4,
  action: "跟注",
  best: "加注",
  freq: 25,
  hand: "K5o",
  sizes: "33%/75%",
  mdf: 67,
  call: 50,
  pot: 200,
  need: 25,
  equity: 33,
  spr: 1.2,
  betPct: 75,
};

describe("reasons.zh.yaml", () => {
  it("至少 15 个模板", () => {
    expect(Object.keys(TABLE).length).toBeGreaterThanOrEqual(15);
  });

  // 每个模板一个渲染用例
  const CASES: [string, string][] = [
    ["grade.best", "基本为零"],
    ["grade.mixed", "混合策略"],
    ["grade.ok", "可接受"],
    ["grade.mistake", "更好的选择是 加注"],
    ["grade.blunder", "大错"],
    ["l1.freq.best", "标准打法"],
    ["l1.freq.mixed", "混合打法"],
    ["l1.freq.low", "低频打法"],
    ["l1.freq.zero", "频率 0%"],
    ["size.mapped", "已按 33%/75% 近似"],
    ["range.advantage", "范围优势"],
    ["nut.advantage", "坚果优势"],
    ["mdf.call", "MDF 约 67%"],
    ["potodds.enough", "需要 25% 胜率"],
    ["potodds.short", "该弃牌"],
    ["multiway.bluff-down", "诈唬频率要显著降低"],
    ["multiway.value-up", "价值下注门槛提高"],
    ["spr.low", "SPR 只有 1.2"],
    ["river.bluffcatch", "只能赢诈唬"],
    ["texture.dry", "高频小注"],
    ["texture.wet", "尺度反而要大"],
    ["monotone.caution", "单色面"],
    ["thin.value", "薄价值"],
    ["value.raise", "价值拿满"],
    ["giveup.weak", "直接放弃"],
    ["heuristic.l4", "启发式建议"],
  ];

  it.each(CASES)("%s 渲染包含关键文案", (key, snippet) => {
    const out = renderReason(key, P, TABLE);
    expect(out).toContain(snippet);
    expect(out).not.toMatch(/\{[a-zA-Z]+\}/); // 所有占位符都被替换了
  });

  it("未知 key 抛错；缺参数时占位符原样保留", () => {
    expect(() => renderReason("no.such.key", {}, TABLE)).toThrow();
    expect(renderReason("grade.ok", { lossPct: 1, lossBb: 0.1 }, TABLE)).toContain("{best}");
  });
});
