// 动作按钮的选项：按钮集合永远由合法的标准尺度决定（legalChoices 语义），
// 建议（Advice）只往这些按钮上填频率和 EV，绝不因手牌建议不同而增删按钮、泄露答案。
// 纯函数，可单测。
//
// 标准尺度：
// - 翻前开池（无加注、无溜入）：2.5bb
// - 翻前隔离加注（面对溜入，无加注）：3bb + 1bb × 溜入人数（例如面对 2 个溜入 → 5bb）
// - 翻前 3-bet（面对 1 次加注）：面对加注额的 3 倍
// - 翻前 4-bet 及以上（面对 ≥2 次加注）：面对加注额的 2.2 倍
// - 翻后：33% / 75% 底池（基于跟注后底池 pot + callAmount）+ 全下
//
// 建议映射容差：
// - 翻前 L1 查表：表内只有单一 raiseSizeBb 且 freq=0 时直接省略，故唯一 raise 动作总是
//   映射到标准加注按钮（不插额外按钮，避免强牌/弱牌按钮数量不同而泄露答案）。
// - 翻前非 L1（带显式尺度）：与标准按钮差距 ≤ max(0.5bb, 标准额 × 25%) 则并入最近标准按钮，
//   否则作为额外按钮插入。
// - 翻后（L2/L3/L4）：与标准按钮差距 ≤ max(0.5bb, 跟注后底池 × 10%) 则并入最近标准按钮，
//   否则作为额外按钮插入（如 50% / 125% 底池）。
// - 未被建议命中的标准按钮：有建议时显示 freq=0、lossBb=null（不编造 EV）；无建议时两者均为 null。
import type { Advice } from "@pp/advisor";
import type { ActionKind, ActionStat } from "@pp/coach";
import type { Action, LegalActions, Observation, PublicEvent, Street } from "@pp/engine";
import { fmtBb } from "./format";
import { tr } from "../i18n";

export interface Choice {
  key: string;
  kind: ActionKind;
  /** 主标签：弃牌 / 过牌 / 跟注 / 下注 / 加注 / 全下。 */
  label: string;
  /** 副标签：尺度和金额，例如 "33% · 1.8"（单位 bb）。 */
  detail: string;
  action: Action;
  /** GTO 频率 0..1；没有建议时为 null。 */
  freq: number | null;
  /** 该动作比最佳动作少赚多少 bb；没有 EV（翻前表 / L4 / 未命中标准按钮）时为 null。 */
  lossBb: number | null;
  /** 建议列表里对应的原始动作（评级用）。 */
  stat: ActionStat | null;
}

/** 跟注副标签里金额和「需要胜率」之间的分隔符；ActionPad 按它拆成两段（窄屏只显示金额）。 */
export const NEED_SEP = " · ";

/** 翻前非 L1 尺度匹配容差：相对于标准加注额的比例（25%）。 */
export const PREFLOP_SIZE_TOL_RATIO = 0.25;
/** 翻后尺度匹配容差：相对于跟注后底池的比例（10% pot）。 */
export const POSTFLOP_SIZE_TOL_POT = 0.1;

function kindLabel(kind: ActionKind): string {
  switch (kind) {
    case "fold": return tr("Fold", "弃牌");
    case "check": return tr("Check", "过牌");
    case "call": return tr("Call", "跟注");
    case "bet": return tr("Bet", "下注");
    case "raise": return tr("Raise", "加注");
    case "allin": return tr("All-in", "全下");
  }
}

export interface BetContext {
  legal: LegalActions;
  pot: number;
  bigBlind: number;
  /** hero 本街已下注。 */
  committed: number;
  /** 当前街别（由 betContextOf / betContextOfView 自动填入；可选以兼容旧调用）。 */
  street?: Street;
  /** 翻前 hero 之前的非盲注溜入者人数（用于 iso-raise 标准尺度 3bb + 1bb/limper）。 */
  limpers?: number;
  /** 翻前本街已发生的加注次数（0=开池/iso，1=3-bet，≥2=4-bet+）。 */
  preflopRaises?: number;
}

/** 从公开事件统计翻前非盲注溜入人数与已有加注次数（纯函数，不读任何底牌）。 */
export function preflopCountsFromEvents(
  events: readonly PublicEvent[] | undefined,
  heroSeat: number | null,
): { limpers: number; preflopRaises: number } {
  if (!events || events.length === 0) return { limpers: 0, preflopRaises: 0 };
  const callSeats = new Set<number>();
  let preflopRaises = 0;
  for (const e of events) {
    if (e.type === "action" && e.street === "preflop") {
      if (e.action.type === "bet" || e.action.type === "raise") preflopRaises++;
      else if (e.action.type === "call") callSeats.add(e.seat);
    }
  }
  let limpers = 0;
  if (preflopRaises === 0) {
    for (const seat of callSeats) {
      if (seat !== heroSeat) limpers++;
    }
  }
  return { limpers, preflopRaises };
}

export function betContextOf(obs: Observation): BetContext | null {
  if (!obs.legal) return null;
  const me = obs.seats.find((s) => s.seat === obs.seat);
  const preflop = obs.street === "preflop" ? preflopCountsFromEvents(obs.events, obs.seat) : null;
  return {
    legal: obs.legal,
    pot: obs.pot,
    bigBlind: obs.bigBlind,
    committed: me?.committedThisStreet ?? 0,
    street: obs.street,
    ...(preflop ?? {}),
  };
}

function rank(kind: ActionKind): number {
  return kind === "fold" ? 0 : kind === "check" || kind === "call" ? 1 : kind === "allin" ? 3 : 2;
}

/** 建议里的动作 → 引擎动作（夹到合法区间）。 */
export function engineAction(stat: ActionStat, ctx: BetContext): Action {
  const { legal } = ctx;
  if (stat.action.kind === "fold") return { type: "fold" };
  // 过牌 / 跟注按当前局面落到合法的那一个（面对下注不能过牌；没人下注时没有跟注）。
  if (stat.action.kind === "check" || stat.action.kind === "call") return legal.canCheck ? { type: "check" } : { type: "call" };
  const range = legal.betRange;
  const type = stat.action.kind === "bet" ? "bet" : stat.action.kind === "raise" ? "raise" : range?.kind ?? "raise";
  const max = range?.max ?? stat.action.to ?? 0;
  const min = range?.min ?? stat.action.to ?? max;
  const requested = stat.action.kind === "allin"
    ? max
    : stat.action.to ?? Math.round((stat.action.potPct ?? 0.5) * Math.max(legal.callAmount, ctx.pot));
  return { type, to: Math.max(min, Math.min(max, requested)) };
}

function detailOf(kind: ActionKind, action: Action, ctx: BetContext, potPct?: number): string {
  if (kind === "call") {
    // 跟注旁边给出需要的胜率（底池赔率）：call / (底池 + call)，底池含本街注
    const need = ctx.legal.callAmount / Math.max(1, ctx.pot + ctx.legal.callAmount);
    return `${fmtBb(ctx.legal.callAmount, ctx.bigBlind)}${NEED_SEP}${tr("need", "需")} ${Math.round(need * 100)}%`;
  }
  if (action.type === "bet" || action.type === "raise") {
    const amount = fmtBb(action.to, ctx.bigBlind);
    if (kind === "allin") return amount;
    return potPct !== undefined && potPct > 0 ? `${Math.round(potPct * 100)}% · ${amount}` : tr(`to ${amount}`, `到 ${amount}`);
  }
  return "";
}

function keyOf(action: Action): string {
  return action.type === "bet" || action.type === "raise" ? `${action.type}:${action.to}` : action.type;
}

/** 建议里的这类动作在当前局面下是否可能合法（过牌/跟注互相映射，所以都放行）。 */
function legalKind(kind: ActionKind, legal: LegalActions): boolean {
  if (kind === "fold") return legal.canFold && !legal.canCheck;
  if (kind === "check" || kind === "call") return legal.canCheck || legal.callAmount > 0;
  return legal.betRange !== null && legal.betRange !== undefined;
}

/** 引擎动作是否合法（按钮上绝不出现引擎会拒绝的动作）。 */
export function isLegal(action: Action, legal: LegalActions): boolean {
  switch (action.type) {
    case "fold": return legal.canFold && !legal.canCheck;
    case "check": return legal.canCheck;
    case "call": return !legal.canCheck && legal.callAmount > 0;
    default: return !!legal.betRange && legal.betRange.kind === action.type && action.to >= legal.betRange.min && action.to <= legal.betRange.max;
  }
}

function sortChoices(out: Choice[]): Choice[] {
  return out.sort((a, b) => rank(a.kind) - rank(b.kind) || ((a.action as { to?: number }).to ?? 0) - ((b.action as { to?: number }).to ?? 0));
}

function applyStat(target: Choice, stat: ActionStat, lossBb: number | null): void {
  target.freq = (target.freq ?? 0) + stat.freq;
  // 多条建议动作并入同一按钮时，保留频率更高的那条的 EV 与原始 stat（不合成/编造 EV）。
  if (!target.stat || stat.freq > target.stat.freq || (stat.freq === target.stat.freq && target.lossBb === null && lossBb !== null)) {
    target.stat = stat;
    target.lossBb = lossBb;
  }
}

/**
 * 统一的按钮构造入口：
 * 1. 先按当前合法动作与标准尺度构造按钮集合（与建议无关，不会因 100% fold 缺 Raise）。
 * 2. 有建议时，将每条合法建议动作映射到最近且在容差内的标准按钮（填 freq / lossBb）；
 *    翻前 L1 查表的唯一 raise 总是并入标准加注按钮；其余超出容差的尺度作为额外按钮插入。
 *    未被建议命中的标准按钮保留，freq = 0、lossBb = null。
 */
export function buildChoices(
  ctx: BetContext,
  street: Street = ctx.street ?? (ctx.legal.betRange?.kind === "bet" ? "flop" : "preflop"),
  advice?: Advice | null,
  postflopSizes?: readonly number[],
): Choice[] {
  const { legal } = ctx;
  // 固定兜底（advice.fallback）没有真实频率：按无建议处理，不在按钮上显示百分比。
  const hasAdvice = advice !== null && advice !== undefined && !advice.fallback;
  const out: Choice[] = [];
  const push = (kind: ActionKind, action: Action, potPct?: number): void => {
    if (!isLegal(action, legal)) return;
    const key = keyOf(action);
    if (out.some((c) => c.key === key)) return;
    out.push({
      key,
      kind,
      label: kindLabel(kind),
      detail: detailOf(kind, action, ctx, potPct),
      action,
      freq: hasAdvice ? 0 : null,
      lossBb: null,
      stat: null,
    });
  };

  if (legal.canFold && !legal.canCheck) push("fold", { type: "fold" });
  if (legal.canCheck) push("check", { type: "check" });
  else if (legal.callAmount > 0) push("call", { type: "call" });
  const range = legal.betRange;
  if (range) {
    const sizes = sizePresets(ctx, street, postflopSizes);
    for (const s of sizes) {
      const to = Math.max(range.min, Math.min(range.max, s.to));
      if (to >= range.max) continue;
      push(range.kind, { type: range.kind, to }, s.potPct);
    }
    push("allin", { type: range.kind, to: range.max });
  }

  if (!hasAdvice || !advice) return sortChoices(out);

  const stats = advice.spot.actions.filter((item) => legalKind(item.action.kind, legal));
  const evs = stats.map((s) => s.ev).filter((v): v is number => v !== null);
  const bestEv = evs.length ? Math.max(...evs) : null;
  const potAfterCall = Math.max(1, ctx.pot + legal.callAmount);
  const bb = Math.max(1, ctx.bigBlind);
  const standardSized = out.filter((c) => c.kind === "bet" || c.kind === "raise");

  for (const stat of stats) {
    const action = engineAction(stat, ctx);
    if (!isLegal(action, legal)) continue;
    const lossBb = bestEv !== null && stat.ev !== null ? Math.max(0, (bestEv - stat.ev) / bb) : null;

    if (action.type === "fold") {
      const target = out.find((c) => c.kind === "fold");
      if (target) applyStat(target, stat, lossBb);
      continue;
    }
    if (action.type === "check" || action.type === "call") {
      const target = out.find((c) => c.kind === "check" || c.kind === "call");
      if (target) applyStat(target, stat, lossBb);
      continue;
    }
    // 下注 / 加注 / 全下
    if ((range && action.to >= range.max) || stat.action.kind === "allin") {
      const allinBtn = out.find((c) => c.kind === "allin");
      if (allinBtn) applyStat(allinBtn, stat, lossBb);
      continue;
    }

    const noExplicitSize = stat.action.to === undefined && stat.action.potPct === undefined;
    const isPreflopL1 = street === "preflop" && advice.spot.source === "L1";
    const key = keyOf(action);
    const exact = out.find((c) => c.key === key);
    if (exact) {
      applyStat(exact, stat, lossBb);
      continue;
    }

    // 在标准尺度按钮中找最近者
    let nearest: Choice | null = null;
    let nearestDiff = Infinity;
    for (const btn of standardSized) {
      const btnTo = (btn.action as { to: number }).to;
      const diff = Math.abs(btnTo - action.to);
      if (diff < nearestDiff) {
        nearestDiff = diff;
        nearest = btn;
      }
    }

    if (nearest) {
      const btnTo = (nearest.action as { to: number }).to;
      const tol = street === "preflop"
        ? Math.max(bb * 0.5, btnTo * PREFLOP_SIZE_TOL_RATIO)
        : Math.max(bb * 0.5, potAfterCall * POSTFLOP_SIZE_TOL_POT);
      if (isPreflopL1 || noExplicitSize || nearestDiff <= tol) {
        applyStat(nearest, stat, lossBb);
        continue;
      }
    }

    // 超出容差且非翻前 L1 单尺度查表：作为额外按钮插入
    const kind: ActionKind = action.type;
    out.push({
      key,
      kind,
      label: kindLabel(kind),
      detail: detailOf(kind, action, ctx, stat.action.potPct),
      action,
      freq: stat.freq,
      lossBb,
      stat,
    });
  }

  return sortChoices(out);
}

/** 兼容入口：有建议时走 buildChoices（按钮集仍以标准尺度为准，再填频率/EV）。 */
export function adviceChoices(advice: Advice, ctx: BetContext, street?: Street): Choice[] {
  return buildChoices(ctx, street ?? ctx.street ?? "preflop", advice);
}

/** 兼容入口：无建议时走 buildChoices（弃 / 过或跟 / 标准尺度 / 全下）。 */
export function legalChoices(ctx: BetContext, street: Street): Choice[] {
  return buildChoices(ctx, street, null);
}

/**
 * 标准尺度：
 * - 翻前：开池 2.5bb；面对溜入（无加注）iso-raise = 3bb + 1bb/溜入者；
 *   3-bet（面对 1 次加注）= 3x；4-bet+（面对 ≥2 次加注）= 2.2x。
 * - 翻后：33% 与 75% 跟注后底池。
 */
export function sizePresets(ctx: BetContext, street: string, postflopSizes: readonly number[] = [0.33, 0.75]): { to: number; potPct?: number }[] {
  const { legal, bigBlind, committed } = ctx;
  if (street === "preflop") {
    const facing = committed + legal.callAmount;
    const limpers = ctx.limpers ?? 0;
    const raises = ctx.preflopRaises ?? (facing > bigBlind ? 1 : 0);
    if (raises === 0 && limpers > 0) return [{ to: Math.round(bigBlind * (3 + limpers)) }];
    if (raises === 0 && facing <= bigBlind) return [{ to: Math.round(bigBlind * 2.5) }];
    if (raises >= 2) return [{ to: Math.round(facing * 2.2) }];
    return [{ to: Math.round(facing * 3) }];
  }
  const potAfterCall = Math.max(1, ctx.pot + legal.callAmount);
  return postflopSizes.map((f) => ({ to: committed + legal.callAmount + Math.round(potAfterCall * f), potPct: f }));
}

/** 某个具体金额的下注/加注（自定义尺度）。 */
export function customChoice(ctx: BetContext, to: number): Choice | null {
  const range = ctx.legal.betRange;
  if (!range) return null;
  const clamped = Math.max(range.min, Math.min(range.max, Math.round(to)));
  const kind: ActionKind = clamped >= range.max ? "allin" : range.kind;
  const action: Action = { type: range.kind, to: clamped };
  return { key: keyOf(action), kind, label: kindLabel(kind), detail: detailOf(kind, action, ctx), action, freq: null, lossBb: null, stat: null };
}

/** 牌桌视图（单机 / 联机共用的 GameView）→ 下注上下文。 */
export function betContextOfView(view: {
  legal: LegalActions | null;
  seats: readonly { seat: number; committedThisStreet: number }[];
  heroSeat: number | null;
  pot: number;
  bigBlind: number;
  street?: Street;
  events?: readonly PublicEvent[];
}): BetContext | null {
  if (!view.legal) return null;
  const me = view.seats.find((s) => s.seat === view.heroSeat);
  const preflop = view.street === "preflop" ? preflopCountsFromEvents(view.events, view.heroSeat) : null;
  return {
    legal: view.legal,
    pot: view.pot,
    bigBlind: view.bigBlind,
    committed: me?.committedThisStreet ?? 0,
    ...(view.street !== undefined ? { street: view.street } : {}),
    ...(preflop ?? {}),
  };
}

/** 还没轮到你时的占位按钮（灰的，只为了让按钮区不跳动）。 */
export function placeholderChoices(): Choice[] {
  return [
    { key: "fold", kind: "fold", label: kindLabel("fold"), detail: "", action: { type: "fold" }, freq: null, lossBb: null, stat: null },
    { key: "call", kind: "call", label: tr("Check / Call", "过牌 / 跟注"), detail: "", action: { type: "call" }, freq: null, lossBb: null, stat: null },
    { key: "raise", kind: "raise", label: tr("Bet / Raise", "下注 / 加注"), detail: "", action: { type: "raise", to: 0 }, freq: null, lossBb: null, stat: null },
  ];
}
