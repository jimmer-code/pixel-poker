// 自由桌的对手阵容：新手桌 / 混合桌 / 自选。纯数据 + Bot 工厂，不依赖 React。
// 选择由 settings.ts 存进 localStorage；座位名是各风格的中文昵称（例如岩石「老周」），
// 风格本身走显式字段（Bot.kind → controller 的 seat view），不再靠名字前缀判断。
import {
  createGtoBot,
  createNoviceBot,
  createStyleBot,
  type AdvisorLike,
  type Bot,
  type Difficulty,
  type Persona,
} from "@pp/bots";
import { getLocale } from "@pp/i18n";
import { gtoAdvisorFactory } from "./gto";
import { tr } from "../i18n";

/** 本地对手风格。"gto" 经 createGtoBot + 浏览器端 advisor（T-24）。 */
export type RosterStyle = "novice" | "gto" | Persona;
export type RosterMode = "beginner" | "mixed" | "custom";

export interface TableRoster {
  mode: RosterMode;
  /** 自选阵容的 5 个座位（从牌桌座位 2 到 6）。新手桌 / 混合桌用固定阵容。 */
  seats: RosterStyle[];
  /** 自选阵容的统一难度；新手没有难度档，新手桌 / 混合桌固定普通。 */
  difficulty: Difficulty;
}

export const ROSTER_STYLES: readonly RosterStyle[] = [
  "novice",
  "rock",
  "maniac",
  "fish",
  "reg",
  "gto",
];

export const ROSTER_STYLE_LABELS: Record<RosterStyle, string> = {
  get novice() { return tr("Novice", "新手"); },
  get rock() { return tr("Rock", "岩石"); },
  get maniac() { return tr("Maniac", "疯子"); },
  get fish() { return tr("Fish", "鱼"); },
  get reg() { return tr("Reg", "老手"); },
  gto: "GTO",
};

export const ROSTER_MODES: { value: RosterMode; label: string; hint: string }[] = [
  {
    value: "beginner",
    get label() { return tr("Beginner table", "新手桌"); },
    get hint() { return tr("5 novices to learn the pace", "5 个新手，先熟悉节奏"); },
  },
  {
    value: "mixed",
    get label() { return tr("Mixed table", "混合桌"); },
    get hint() { return tr("One each: rock, maniac, fish, reg, novice", "岩石 / 疯子 / 鱼 / 老手 / 新手 各一"); },
  },
  {
    value: "custom",
    get label() { return tr("Custom", "自选"); },
    get hint() { return tr("Pick a style for each of the 5 seats", "5 个座位各选风格，难度统一"); },
  },
];

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "normal", "hard"];

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  get easy() { return tr("Easy", "简单"); },
  get normal() { return tr("Normal", "普通"); },
  get hard() { return tr("Hard", "困难"); },
};

/** 混合桌：5 个风格各一，新手坐最后一个座位。 */
export const MIXED_SEATS: readonly RosterStyle[] = ["rock", "maniac", "fish", "reg", "novice"];

export const DEFAULT_ROSTER: TableRoster = {
  mode: "beginner",
  seats: ["novice", "novice", "novice", "novice", "novice"],
  difficulty: "normal",
};

export function defaultRoster(): TableRoster {
  return { ...DEFAULT_ROSTER, seats: [...DEFAULT_ROSTER.seats] };
}

const isMode = (value: unknown): value is RosterMode =>
  value === "beginner" || value === "mixed" || value === "custom";

const isStyle = (value: unknown): value is RosterStyle =>
  ROSTER_STYLES.includes(value as RosterStyle);

const isDifficulty = (value: unknown): value is Difficulty =>
  value === "easy" || value === "normal" || value === "hard";

/** 从 localStorage 读出来的任意 JSON 的安全校验（坏数据回落到默认阵容）。 */
export function isTableRoster(value: unknown): value is TableRoster {
  if (typeof value !== "object" || value === null) return false;
  const roster = value as Partial<TableRoster>;
  return (
    isMode(roster.mode) &&
    isDifficulty(roster.difficulty) &&
    Array.isArray(roster.seats) &&
    roster.seats.length === 5 &&
    roster.seats.every(isStyle)
  );
}

export function normalizeRoster(value: unknown): TableRoster {
  return isTableRoster(value) ? { ...value, seats: [...value.seats] } : defaultRoster();
}

/** 牌桌实际使用的 5 个座位（座位 2–6）。 */
export function seatsOf(roster: TableRoster): RosterStyle[] {
  if (roster.mode === "mixed") return [...MIXED_SEATS];
  if (roster.mode === "custom") return [...roster.seats];
  return ["novice", "novice", "novice", "novice", "novice"];
}

/** 新手桌 / 混合桌固定普通；自选用玩家选的统一难度。 */
export function difficultyOf(roster: TableRoster): Difficulty {
  return roster.mode === "custom" ? roster.difficulty : "normal";
}

/**
 * 每个风格一组固定中文昵称（2–3 字的口语外号，不用名人名），每种 ≥ 6 个。
 * 池之间不重名，名字只做展示，Bot 行为/统计/训练记录都不读名字。
 */
const NICKNAME_POOLS_ZH: Record<RosterStyle, readonly string[]> = {
  novice: ["小胖", "阿新", "菜鸟", "萌新", "阿文", "小虎"],
  rock: ["老周", "稳哥", "石叔", "阿岩", "铁蛋", "闷三"],
  maniac: ["疯哥", "阿飙", "猛子", "大炮", "狂刀", "热手"],
  fish: ["阿鱼", "小鱼", "鱼哥", "咸鱼", "老送", "跟哥"],
  reg: ["老陈", "师傅", "老练", "阿稳", "棋哥", "老猫"],
  gto: ["阿算", "零号", "冷机", "硅基", "算法哥", "阿零"],
};

/** English nicknames, same rules: no famous names, no overlap between pools. */
const NICKNAME_POOLS_EN: Record<RosterStyle, readonly string[]> = {
  novice: ["Rookie", "Newt", "Pip", "Sprout", "Tad", "Fresh"],
  rock: ["Stone", "Granite", "Flint", "Slate", "Boulder", "Pebble"],
  maniac: ["Blaze", "Rocket", "Turbo", "Wildcard", "Torch", "Riot"],
  fish: ["Guppy", "Minnow", "Bubbles", "Finn", "Splash", "Goldie"],
  reg: ["Grinder", "Sarge", "Doc", "Vet", "Steady", "Major"],
  gto: ["Solver", "Zero", "Kernel", "Vector", "Matrix", "Sigma"],
};

export const NICKNAME_POOLS: Record<RosterStyle, readonly string[]> = {
  get novice() { return getLocale() === "zh" ? NICKNAME_POOLS_ZH.novice : NICKNAME_POOLS_EN.novice; },
  get rock() { return getLocale() === "zh" ? NICKNAME_POOLS_ZH.rock : NICKNAME_POOLS_EN.rock; },
  get maniac() { return getLocale() === "zh" ? NICKNAME_POOLS_ZH.maniac : NICKNAME_POOLS_EN.maniac; },
  get fish() { return getLocale() === "zh" ? NICKNAME_POOLS_ZH.fish : NICKNAME_POOLS_EN.fish; },
  get reg() { return getLocale() === "zh" ? NICKNAME_POOLS_ZH.reg : NICKNAME_POOLS_EN.reg; },
  get gto() { return getLocale() === "zh" ? NICKNAME_POOLS_ZH.gto : NICKNAME_POOLS_EN.gto; },
};

/** Both languages, so hand records saved in either one still map back to a style. */
export const ALL_NICKNAME_POOLS: readonly Record<RosterStyle, readonly string[]>[] = [NICKNAME_POOLS_ZH, NICKNAME_POOLS_EN];

/**
 * 座位昵称：按座位号从该风格的池里取。同桌的座位号互不相同、池 ≥ 6 个，
 * 因此 5 个对手座位不会重名（同一风格坐多个座位也不会）。
 */
export function seatNickname(style: RosterStyle, seat: number): string {
  const pool = NICKNAME_POOLS[style];
  return pool[seat % pool.length] ?? pool[0]!;
}

export interface RosterBotsOptions {
  /**
   * GTO 座位的 advisor 工厂；所有 GTO 座位共享同一个实例（不解构 expensive Worker）。
   * 缺省 = ./gto 的共享浏览器 advisor（可被 e2e 注入的假实现覆盖）。
   */
  gtoAdvisor?: () => AdvisorLike;
}

/** 自由桌 5 个对手的 Bot；座号 1–5（0 号是玩家）。 */
export function rosterBots(roster: TableRoster, opts?: RosterBotsOptions): Bot[] {
  const seats = seatsOf(roster);
  const difficulty = difficultyOf(roster);
  const advisorFor = opts?.gtoAdvisor ?? gtoAdvisorFactory;
  let advisor: AdvisorLike | null = null;
  return seats.map((style, index) => {
    const seat = index + 1;
    const name = seatNickname(style, seat);
    if (style === "gto") {
      advisor ??= advisorFor();
      return createGtoBot({ advisor, name });
    }
    return style === "novice"
      ? createNoviceBot({ name })
      : createStyleBot({ persona: style, difficulty, name });
  });
}

/** 选对手界面 / 测试用的对手名列表（和开桌后 rosterBots 的命名完全一致）。 */
export function opponentNames(roster: TableRoster): string[] {
  return seatsOf(roster).map((style, index) => seatNickname(style, index + 1));
}
