// 性能与统计基准：10 万手 6 人桌新手 Bot 要在 60 秒内跑完，并输出统计表供报告引用。
import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import type { TableConfig } from "@pp/engine";
import { createNoviceBot, runHands, type SeatSpec } from "../src/index";

const CFG: TableConfig = { maxSeats: 6, smallBlind: 5, bigBlind: 10 };

describe("10 万手基准", () => {
  it("6 人桌 NoviceBot 10 万手 < 60s", { timeout: 180_000 }, () => {
    const seats: SeatSpec[] = [0, 1, 2, 3, 4, 5].map((seat) => ({
      seat,
      bot: createNoviceBot({ name: `n${seat}` }),
      stack: 1000,
    }));
    const t0 = Date.now();
    const res = runHands({ config: CFG, seats, hands: 100_000, rng: seededRng(2026) });
    const ms = Date.now() - t0;
    console.log(`\n[perf] 100000 hands in ${ms} ms (${(ms / 1000).toFixed(1)}s), illegal=${res.illegalActions}`);
    console.log("[perf] seat | VPIP | PFR | 3bet | foldTo3b | cbet | foldToCbet | AF | WTSD | WSD | bb/100");
    for (const seat of [0, 1, 2, 3, 4, 5]) {
      const s = res.stats[seat]!;
      const pct = (v: number | null) => (v === null ? "  null" : `${(v * 100).toFixed(1)}%`);
      console.log(
        `[perf]    ${seat} | ${pct(s.vpip.value)} | ${pct(s.pfr.value)} | ${pct(s.threeBet.value)} | ` +
          `${pct(s.foldToThreeBet.value)} | ${pct(s.cbet.value)} | ${pct(s.foldToCbet.value)} | ` +
          `${s.af.value === null ? "null" : s.af.value.toFixed(2)} | ${pct(s.wtsd.value)} | ` +
          `${pct(s.wsd.value)} | ${s.bbPer100.value === null ? "null" : s.bbPer100.value.toFixed(1)}`,
      );
    }
    expect(res.handsPlayed).toBe(100_000);
    expect(ms).toBeLessThan(60_000);
  });
});
