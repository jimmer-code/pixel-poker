// 序列化：往返一致、schema 版本、v0→v1 迁移、过新版本报错。
import { describe, expect, it } from "vitest";
import {
  SCHEMA_VERSION,
  createProgressState,
  deserializeState,
  migrateState,
  recordDrillResult,
  recordHandDecision,
  serializeState,
  setAssistOverride,
} from "../src/index";
import { T0, testCtx } from "./helpers";

describe("序列化往返", () => {
  it("完整状态 stringify → parse → 深等", () => {
    const ctx = testCtx(T0);
    let s = createProgressState();
    s = recordHandDecision(s, { at: T0, grade: "mistake", evLossPotPct: 4, conceptIds: ["root.a.1"], handId: "h1", decisionId: "d0" }, ctx);
    s = recordDrillResult(s, { at: T0, correct: false, score: 0, conceptIds: ["other.b"], drillId: "d1" }, ctx);
    s = setAssistOverride(s, "root", "L2");
    const s2 = deserializeState(serializeState(s));
    expect(s2).toEqual(s);
    expect(s2.schema).toBe(SCHEMA_VERSION);
    // 反序列化结果是纯数据（可再次序列化）
    expect(JSON.parse(serializeState(s2))).toEqual(JSON.parse(serializeState(s)));
  });

  it("接受对象或 JSON 字符串两种入参", () => {
    const s = createProgressState();
    expect(deserializeState(serializeState(s))).toEqual(deserializeState(JSON.parse(serializeState(s)) as object));
  });
});

describe("版本迁移", () => {
  it("v0（无 schema 字段的草稿）→ v1：补默认段", () => {
    const v0 = { mastery: { events: [], nextSeq: 7 } };
    const s = migrateState(v0);
    expect(s.schema).toBe(SCHEMA_VERSION);
    expect(s.mastery.nextSeq).toBe(7);
    expect(s.wrongbook.items).toEqual([]);
    expect(s.assist.auto).toEqual({});
    expect(s.graduation.hands).toBe(0);
  });

  it("过新的 schema 抛错；非对象抛错", () => {
    expect(() => migrateState({ schema: SCHEMA_VERSION + 1 })).toThrow(/newer than supported/);
    expect(() => migrateState(42)).toThrow(/bad progress state/);
    expect(() => deserializeState("not json")).toThrow();
  });
});
