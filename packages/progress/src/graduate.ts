// 毕业判定（PLAN 7.4）：对 GTO Bot 累计打满 minHands 手，
// 平均每决策 EV 损失 < 阈值 %pot 且大错率 < 阈值（严格小于）。
import type { GraduationAcc, GraduationConfig, MasteryConfig } from "./types";

export interface GraduationStatus {
  hands: number;
  decisions: number;
  /** 平均每决策 EV 损失（%pot）；无决策样本为 null。 */
  avgEvLossPotPct: number | null;
  /** 大错率 0..1；无决策样本为 null。 */
  blunderRate: number | null;
  eligible: boolean;
  minHands: number;
  maxAvgEvLossPotPct: number;
  maxBlunderRate: number;
}

export function graduationStatusOf(
  acc: GraduationAcc,
  cfg: GraduationConfig,
): GraduationStatus {
  const avg = acc.decisions > 0 ? acc.evLossSumPotPct / acc.decisions : null;
  const rate = acc.decisions > 0 ? acc.blunders / acc.decisions : null;
  const eligible =
    acc.hands >= cfg.minHands && avg !== null && avg < cfg.maxAvgEvLossPotPct && rate !== null && rate < cfg.maxBlunderRate;
  return {
    hands: acc.hands,
    decisions: acc.decisions,
    avgEvLossPotPct: avg,
    blunderRate: rate,
    eligible,
    minHands: cfg.minHands,
    maxAvgEvLossPotPct: cfg.maxAvgEvLossPotPct,
    maxBlunderRate: cfg.maxBlunderRate,
  };
}

export function graduationStatus(
  state: { graduation: GraduationAcc },
  config: MasteryConfig,
): GraduationStatus {
  return graduationStatusOf(state.graduation, config.graduation);
}
