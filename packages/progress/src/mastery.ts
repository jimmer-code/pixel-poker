// 熟练度模型（PLAN 6.3）：
// - 证据流水按时间衰减加权平均：score = Σw_i·d_i·s_i / (priorWeight + Σw_i·d_i)，
//   d_i = 0.5^((now−at_i)/半衰期)。先验分压低未证明的概念（默认 0 → 遗忘后回落到 0）。
// - 父概念由子概念汇总：事件打到叶子标签上，聚合某概念时取其整棵子树命中的证据。
import type { ConceptIndex } from "@pp/coach";
import type { EvalContext, MasteryConfig, MasteryEvent, ProgressState } from "./types";

export const DAY_MS = 86_400_000;

/** 父 → 直接子概念 索引（每个概念只在一层出现，父指针唯一）。 */
export function conceptChildren(idx: ConceptIndex): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const n of idx.values()) {
    if (n.parent === null) continue;
    const l = m.get(n.parent);
    if (l) l.push(n.id);
    else m.set(n.parent, [n.id]);
  }
  return m;
}

/** id + 全部子孙（树里不存在的 id 返回只含自身的集合）。 */
export function conceptSubtree(
  idx: ConceptIndex,
  id: string,
  children?: Map<string, string[]>,
): Set<string> {
  const ch = children ?? conceptChildren(idx);
  const out = new Set<string>([id]);
  const stack = [id];
  while (stack.length > 0) {
    for (const c of ch.get(stack.pop()!) ?? []) {
      if (!out.has(c)) {
        out.add(c);
        stack.push(c);
      }
    }
  }
  return out;
}

/** 单条证据在 now 时刻的衰减后权重。 */
export function decayedWeight(e: MasteryEvent, now: number, halfLifeDays: number): number {
  const dt = Math.max(0, now - e.at); // 未来时间按 now 计
  return e.w * Math.pow(0.5, dt / (halfLifeDays * DAY_MS));
}

/** 一组证据 → 0–100 熟练度（含先验）。 */
export function weightedMastery(
  events: readonly MasteryEvent[],
  cfg: MasteryConfig,
  now: number,
): number {
  let num = cfg.priorWeight * cfg.priorScore;
  let den = cfg.priorWeight;
  for (const e of events) {
    const d = decayedWeight(e, now, cfg.halfLifeDays);
    num += d * e.s;
    den += d;
  }
  return den > 0 ? (num / den) * 100 : 0;
}

/** 单个概念（含子树汇总）的熟练度 0–100。 */
export function masteryOf(state: ProgressState, conceptId: string, ctx: EvalContext): number {
  const sub = conceptSubtree(ctx.concepts, conceptId);
  const evs = state.mastery.events.filter((e) => e.conceptIds.some((t) => sub.has(t)));
  return weightedMastery(evs, ctx.config, ctx.now);
}

/** 全概念熟练度（树里全部 id + 事件里出现过但树外的 id）。 */
export function masteryAll(state: ProgressState, ctx: EvalContext): Record<string, number> {
  const children = conceptChildren(ctx.concepts);
  const cache = new Map<string, Set<string>>();
  const subOf = (id: string) => {
    let s = cache.get(id);
    if (!s) {
      s = conceptSubtree(ctx.concepts, id, children);
      cache.set(id, s);
    }
    return s;
  };
  const ids = new Set<string>(ctx.concepts.keys());
  for (const e of state.mastery.events) for (const t of e.conceptIds) ids.add(t);
  const out: Record<string, number> = {};
  for (const id of ids) {
    const sub = subOf(id);
    out[id] = weightedMastery(
      state.mastery.events.filter((e) => e.conceptIds.some((t) => sub.has(t))),
      ctx.config,
      ctx.now,
    );
  }
  return out;
}
