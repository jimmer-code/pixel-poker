// 联机会话的本地存储：sessionToken 按房间分开存，刷新/断线后用它重连（PLAN 9.2）。
// 浏览器里用 localStorage；Node 单测注入内存实现，不直接依赖 DOM。
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PREFIX = "pixel-poker.online";

export const sessionKey = (roomId: string): string => `${PREFIX}.session.${roomId}`;
export const hostKey = (roomId: string): string => `${PREFIX}.host.${roomId}`;
export const NAME_KEY = `${PREFIX}.name`;

export function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

/** 隐私模式 / 禁用 localStorage 时返回 null，调用方按「没有存储」处理。 */
export function safeStorage(): StorageLike | null {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    // 有些环境 localStorage 存在但一写就抛错，这里探测一次。
    const probe = `${PREFIX}.probe`;
    s.setItem(probe, "1");
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function readStored(storage: StorageLike | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeStored(storage: StorageLike | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // 存储不可用时只是不能自动重连，不影响本局
  }
}

export function removeStored(storage: StorageLike | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // 忽略
  }
}
