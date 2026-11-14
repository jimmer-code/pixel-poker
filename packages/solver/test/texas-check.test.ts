// TexasSolver 抽查存档的 slow 回归测试。
// 运行时只重解 postflop-solver；TexasSolver 二进制不属于测试依赖。

import { describe, expect, it } from "vitest";
import { loadArchive, runNative, specForCase } from "../scripts/texas-check.mjs";

function actionKey(a: { kind: string; amount?: number }) {
  if (a.kind === "check" || a.kind === "call" || a.kind === "fold") return a.kind;
  return `${a.kind}:${Number(a.amount ?? 0).toFixed(6)}`;
}

function assertNodeReplay(stored: any, actual: any) {
  expect(actual).toBeTruthy();
  expect(actual.actions.map(actionKey)).toEqual(stored.actions);
  const actualHands = new Map((actual.hands ?? []).map((h: any) => [h.hand, h.freqs]));
  for (const [hand, ref] of Object.entries(stored.hands)) {
    const freqs = actualHands.get(hand) as number[] | undefined;
    expect(freqs, `${hand} missing from replay`).toBeTruthy();
    expect(freqs).toHaveLength((ref as any).freqs.length);
    for (let i = 0; i < (ref as any).freqs.length; i++) {
      expect(freqs![i]).toBeCloseTo((ref as any).freqs[i], 4);
    }
  }
}

describe("TexasSolver 抽查存档", () => {
  const archive = loadArchive();

  it("保存了至少 12 个局面，包含真实场景范围并明确记录比较状态", () => {
    expect(archive.cases.length).toBeGreaterThanOrEqual(12);
    expect(archive.results).toHaveLength(archive.cases.length);
    expect(archive.texasSolver.commit).toBe("02c8021ee1307c18aa1e76b772c6ae1451601bc6");
    expect(archive.results.every((r: any) => ["comparable", "differs"].includes(r.referenceStatus))).toBe(true);
    const scenarioResults = archive.results.filter((r: any) => r.id.includes("scenario"));
    expect(scenarioResults.length).toBe(4);
    expect(Math.min(...scenarioResults.map((r: any) => r.rangeCounts.texasRoot))).toBeGreaterThan(100);
    expect(scenarioResults[0].texas.root.player).toBe(1);
    expect(scenarioResults[0].texas.response.player).toBe(0);
    expect(scenarioResults[0].native.root.player).toBe("oop");
    expect(scenarioResults[0].native.response.player).toBe("ip");
    expect(archive.results.some((r: any) => r.referenceStatus === "differs")).toBe(true);
    expect(archive.results.every((r: any) => r.analysis.length > 0)).toBe(true);
    expect(archive.results.every((r: any) => r.texas.maxIterations === 20_000)).toBe(true);
    expect(archive.results.filter((r: any) => r.referenceStatus === "comparable").every((r: any) => r.texas.exploitabilityPct !== null && r.texas.exploitabilityPct <= 0.3)).toBe(true);
    expect(archive.results.filter((r: any) => r.referenceStatus === "differs").every((r: any) =>
      r.texas.exploitabilityPct !== null && (r.texas.exploitabilityPct <= 0.3 || r.analysis.includes("收敛不足")))).toBe(true);
    for (const r of archive.results) {
      if (r.referenceStatus === "comparable") {
        expect(r.comparison.root.overallMaxDiffPp).toBeLessThanOrEqual(archive.thresholds.overallActionDiffPp);
        expect(r.comparison.root.handWeightedMeanDiffPp).toBeLessThanOrEqual(archive.thresholds.handMeanDiffPp);
        if (r.comparison.response) {
          expect(r.comparison.response.overallMaxDiffPp).toBeLessThanOrEqual(archive.thresholds.overallActionDiffPp);
          expect(r.comparison.response.handWeightedMeanDiffPp).toBeLessThanOrEqual(archive.thresholds.handMeanDiffPp);
        }
      } else {
        const rootMiss = r.comparison.root.overallMaxDiffPp > archive.thresholds.overallActionDiffPp ||
          r.comparison.root.handWeightedMeanDiffPp > archive.thresholds.handMeanDiffPp;
        const responseMiss = r.comparison.response && (
          r.comparison.response.overallMaxDiffPp > archive.thresholds.overallActionDiffPp ||
          r.comparison.response.handWeightedMeanDiffPp > archive.thresholds.handMeanDiffPp
        );
        const convergenceMiss = r.texas.exploitabilityPct > 0.3;
        expect(rootMiss || responseMiss || convergenceMiss, `${r.id} differs without evidence`).toBe(true);
      }
    }
    expect(archive.results.filter((r: any) => r.id.includes("scenario")).every((r: any) =>
      r.comparison.root.topHands.length === 5 && r.comparison.response.topHands.length === 5 &&
      r.comparison.root.mappingAligned && r.comparison.response.mappingAligned)).toBe(true);
    for (const r of archive.results.filter((r: any) => r.theory)) {
      expect(r.theory.native.bluffShare).toBeCloseTo(r.theory.expectedBluffShare, 1);
      expect(r.theory.native.callFrequency).toBeCloseTo(r.theory.expectedMdf, 1);
    }
  });

  it("用原生 postflop-solver 重解存档局面，结果可复现且 exploitability ≤ 0.3%", () => {
    for (const c of archive.cases) {
      const stored = archive.results.find((r: any) => r.id === c.id);
      expect(stored, `${c.id} missing archive result`).toBeTruthy();
      const actual = runNative(c);
      expect(actual.exploitabilityPct, `${c.id} exploitability`).toBeLessThanOrEqual(0.3);
      expect(specForCase(c).targetExploitabilityPct).toBe(0.3);
      assertNodeReplay(stored.native.root, actual.root);
      const betIndex = actual.root.actions.findIndex((a: any) => a.kind === "bet");
      if (betIndex >= 0 && stored.native.response) {
        assertNodeReplay(stored.native.response, actual.root.children?.[betIndex]);
      }
    }
  }, 120_000);
});
