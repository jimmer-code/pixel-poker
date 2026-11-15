// T-41 回归：发牌与 Bot 决策用独立随机数流（web GameController 侧）。
// 同种子下，每次决策取 1 次随机数 vs 取 50 次随机数的 Bot，200 手的底牌和公共牌逐手完全相同；
// Bot 拿到的是派生只读子流，不是发牌流。
import { describe, expect, it } from "vitest";
import { seededRng, type Rng } from "@pp/evaluator";
import type { Action, Observation, TableState } from "@pp/engine";
import { GameController } from "../src/game/controller";

const HANDS = 200;
const instant = (): Promise<void> => Promise.resolve();

async function waitFor(predicate: () => boolean, timeoutMs = 60_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("测试等待超时");
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** 只看牌面的保守策略：能过牌就过牌，跟注额不超过当前池就跟注，否则弃牌。 */
function pickAction(obs: Observation): Action {
  const la = obs.legal!;
  if (la.canCheck) return { type: "check" };
  if (la.callAmount > 0 && la.callAmount <= obs.pot) return { type: "call" };
  return { type: "fold" };
}

/** 每次决策取 take 次随机数（丢掉取值），行动只由 Observation 决定。 */
function hungryBot(take: number, seen: Rng[]): {
  decide: (obs: Observation, rng: Rng) => { action: Action; thinkMs: number };
  kind: string;
  name: string;
  draws: () => number;
} {
  let draws = 0;
  return {
    kind: `hungry-${take}`,
    name: `贪吃${take}`,
    draws: () => draws,
    decide(obs, rng) {
      for (let i = 0; i < take; i++) {
        rng.next();
        draws++;
      }
      seen.push(rng);
      return { action: pickAction(obs), thinkMs: 0 };
    },
  };
}

interface Cards {
  id: number;
  holes: [number, string, string][];
  board: string[];
}

function cardsOf(state: TableState): Cards | null {
  const h = state.hand;
  if (!h || !h.finished) return null;
  const holes = h.holeCards
    .map((cards, seat) => (cards ? [seat, cards[0], cards[1]] as [number, string, string] : null))
    .filter((x): x is [number, string, string] => x !== null);
  return { id: h.id, holes, board: [...h.board] };
}

interface RunOutput {
  cards: Cards[];
  draws: () => number;
  seen: Rng[];
}

async function runWith(take: number): Promise<RunOutput> {
  const source: Rng & { __dealStream?: boolean } = Object.assign(seededRng(20261115), {
    __dealStream: true,
  });
  const seen: Rng[] = [];
  const opponents = [1, 2, 3, 4, 5].map(() => hungryBot(take, seen));
  const hero = hungryBot(take, seen);
  const controller = new GameController({
    rng: source,
    speed: "max",
    sleep: instant,
    bots: opponents,
    autoplay: { hands: HANDS, bot: hero },
  });

  // 每手结束时从引擎状态里取整手牌（所有座位的底牌 + 公共牌）；Bot 观测里看不到别人的底牌。
  const internals = controller as unknown as { state: TableState };
  const records = new Map<number, Cards>();
  const capture = (): void => {
    const cards = cardsOf(internals.state);
    if (cards && !records.has(cards.id)) records.set(cards.id, cards);
  };
  const unsubscribe = controller.subscribe(capture);
  controller.start();
  await waitFor(() => controller.getSnapshot().done);
  capture();
  unsubscribe();
  controller.stop();

  const view = controller.getSnapshot();
  expect(view.handsPlayed).toBe(HANDS);
  expect(view.errors).toEqual([]);
  // Bot 的 rng 是派生只读子流：不代表源/发牌流，没有标记，且被冻结
  expect(seen.length).toBeGreaterThan(0);
  for (const rng of seen) {
    expect(rng).not.toBe(source);
    expect((rng as unknown as { __dealStream?: boolean }).__dealStream).toBeUndefined();
    expect(Object.isFrozen(rng)).toBe(true);
  }
  const cards = [...records.values()].sort((a, b) => a.id - b.id);
  return { cards, draws: hero.draws, seen };
}

describe("GameController 分流回归（T-41）", () => {
  it("同种子、每次决策取 1 次 vs 50 次随机数：200 手底牌和公共牌逐手相同", async () => {
    const a = await runWith(1);
    const b = await runWith(50);
    expect(a.cards).toHaveLength(HANDS);
    expect(b.cards).toHaveLength(HANDS);
    expect(b.cards).toEqual(a.cards);
    // 覆盖到摊牌：不少手打满五张公共牌，公共牌的比较才有意义
    expect(a.cards.filter((c) => c.board.length === 5).length).toBeGreaterThan(HANDS / 4);
    // 两个 Bot 真的取了不同次数的随机数（否则这个测试没有意义）
    expect(a.draws()).toBeGreaterThan(0);
    expect(b.draws()).toBe(a.draws() * 50);
  });
});
