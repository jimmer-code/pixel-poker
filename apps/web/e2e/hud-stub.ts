import type { Page } from "@playwright/test";
import { getFixtureExplain } from "../src/hud/fixtures/explanation";

/** T-29 HUD e2e fixture：复用生产目录里的完整 Explanation/DecisionReview。 */
export async function installHudStub(page: Page): Promise<void> {
  await page.addInitScript(
    (payload) => {
      const w = window as unknown as { __PP_EXPLAIN__?: unknown; __PP_GTO_ADVISOR__?: unknown };
      const explanation = payload.explanation;
      const decisionReview = payload.decisionReview;
      w.__PP_EXPLAIN__ = () => ({ explanation, decisionReview });
      w.__PP_GTO_ADVISOR__ = () => ({
        advise: async () => ({
          spot: {
            source: "L2",
            approximate: false,
            approximations: [],
            actions: explanation.freqBar.map((segment) => ({
              action: segment.action,
              freq: segment.freq,
              ev: segment.ev,
            })),
            pot: 200,
            bigBlind: 20,
          },
          layer: "L2",
          approx: false,
          approximations: [],
          offGtoLine: false,
          ranges: {},
          timing: { totalMs: 1, solveMs: 1 },
        }),
        prewarm: () => undefined,
      });
    },
    getFixtureExplain(),
  );
}
