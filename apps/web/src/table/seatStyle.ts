// 座位风格（AI 角色）的展示数据：头像颜色、姓名牌上的小号风格标记、从旧座位名反查风格。
// 风格现在是显式数据：PokerTable 优先读 seat.style（自由桌由 controller 从 Bot.kind 传下来）；
// 联机座位和旧复盘记录没有这个字段，才退回名字判断（旧格式「岩石·2」的前缀 / 昵称池）。
import { ALL_NICKNAME_POOLS } from "../game/roster";
import { tr } from "../i18n";

export type SeatStyle = "novice" | "rock" | "maniac" | "fish" | "reg" | "gto";

export const SEAT_STYLES: readonly SeatStyle[] = ["novice", "rock", "maniac", "fish", "reg", "gto"];

/** 头像底色，沿用 2026-11-15 重做时的 seatColor 配色，不新增强调色。 */
const STYLE_COLOR: Record<SeatStyle, string> = {
  rock: "#6f7d8c",
  maniac: "#b24a3d",
  fish: "#3f7fb2",
  reg: "#8a6d3b",
  novice: "#5f8a4c",
  gto: "#6b5aa6",
};
const UNKNOWN_COLOR = "#5d6b66";

/** 姓名牌上名字旁边的小号风格标记（EN ≤3 chars: NEW/ROK/MAN/FSH/REG/GTO；ZH: 新/岩/疯/鱼/老/GTO）。 */
export const SEAT_STYLE_MARK: Record<SeatStyle, string> = {
  get novice() { return tr("NEW", "新"); },
  get rock() { return tr("ROK", "岩"); },
  get maniac() { return tr("MAN", "疯"); },
  get fish() { return tr("FSH", "鱼"); },
  get reg() { return tr("REG", "老"); },
  gto: "GTO",
};

/** 旧格式座位名「岩石·2」「新手·A」里的风格前缀（联机服务端仍这么命名）。 */
const STYLE_BY_PREFIX: readonly (readonly [string, SeatStyle])[] = [
  ["岩石", "rock"],
  ["疯子", "maniac"],
  ["鱼", "fish"],
  ["老手", "reg"],
  ["新手", "novice"],
  ["GTO", "gto"],
];

/** 昵称 → 风格：新复盘记录只存了昵称，没有显式风格字段时用它恢复头像配色和标记。 */
const STYLE_BY_NICKNAME = new Map<string, SeatStyle>(
  ALL_NICKNAME_POOLS.flatMap((pools) => SEAT_STYLES.flatMap((style) => pools[style].map((name) => [name, style] as const))),
);

export function isSeatStyle(value: unknown): value is SeatStyle {
  return typeof value === "string" && (SEAT_STYLES as readonly string[]).includes(value);
}

/** 从座位名反查风格：旧格式前缀优先，其次昵称池；认不出返回 null。 */
export function seatStyleFromName(name: string): SeatStyle | null {
  const trimmed = name.trim();
  for (const [prefix, style] of STYLE_BY_PREFIX) if (trimmed.startsWith(prefix)) return style;
  return STYLE_BY_NICKNAME.get(trimmed) ?? null;
}

/** 显式风格优先，读不到再按名字反查（联机 / 旧复盘记录）。 */
export function effectiveSeatStyle(style: SeatStyle | undefined | null, name: string): SeatStyle | null {
  return style ?? seatStyleFromName(name);
}

/** 头像底色：显式风格优先，旧格式名 / 昵称兜底，认不出用中性灰。 */
export function seatColor(styleOrName: SeatStyle | string | null | undefined): string {
  if (styleOrName == null) return UNKNOWN_COLOR;
  const style = isSeatStyle(styleOrName) ? styleOrName : seatStyleFromName(styleOrName);
  return style ? STYLE_COLOR[style] : UNKNOWN_COLOR;
}

/** 训练题里的座位没有真名（"BTN"、"p3"）：不显示名字，头像留空。 */
export function isAnonymousSeat(name: string): boolean {
  return /^(UTG(\+\d)?|LJ|HJ|CO|BTN|SB|BB|p\d+|座位 ?\d+|Seat ?\d+)$/i.test(name.trim());
}

/** 头像字母：匿名座位留空，GTO·2 这类旧名用 G，昵称用第一个字。 */
export function seatInitial(name: string): string {
  if (isAnonymousSeat(name)) return "";
  if (name.startsWith("GTO")) return "G";
  return Array.from(name.trim())[0] ?? "?";
}
