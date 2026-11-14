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

  it("保存了至少 12 个局面，并明确记录上游阻塞", () => {
    expect(archive.cases.length).toBeGreaterThanOrEqual(12);
    expect(archive.results).toHaveLength(archive.cases.length);
    expect(archive.texasSolver.commit).toBe("02c8021ee1307c18aa1e76b772c6ae1451601bc6");
    expect(archive.results.every((r: any) => r.referenceStatus === "blocked-upstream")).toBe(true);
    expect(archive.results.some((r: any) => r.comparison.root.overallMaxDiffPp > archive.thresholds.overallActionDiffPp)).toBe(true);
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
