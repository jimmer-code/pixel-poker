import type { BotDifficulty, BotStyle, SeatInfo } from "@pp/protocol";
import { tr } from "../../i18n";

export const BOT_STYLES: BotStyle[] = ["novice", "rock", "maniac", "fish", "reg", "gto"];
export const BOT_DIFFICULTIES: BotDifficulty[] = ["easy", "normal", "hard"];

export const BOT_STYLE_LABELS: Record<BotStyle, string> = {
  get novice() { return tr("Novice", "新手"); },
  get rock() { return tr("Rock", "岩石"); },
  get maniac() { return tr("Maniac", "疯子"); },
  get fish() { return tr("Fish", "鱼"); },
  get reg() { return tr("Reg", "老手"); },
  gto: "GTO",
};

export const BOT_DIFFICULTY_LABELS: Record<BotDifficulty, string> = {
  get easy() { return tr("Easy", "简单"); },
  get normal() { return tr("Normal", "普通"); },
  get hard() { return tr("Hard", "困难"); },
};

export const STATUS_LABELS: Record<"lobby" | "running" | "paused", string> = {
  get lobby() { return tr("Waiting", "等待开始"); },
  get running() { return tr("In progress", "进行中"); },
  get paused() { return tr("Paused", "已暂停"); },
};

export function styleLabel(style: string | undefined): string {
  return BOT_STYLE_LABELS[style as BotStyle] ?? (style ?? "AI");
}

export function difficultyLabel(difficulty: string | undefined): string {
  return BOT_DIFFICULTY_LABELS[difficulty as BotDifficulty] ?? (difficulty ?? "");
}

export function inviteLink(roomId: string): string {
  return `${window.location.origin}/?room=${encodeURIComponent(roomId)}`;
}

export function shortRoomId(roomId: string): string {
  return roomId.length > 8 ? `${roomId.slice(0, 8)}…` : roomId;
}

export function secondsLeft(deadlineAt: number | null, now: number): number | null {
  if (deadlineAt === null) return null;
  return Math.max(0, Math.ceil((deadlineAt - now) / 1000));
}

export function reconnectLeft(
  since: number | undefined,
  now: number,
  graceMs: number,
): number | null {
  if (since === undefined) return null;
  return Math.max(0, Math.ceil((since + graceMs - now) / 1000));
}

export interface SeatStatusOptions {
  now: number;
  disconnectSince: ReadonlyMap<number, number>;
  toAct: number | null;
  deadlineAt: number | null;
  graceMs: number;
}

/** 大厅/侧栏里的座位状态文字（倒计时、掉线、弃牌、全下…）。 */
export function seatStatusText(info: SeatInfo, opts: SeatStatusOptions): string {
  if (info.kind === "bot") {
    const style = styleLabel(info.style);
    // GTO 没有难度档，座位状态不显示难度（和加 AI 时的禁用逻辑一致）。
    if (info.style === "gto") return `AI · ${style}`;
    const diff = difficultyLabel(info.difficulty);
    return `AI · ${style}${diff ? ` · ${diff}` : ""}`;
  }
  if (!info.connected) {
    if (info.sittingOut) return tr("Sat out", "已离座");
    const left = reconnectLeft(opts.disconnectSince.get(info.seat), opts.now, opts.graceMs);
    return left === null ? tr("Reconnecting", "重连中") : tr(`Reconnecting ${left}s`, `重连中 ${left}s`);
  }
  if (opts.toAct === info.seat && opts.deadlineAt !== null) {
    const left = secondsLeft(opts.deadlineAt, opts.now) ?? 0;
    return tr(`Acting ${left}s`, `行动中 ${left}s`);
  }
  if (info.sittingOut) return tr("Away", "暂离");
  if (info.inHand && info.folded) return tr("Folded", "已弃牌");
  if (info.inHand && info.allIn) return tr("All-in", "全下");
  if (info.inHand) return tr("In hand", "在局中");
  if (info.stack === 0) return tr("Busted", "筹码输光");
  return tr("Online", "在线");
}
