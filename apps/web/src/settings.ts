import type { Speed } from "./game/controller";
import {
  defaultRoster,
  normalizeRoster,
  type TableRoster,
} from "./game/roster";

const SPEED_KEY = "pixel-poker.speed";
const ROSTER_KEY = "pixel-poker.table-roster";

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
