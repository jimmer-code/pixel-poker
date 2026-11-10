import type { Speed } from "./game/controller";

const SPEED_KEY = "pixel-poker.speed";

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
