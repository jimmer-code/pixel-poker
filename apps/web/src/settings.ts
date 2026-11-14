import type { Speed } from "./game/controller";
import {
  defaultRoster,
  normalizeRoster,
  type TableRoster,
} from "./game/roster";

const SPEED_KEY = "pixel-poker.speed";
const ROSTER_KEY = "pixel-poker.table-roster";
const RESET_STACKS_KEY = "pixel-poker.reset-stacks-each-hand";
const COACH_MODE_KEY = "pixel-poker.coach-mode";
const COACH_ASSIST_KEY = "pixel-poker.coach-assist";
const COACH_FAMILIARITY_KEY = "pixel-poker.coach-familiarity";

export type CoachMode = "simple" | "pro";
export type AssistLevel = "L1" | "L2" | "L3";

const isCoachMode = (value: unknown): value is CoachMode => value === "simple" || value === "pro";
const isAssistLevel = (value: unknown): value is AssistLevel =>
  value === "L1" || value === "L2" || value === "L3";

export function isSpeed(value: unknown): value is Speed {
  return value === "slow" || value === "normal" || value === "fast" || value === "max";
}

export function loadSpeed(): Speed {
  try {
    const raw = globalThis.localStorage?.getItem(SPEED_KEY);
    return isSpeed(raw) ? raw : "normal";
  } catch {
    return "normal";
  }
}

export function saveSpeed(speed: Speed): void {
  try {
    globalThis.localStorage?.setItem(SPEED_KEY, speed);
  } catch {
    // 隐私模式禁用 localStorage 时忽略
  }
}

/** 教练模式和辅助档位只保存在本地；首次进入练习桌没有模式时由 HUD 询问熟悉度。 */
export function loadCoachMode(): CoachMode | null {
  try {
    const raw = globalThis.localStorage?.getItem(COACH_MODE_KEY);
    return isCoachMode(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function saveCoachMode(mode: CoachMode): void {
  try {
    globalThis.localStorage?.setItem(COACH_MODE_KEY, mode);
  } catch {
    // 隐私模式禁用 localStorage 时使用当前会话的状态
  }
}

export function loadCoachAssist(): AssistLevel {
  try {
    const raw = globalThis.localStorage?.getItem(COACH_ASSIST_KEY);
    return isAssistLevel(raw) ? raw : "L3";
  } catch {
    return "L3";
  }
}

export function saveCoachAssist(level: AssistLevel): void {
  try {
    globalThis.localStorage?.setItem(COACH_ASSIST_KEY, level);
  } catch {
    // 隐私模式禁用 localStorage 时使用当前会话的状态
  }
}

export function hasCoachFamiliarity(): boolean {
  try {
    return globalThis.localStorage?.getItem(COACH_FAMILIARITY_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveCoachFamiliarity(): void {
  try {
    globalThis.localStorage?.setItem(COACH_FAMILIARITY_KEY, "1");
  } catch {
    // 隐私模式禁用 localStorage 时使用当前会话的状态
  }
}

/** 自由桌对手阵容（新手桌 / 混合桌 / 自选），坏数据回落到新手桌。 */
export function loadTableRoster(): TableRoster {
  try {
    const raw = globalThis.localStorage?.getItem(ROSTER_KEY);
    if (!raw) return defaultRoster();
    return normalizeRoster(JSON.parse(raw) as unknown);
  } catch {
    return defaultRoster();
  }
}

export function saveTableRoster(roster: TableRoster): void {
  try {
    globalThis.localStorage?.setItem(ROSTER_KEY, JSON.stringify(roster));
  } catch {
    // 隐私模式禁用 localStorage 时忽略
  }
}

/** 自由桌每手是否补满起始筹码；标准训练口径默认开启。 */
export function loadResetStacksEachHand(): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(RESET_STACKS_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

export function saveResetStacksEachHand(value: boolean): void {
  try {
    globalThis.localStorage?.setItem(RESET_STACKS_KEY, value ? "1" : "0");
  } catch {
    // 隐私模式下使用当前会话的默认值。
  }
}
