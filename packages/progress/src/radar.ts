// 雷达图数据（PLAN 6.3 用途之一）：把概念树顶层归并成 mastery.yaml 里配置的
// 6–8 个大类，各类分数 = 子树并集上的衰减加权熟练度。
import { tr } from "@pp/i18n";
import { conceptChildren, conceptSubtree, weightedMastery } from "./mastery";
import type { EvalContext, ProgressState } from "./types";

export interface RadarSlice {
  id: string;
  label: string;
  score: number;
  /** 这一类有多少条证据；0 = 还没测过（界面显示「未测」而不是 0 分）。 */
  samples: number;
}

export function radar(state: ProgressState, ctx: EvalContext): RadarSlice[] {
  const children = conceptChildren(ctx.concepts);
  return ctx.config.radar.map((g) => {
    const sub = new Set<string>();
    for (const r of g.roots) {
      for (const id of conceptSubtree(ctx.concepts, r, children)) sub.add(id);
    }
    const evs = state.mastery.events.filter((e) => e.conceptIds.some((t) => sub.has(t)));
    const label = g.labelEn !== undefined ? tr(g.labelEn, g.label) : g.label;
    return { id: g.id, label, score: weightedMastery(evs, ctx.config, ctx.now), samples: evs.length };
  });
}
