// 用真实 @pp/evaluator（不注入测试评估器）跑引擎，防止「测试评估器比真实评估器宽松」掩盖问题。
import { describe, expect, it } from "vitest";
import { seededRng } from "@pp/evaluator";
import { applyAction, createTable, legalActions, sitDown, startHand, type TableState } from "../src";

function table(stacks: number[]): TableState {
  let s = createTable({ maxSeats: 6, smallBlind: 1, bigBlind: 2 });
  stacks.forEach((stack, i) => { s = sitDown(s, i, { playerId: `p${i}`, name: `P${i}`, stack }); });
  return s;
}
const total = (s: TableState) => s.seats.reduce((a, x) => a + (x?.stack ?? 0), 0);

describe("engine with the real evaluator", () => {
  it("hand won by folds preflop does not evaluate hole cards", () => {
    let s = startHand(table([100, 100]), seededRng(1));
    s = applyAction(s, 0, { type: "raise", to: 100 });
    s = applyAction(s, 1, { type: "fold" });
    expect(s.hand!.finished).toBe(true);
    expect(total(s)).toBe(200);
  });

  it("300 random hands conserve chips", () => {
    const rng = seededRng(7);
    let s = table([200, 150, 300, 80, 500, 120]);
    const start = total(s);
    for (let h = 0; h < 300 && s.seats.filter((x) => x && x.stack > 0).length >= 2; h++) {
      s = startHand(s, rng);
      while (!s.hand!.finished) {
        const l = legalActions(s)!;
        const r = rng.next();
        const a =
          l.betRange && r < 0.25 ? { type: l.betRange.kind, to: l.betRange.min } as const
          : r < 0.45 && !l.canCheck ? { type: "fold" } as const
          : l.canCheck ? { type: "check" } as const : { type: "call" } as const;
        s = applyAction(s, l.seat, a);
      }
      expect(total(s)).toBe(start);
    }
  });
});
