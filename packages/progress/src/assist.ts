// 辅助档位（PLAN 6.1A）：L3 全辅助 → L2 半辅助 → L1 无辅助。
// 自动档位 = f(熟练度, 阈值)，带滞回：升级要 ≥ 阈值，跌回要 < 阈值−滞回带。
// 手动覆盖优先于自动；清除手动后回到自动档。
import type { AssistConfig, AssistTier, ProgressState } from "./types";

const RANK: Record<AssistTier, number> = { L3: 0, L2: 1, L1: 2 };

/** 当前生效档位：手动 > 自动 > 默认 L3。 */
export function assistTier(state: ProgressState, conceptId: string): AssistTier {
  return state.assist.manual[conceptId] ?? state.assist.auto[conceptId] ?? "L3";
}

/** 设置/清除手动档位（tier=null 清除，回到自动）。不修改入参。 */
export function setAssistOverride(
  state: ProgressState,
  conceptId: string,
  tier: AssistTier | null,
): ProgressState {
  const manual = { ...state.assist.manual };
  if (tier === null) delete manual[conceptId];
  else manual[conceptId] = tier;
  return { ...state, assist: { ...state.assist, manual } };
}

/**
 * 熟练度更新后推进自动档位（带滞回）。
 * - 降辅助（L3→L2→L1）：熟练度 ≥ 阈值即可；
 * - 升辅助（L1→L2→L3）：熟练度 < 当前档阈值 − hysteresis 才回退。
 */
export function stepTier(cur: AssistTier, mastery: number, cfg: AssistConfig): AssistTier {
  const target: AssistTier = mastery >= cfg.l1At ? "L1" : mastery >= cfg.l2At ? "L2" : "L3";
  if (RANK[target] >= RANK[cur]) return target;
  const need = cur === "L1" ? cfg.l1At : cfg.l2At;
  return mastery < need - cfg.hysteresis ? target : cur;
}
