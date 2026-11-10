// 状态创建 / 序列化 / 迁移（v1 → 以后）。整个 ProgressState 可 JSON 序列化，
// 浏览器端存 IndexedDB；deserialize 走 migrateState 逐版本升级。
import type { ProgressState } from "./types";

export const SCHEMA_VERSION = 1;

export function createProgressState(): ProgressState {
  return {
    schema: SCHEMA_VERSION,
    mastery: { events: [], nextSeq: 1 },
    assist: { auto: {}, manual: {} },
    wrongbook: { items: [], nextSeq: 1 },
    chapters: {},
    graduation: { hands: 0, decisions: 0, evLossSumPotPct: 0, blunders: 0 },
  };
}

export function serializeState(state: ProgressState): string {
  return JSON.stringify(state);
}

/**
 * 版本迁移表：migrations[v] 把 v → v+1。
 * v0 = 无 schema 字段的早期草稿：各段缺失则补默认值。
 */
const MIGRATIONS: Record<number, (s: Record<string, unknown>) => Record<string, unknown>> = {
  0: (s) => ({ ...createProgressState(), ...s, schema: 1 }),
};

/** raw（对象）→ 当前版本状态；版本过新或缺迁移时抛错。 */
export function migrateState(raw: unknown): ProgressState {
  if (typeof raw !== "object" || raw === null) throw new Error("bad progress state");
  let s = raw as Record<string, unknown>;
  let v = typeof s.schema === "number" ? s.schema : 0;
  while (v < SCHEMA_VERSION) {
    const f = MIGRATIONS[v];
    if (!f) throw new Error(`no migration from schema v${v}`);
    s = f(s);
    v = typeof s.schema === "number" ? s.schema : v + 1;
  }
  if (v > SCHEMA_VERSION) throw new Error(`progress schema v${v} newer than supported v${SCHEMA_VERSION}`);
  return normalize(s);
}

export function deserializeState(json: string | object): ProgressState {
  return migrateState(typeof json === "string" ? JSON.parse(json) : json);
}

/** 校验并补齐结构（宽松：缺段落补默认，字段错会抛）。 */
function normalize(s: Record<string, unknown>): ProgressState {
  const d = createProgressState();
  const m = (s.mastery ?? {}) as ProgressState["mastery"];
  const a = (s.assist ?? {}) as ProgressState["assist"];
  const w = (s.wrongbook ?? {}) as ProgressState["wrongbook"];
  const g = (s.graduation ?? {}) as ProgressState["graduation"];
  if (!Array.isArray(m.events ?? [])) throw new Error("progress.mastery.events must be an array");
  if (!Array.isArray(w.items ?? [])) throw new Error("progress.wrongbook.items must be an array");
  return {
    schema: SCHEMA_VERSION,
    mastery: { events: m.events ?? d.mastery.events, nextSeq: m.nextSeq ?? d.mastery.nextSeq },
    assist: { auto: a.auto ?? {}, manual: a.manual ?? {} },
    wrongbook: { items: w.items ?? [], nextSeq: w.nextSeq ?? d.wrongbook.nextSeq },
    chapters: (s.chapters ?? {}) as ProgressState["chapters"],
    graduation: {
      hands: g.hands ?? 0,
      decisions: g.decisions ?? 0,
      evLossSumPotPct: g.evLossSumPotPct ?? 0,
      blunders: g.blunders ?? 0,
    },
  };
}
