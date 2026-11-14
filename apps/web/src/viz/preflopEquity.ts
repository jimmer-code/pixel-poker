// 翻前 169 类对随机手牌的权益表（档位划分用）。
// 权益本身由 @pp/evaluator 的 equityVsRanges 算（固定种子蒙特卡洛），这里只做
// 「算一次 → 缓存」；不是在 UI 里另写一套翻前牌力。首次打开复盘页时在后台算完
// 缓存（约 65ms / 169 类 × 400 次抽样，实测），不阻塞首屏。
import {
  HAND_CLASSES,
  combosOf,
  equityVsRanges,
  type HandClass,
  type Rng,
  type WeightedCombo,
} from "@pp/evaluator";
import { preflopTierOf, type PreflopTier } from "./tiers";

export type PreflopEquityTable = ReadonlyMap<HandClass, number>;

let cached: PreflopEquityTable | null = null;
let pending: Promise<PreflopEquityTable> | null = null;

function allCombos(): WeightedCombo[] {
  return HAND_CLASSES.flatMap((hc) => combosOf(hc).map((cards) => ({ cards, weight: 1 })));
}

function compute(rng: Rng, iterations: number): PreflopEquityTable {
  const all = allCombos();
  const out = new Map<HandClass, number>();
  for (const hc of HAND_CLASSES) {
    const combo = combosOf(hc)[0]!;
    out.set(hc, equityVsRanges(combo, [all], [], { rng, iterations }).equity[0] ?? 0);
  }
  return out;
}

/** 同步取（已算好时）；没算好返回 null（调用方先用兜底档位）。 */
export function preflopEquityTable(): PreflopEquityTable | null {
  return cached;
}

/** 异步准备：同一份进程内只算一次；失败时返回空表（界面退化为「弱牌」档）。 */
export async function ensurePreflopEquityTable(
  rng: Rng,
  iterations = 400,
): Promise<PreflopEquityTable> {
  if (cached) return cached;
  pending ??= (async () => {
    // 让首屏先渲染，再算这一小段（65ms）。
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    cached = compute(rng, iterations);
    return cached;
  })();
  try {
    return await pending;
  } catch {
    pending = null;
    return new Map();
  }
}

/** 测试用：重置缓存。 */
export function resetPreflopEquityTable(): void {
  cached = null;
  pending = null;
}

/** 单类别的档位（查表；没有表时按「弱牌」兜底）。 */
export function preflopTierFor(hc: HandClass, table: PreflopEquityTable | null): PreflopTier {
  const eq = table?.get(hc);
  return eq === undefined ? "weak" : preflopTierOf(eq);
}
