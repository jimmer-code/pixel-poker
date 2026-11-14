// 复盘用的手牌记录（2026-11-14 共享约定：T-29 写入，T-30 读取并做复盘界面）。
// 每手结束时保存一条：引擎的手牌历史 + hero 每个决策点行动前的 Advice 和实际动作。
// 存 localStorage（只保留最近 MAX_RECORDS 手）；读写都可能失败（隐私模式等），失败时静默降级为只在内存里。
import type { Advice } from "@pp/advisor";
import type { Action, HandHistory, Observation } from "@pp/engine";

export interface DecisionRecord {
  /** hero 行动前那一刻的观测（hero 视角）。 */
  obs: Observation;
  /** 同一时刻的 advisor 建议；advisor 失败或未启用时为 null。 */
  advice: Advice | null;
  /** hero 实际动作。 */
  action: Action;
}

export interface HandRecord {
  /** 记录格式版本。 */
  v: 1;
  /** 保存时间（ms since epoch）。 */
  savedAt: number;
  heroSeat: number;
  history: HandHistory;
  decisions: DecisionRecord[];
}

const KEY = "pp.handRecords.v1";
export const MAX_RECORDS = 50;

let memory: HandRecord[] | null = null;

function load(): HandRecord[] {
  if (memory) return memory;
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    memory = raw ? (JSON.parse(raw) as HandRecord[]) : [];
  } catch {
    memory = [];
  }
  return memory;
}

/** 追加一手记录（最新在最后），超过上限丢弃最旧的。 */
export function saveHandRecord(rec: HandRecord): void {
  const list = load();
  list.push(rec);
  if (list.length > MAX_RECORDS) list.splice(0, list.length - MAX_RECORDS);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(list));
  } catch {
    // 配额满或被禁用：只保留内存里的
  }
}

/** 最近的记录，最新在前。 */
export function listHandRecords(): HandRecord[] {
  return [...load()].reverse();
}

/** 测试用：清空内存缓存与存储。 */
export function clearHandRecords(): void {
  memory = [];
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // 忽略
  }
}
