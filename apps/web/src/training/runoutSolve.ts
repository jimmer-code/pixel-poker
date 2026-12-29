import type { Card } from "@pp/evaluator";
import { solveSpec } from "@pp/solver";
import type { RunoutCell, RunoutInput } from "./runout";

export async function solveRunout(input: RunoutInput, card: Card): Promise<RunoutCell> {
  const { heroRange, villainRange, hero, position, pot, bigBlind, effectiveStack } = input;
  const ip = position === "ip";
  const result = await solveSpec({
    board: [...input.board, card],
    oopRange: ip ? villainRange : heroRange,
    ipRange: ip ? heroRange : villainRange,
    pot,
    effectiveStack,
    betTree: {
      flop: { bet: "66%" },
      turn: { bet: "33%, 75%" },
      river: { bet: input.board.length === 3 ? "75%" : "33%, 75%" },
      forceAllinThreshold: 0.15,
    },
    expandDepth: ip ? 1 : 0,
    maxIterations: input.board.length === 3 ? 12 : 40,
    targetExploitabilityPct: 0.5,
  });
  const { root, exploitabilityPct } = result;
  const check = root.actions?.findIndex((a) => a.kind === "check") ?? -1;
  const node = ip ? root.children?.[check] : root;
  const hand = node?.hands?.find((h) => h.hand === hero[0] + hero[1] || h.hand === hero[1] + hero[0]);
  if (node?.player !== position || !node.actions?.length || !hand ||
      !Number.isFinite(hand.ev) || !Number.isFinite(exploitabilityPct)) {
    throw new Error("Missing runout strategy");
  }
  const actions = node.actions.map<RunoutCell["actions"][number]>(({ kind, amount }, index) => {
    const freq = hand.freqs[index]!;
    const evBb = hand.evs[index]! / bigBlind;
    if ((kind !== "check" && kind !== "bet" && kind !== "allin") ||
        !Number.isFinite(freq) || !Number.isFinite(evBb)) throw new Error("Invalid runout action");
    return { kind, amountBb: (amount ?? 0) / bigBlind, freq, evBb };
  });
  const attack = actions.reduce((sum, a) => sum + (a.kind === "check" ? 0 : a.freq), 0);
  return { card, actions, evBb: hand.ev / bigBlind, attack: Math.min(1, Math.max(0, attack)), exploitabilityPct };
}
