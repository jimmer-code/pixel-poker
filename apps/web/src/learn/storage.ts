// 学习模式的本地持久化：进度状态存 IndexedDB（对象仓库 kv），
// 启动时经 @pp/progress 的 deserializeState 走 migrateState 迁移，每题后写回。
// 自己写一个 30 行的 IndexedDB 封装，避免为一个小功能引入运行时依赖。
import {
  createProgressState,
  migrateState,
  serializeState,
  type ProgressState,
} from "@pp/progress";
import { DEFAULT_LEARN_META, type LearnMeta } from "./types";

const DB_NAME = "pixel-poker-learn";
const STORE = "kv";
const DB_VERSION = 1;
const PROGRESS_KEY = "progress";
const META_KEY = "meta";

let dbPromise: Promise<IDBDatabase> | null = null;
let memoryProgress: ProgressState | null = null;
let warnedNoIndexedDb = false;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      // 别的标签页（或测试）要删库 / 升级时让出连接，下次用到再重开。
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
  return dbPromise;
}

async function idbGet(key: string): Promise<unknown> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
  });
}

async function idbPut(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
  });
}

/** 读进度状态；没有记录或记录损坏时返回全新状态（迁移失败不阻塞学习页）。 */
export async function loadProgressState(): Promise<ProgressState> {
  if (typeof indexedDB === "undefined") {
    if (!warnedNoIndexedDb) {
      warnedNoIndexedDb = true;
      console.warn("[learn] IndexedDB 不可用，使用内存进度");
    }
    return memoryProgress ?? createProgressState();
  }
  try {
    const raw = await idbGet(PROGRESS_KEY);
    if (raw === undefined || raw === null) return memoryProgress ?? createProgressState();
    // 逐版本迁移（deserializeState 内部也是这条路径，这里显式调用）。
    const state = migrateState(raw);
    memoryProgress = state;
    return state;
  } catch (err) {
    console.warn("[learn] 读取进度失败，从空状态开始", err);
    return memoryProgress ?? createProgressState();
  }
}

/** 写进度状态；序列化一次保证存的是当前 schema 的普通对象。 */
export async function saveProgressState(state: ProgressState): Promise<void> {
  memoryProgress = state;
  if (typeof indexedDB === "undefined") return;
  try {
    await idbPut(PROGRESS_KEY, JSON.parse(serializeState(state)) as unknown);
  } catch (err) {
    console.warn("[learn] 保存进度失败", err);
  }
}

/** 测试用内存状态重置；生产代码不调用。 */
export function resetProgressStateForTests(): void {
  memoryProgress = null;
}

/** 读学习偏好（模式 + 每册阅读位置）。 */
export async function loadLearnMeta(): Promise<LearnMeta> {
  try {
    const raw = await idbGet(META_KEY);
    if (!raw || typeof raw !== "object") return { ...DEFAULT_LEARN_META, handbook: {} };
    const m = raw as Partial<LearnMeta>;
    return {
      mode: m.mode === "pro" ? "pro" : "simple",
      handbook: m.handbook && typeof m.handbook === "object" ? m.handbook : {},
    };
  } catch {
    return { ...DEFAULT_LEARN_META, handbook: {} };
  }
}

/** 写学习偏好。 */
export async function saveLearnMeta(meta: LearnMeta): Promise<void> {
  try {
    await idbPut(META_KEY, meta);
  } catch (err) {
    console.warn("[learn] 保存阅读进度失败", err);
  }
}
