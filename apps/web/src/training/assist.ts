// HUD 辅助档位的自动计算。当前决策点只读能力模型；手动覆盖仍由
// @pp/progress.assistTier 在概念层优先处理。
import { assistTier } from "@pp/progress";
import { loadCoachData, tagDecision } from "@pp/coach";
import type { Advice } from "@pp/advisor";
import type { Observation } from "@pp/engine";
import { loadProgressState } from "../learn/storage";
import type { AssistLevel } from "../settings";

const RANK: Record<AssistLevel, number> = { L3: 0, L2: 1, L1: 2 };

/** 读取当前概念的生效档位；多个概念取更需要帮助的一档。 */
export async function autoAssistForDecision(obs: Observation, advice: Advice): Promise<{ tier: AssistLevel; conceptIds: string[] }> {
  try {
    const [state, data] = await Promise.all([loadProgressState(), loadCoachData()]);
    const conceptIds = tagDecision(obs, advice.spot, data.concepts);
    let tier: AssistLevel = "L1";
    for (const id of conceptIds) {
      const next = assistTier(state, id);
      if (RANK[next] < RANK[tier]) tier = next;
    }
    // 没有概念标签时保守地保持全辅助。
    return { tier: conceptIds.length === 0 ? "L3" : tier, conceptIds };
  } catch {
    return { tier: "L3", conceptIds: [] };
  }
}
