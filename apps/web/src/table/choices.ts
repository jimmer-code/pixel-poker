// 动作按钮的选项：有建议时按 GTO 的动作列表出按钮（频率和 EV 直接画在按钮上），
// 没有建议时（联机、建议还没算完）按合法动作出一组常用尺度。纯函数，可单测。
import type { Advice } from "@pp/advisor";
import type { ActionKind, ActionStat } from "@pp/coach";
import type { Action, LegalActions, Observation } from "@pp/engine";
import { fmtBb } from "./format";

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
  /** 该动作比最佳动作少赚多少 bb；没有 EV（翻前表 / L4）时为 null。 */
  lossBb: number | null;
  /** 建议列表里对应的原始动作（评级用）。 */
  stat: ActionStat | null;
}

const KIND_LABEL: Record<ActionKind, string> = { fold: "弃牌", check: "过牌", call: "跟注", bet: "下注", raise: "加注", allin: "全下" };

export interface BetContext {
  legal: LegalActions;
  pot: number;
  bigBlind: number;
  /** hero 本街已下注。 */
  committed: number;
}

export function betContextOf(obs: Observation): BetContext | null {
  if (!obs.legal) return null;
  const me = obs.seats.find((s) => s.seat === obs.seat);
  return { legal: obs.legal, pot: obs.pot, bigBlind: obs.bigBlind, committed: me?.committedThisStreet ?? 0 };
}

function rank(kind: ActionKind): number {
  return kind === "fold" ? 0 : kind === "check" || kind === "call" ? 1 : kind === "allin" ? 3 : 2;
}

/** 建议里的动作 → 引擎动作（夹到合法区间）。 */
export function engineAction(stat: ActionStat, ctx: BetContext): Action {
  const { legal } = ctx;
  if (stat.action.kind === "fold") return { type: "fold" };
  if (stat.action.kind === "check") return { type: "check" };
  if (stat.action.kind === "call") return { type: "call" };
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
  if (kind === "call") return fmtBb(ctx.legal.callAmount, ctx.bigBlind);
  if (action.type === "bet" || action.type === "raise") {
    const amount = fmtBb(action.to, ctx.bigBlind);
    if (kind === "allin") return amount;
    return potPct !== undefined && potPct > 0 ? `${Math.round(potPct * 100)}% · ${amount}` : `到 ${amount}`;
  }
  return "";
}

function keyOf(action: Action): string {
  return action.type === "bet" || action.type === "raise" ? `${action.type}:${action.to}` : action.type;
}

/** 有建议：GTO 动作列表 + 补齐必要的合法动作（频率 0）。 */
export function adviceChoices(advice: Advice, ctx: BetContext): Choice[] {
  const { legal } = ctx;
  const stats = advice.spot.actions.filter((item) => !(legal.canCheck && item.action.kind === "fold"));
  const evs = stats.map((s) => s.ev).filter((v): v is number => v !== null);
  const bestEv = evs.length ? Math.max(...evs) : null;
  const out: Choice[] = [];
  const seen = new Set<string>();
  const add = (stat: ActionStat, fromAdvice: boolean): void => {
    const action = engineAction(stat, ctx);
    const key = keyOf(action);
    if (seen.has(key)) return;
    seen.add(key);
    const kind = action.type === "bet" || action.type === "raise"
      ? (legal.betRange && action.to >= legal.betRange.max ? "allin" : stat.action.kind === "allin" ? "allin" : action.type)
      : stat.action.kind;
    out.push({
      key,
      kind,
      label: KIND_LABEL[kind],
      detail: detailOf(kind, action, ctx, stat.action.potPct),
      action,
      freq: fromAdvice ? stat.freq : 0,
      lossBb: fromAdvice && bestEv !== null && stat.ev !== null ? Math.max(0, (bestEv - stat.ev) / Math.max(1, ctx.bigBlind)) : null,
      stat: fromAdvice ? stat : null,
    });
  };
  stats.forEach((s) => add(s, true));
  if (legal.canFold && !legal.canCheck) add({ action: { kind: "fold" }, freq: 0, ev: null }, false);
  if (legal.canCheck) add({ action: { kind: "check" }, freq: 0, ev: null }, false);
  else if (legal.callAmount > 0) add({ action: { kind: "call" }, freq: 0, ev: null }, false);
  // 全下永远够得着（频率 0）；按钮已经很多时不加，免得手机上挤。
  if (legal.betRange && !out.some((c) => c.kind === "allin") && out.length < 5) add({ action: { kind: "allin" }, freq: 0, ev: null }, false);
  return out.sort((a, b) => rank(a.kind) - rank(b.kind) || ((a.action as { to?: number }).to ?? 0) - ((b.action as { to?: number }).to ?? 0));
}

/** 没有建议：弃 / 过或跟 / 两个常用尺度 / 全下。 */
export function legalChoices(ctx: BetContext, street: "preflop" | "flop" | "turn" | "river"): Choice[] {
  const { legal } = ctx;
  const out: Choice[] = [];
  const push = (kind: ActionKind, action: Action, potPct?: number): void => {
    if (out.some((c) => c.key === keyOf(action))) return;
    out.push({ key: keyOf(action), kind, label: KIND_LABEL[kind], detail: detailOf(kind, action, ctx, potPct), action, freq: null, lossBb: null, stat: null });
  };
  if (legal.canFold && !legal.canCheck) push("fold", { type: "fold" });
  if (legal.canCheck) push("check", { type: "check" });
  else if (legal.callAmount > 0) push("call", { type: "call" });
  const range = legal.betRange;
  if (range) {
    const sizes = sizePresets(ctx, street);
    for (const s of sizes) {
      const to = Math.max(range.min, Math.min(range.max, s.to));
      if (to >= range.max) continue;
      push(range.kind, { type: range.kind, to }, s.potPct);
    }
    push("allin", { type: range.kind, to: range.max });
  }
  return out;
}

/** 常用尺度：翻前开池 2.5bb / 面对加注 3 倍；翻后 33% 与 75% 底池。 */
export function sizePresets(ctx: BetContext, street: string): { to: number; potPct?: number }[] {
  const { legal, bigBlind, committed } = ctx;
  if (street === "preflop") {
    const facing = committed + legal.callAmount;
    if (facing <= bigBlind) return [{ to: Math.round(bigBlind * 2.5) }];
    return [{ to: Math.round(facing * 3) }];
  }
  const potAfterCall = Math.max(1, ctx.pot + legal.callAmount);
  return [0.33, 0.75].map((f) => ({ to: committed + legal.callAmount + Math.round(potAfterCall * f), potPct: f }));
}

/** 某个具体金额的下注/加注（自定义尺度）。 */
export function customChoice(ctx: BetContext, to: number): Choice | null {
  const range = ctx.legal.betRange;
  if (!range) return null;
  const clamped = Math.max(range.min, Math.min(range.max, Math.round(to)));
  const kind: ActionKind = clamped >= range.max ? "allin" : range.kind;
  const action: Action = { type: range.kind, to: clamped };
  return { key: keyOf(action), kind, label: KIND_LABEL[kind], detail: detailOf(kind, action, ctx), action, freq: null, lossBb: null, stat: null };
}

/** 牌桌视图（单机 / 联机共用的 GameView）→ 下注上下文。 */
export function betContextOfView(view: { legal: LegalActions | null; seats: readonly { seat: number; committedThisStreet: number }[]; heroSeat: number | null; pot: number; bigBlind: number }): BetContext | null {
  if (!view.legal) return null;
  const me = view.seats.find((s) => s.seat === view.heroSeat);
  return { legal: view.legal, pot: view.pot, bigBlind: view.bigBlind, committed: me?.committedThisStreet ?? 0 };
}

/** 还没轮到你时的占位按钮（灰的，只为了让按钮区不跳动）。 */
export function placeholderChoices(): Choice[] {
  return [
    { key: "fold", kind: "fold", label: "弃牌", detail: "", action: { type: "fold" }, freq: null, lossBb: null, stat: null },
    { key: "call", kind: "call", label: "过牌 / 跟注", detail: "", action: { type: "call" }, freq: null, lossBb: null, stat: null },
    { key: "raise", kind: "raise", label: "下注 / 加注", detail: "", action: { type: "raise", to: 0 }, freq: null, lossBb: null, stat: null },
  ];
}
