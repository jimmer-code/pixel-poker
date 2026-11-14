// T-24 e2e 共享注入：稳定的假 GTO advisor，不依赖解库文件 / Worker / WASM。
// 页面里经 globalThis.__PP_GTO_ADVISOR__ 生效（见 apps/web/src/game/gto.ts），
// advise 返回「全 check」策略（非法时引擎侧自动落 call/fold），并记录调用次数。
import type { Page } from "@playwright/test";

export interface GtoStubCounts {
  calls: number;
  prewarms: number;
}

/** 在页面脚本之前注入假 advisor；之后可用 readGtoStubCounts 断言调用真的发生。 */
export async function installGtoAdvisorStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __PP_GTO_CALLS__?: number;
      __PP_GTO_PREWARMS__?: number;
      __PP_GTO_ADVISOR__?: () => unknown;
    };
    w.__PP_GTO_CALLS__ = 0;
    w.__PP_GTO_PREWARMS__ = 0;
    w.__PP_GTO_ADVISOR__ = () => ({
      advise: async (obs: { pot: number; bigBlind: number }) => {
        w.__PP_GTO_CALLS__ = (w.__PP_GTO_CALLS__ ?? 0) + 1;
        return {
          spot: {
            source: "L4",
            approximate: true,
            approximations: ["e2e-stub"],
            actions: [{ action: { kind: "check" }, freq: 1, ev: null }],
            pot: obs.pot,
            bigBlind: obs.bigBlind,
          },
          layer: "L4",
          approx: true,
          approximations: ["e2e-stub"],
          offGtoLine: false,
          ranges: {},
          timing: { totalMs: 1, solveMs: 0 },
        };
      },
      prewarm: () => {
        w.__PP_GTO_PREWARMS__ = (w.__PP_GTO_PREWARMS__ ?? 0) + 1;
      },
    });
  });
}

export async function readGtoStubCounts(page: Page): Promise<GtoStubCounts> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __PP_GTO_CALLS__?: number;
      __PP_GTO_PREWARMS__?: number;
    };
    return {
      calls: w.__PP_GTO_CALLS__ ?? 0,
      prewarms: w.__PP_GTO_PREWARMS__ ?? 0,
    };
  });
}
