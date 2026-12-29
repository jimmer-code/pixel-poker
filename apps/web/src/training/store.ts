// 实战 / 快练训练闭环的本地存储。
// 牌桌调用这里的 API 时只 fire-and-forget；IndexedDB 不可用或读写失败时，
// 自动退回当前页面内存，任何存储故障都不能阻塞行动。
import {
  dueItems,
  qualityOfGrade,
  recordDrillResult,
  recordHandDecision,
  review,
  wrongItems,
  type ProgressState,
} from "@pp/progress";
import { grade, loadCoachData, tagDecision, type GradingConfig, type PlayerAction } from "@pp/coach";
import type { Action, Observation, SeatIndex } from "@pp/engine";
import type { Advice } from "@pp/advisor";
import type { StrategySource } from "@pp/coach";
import { saveProgressState, loadProgressState, resetProgressStateForTests } from "../learn/storage";
import { makeContext } from "../learn/curriculum";
import { tr } from "../i18n";
import type { DecisionLog, TrainingSpot } from "./types";
import {
  applyDecision, applyProfile, leakRadar, migrateMistakes, restoreMistakes,
  type MistakeState, type RadarRow,
} from "./mistakes";

const DB_NAME = "pixel-poker-training";
const STORE = "kv";
const DB_VERSION = 1;
const DATA_KEY = "training-data";
const MISTAKES_KEY = "pixel-poker-mistakes";
let mistakes: MistakeState | null = null;
const MAX_LOGS = 5000;
const MAX_SPOTS = 500;

interface StoredData {
  logs: DecisionLog[];
  spots: Record<string, TrainingSpot>;
}

const EMPTY_DATA = (): StoredData => ({ logs: [], spots: {} });
let dbPromise: Promise<IDBDatabase> | null = null;
let dataPromise: Promise<StoredData> | null = null;
let memoryData: StoredData = EMPTY_DATA();
let memoryFallback = false;
let writeQueue: Promise<void> = Promise.resolve();
let lateAdviceDrops = 0;
let failedAdviceDrops = 0;
let progressMemory: ProgressState | null = null;

async function readProgress(): Promise<ProgressState> {
  if (progressMemory) return progressMemory;
  progressMemory = await loadProgressState();
  return progressMemory;
}

async function writeProgress(state: ProgressState): Promise<void> {
  progressMemory = state;
  await saveProgressState(state);
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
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

function validData(raw: unknown): StoredData {
  if (!raw || typeof raw !== "object") return EMPTY_DATA();
  const value = raw as Partial<StoredData>;
  return {
    logs: Array.isArray(value.logs) ? value.logs : [],
    spots: value.spots && typeof value.spots === "object" ? value.spots : {},
  };
}

async function readData(): Promise<StoredData> {
  if (dataPromise) return dataPromise;
  dataPromise = (async () => {
    if (memoryFallback) return memoryData;
    try {
      const raw = await idbGet(DATA_KEY);
      memoryData = validData(raw);
      return memoryData;
    } catch (err) {
      memoryFallback = true;
      console.warn("[training] IndexedDB 读取失败，降级为内存", err);
      return memoryData;
    }
  })();
  return dataPromise;
}

async function writeData(data: StoredData): Promise<void> {
  memoryData = data;
  dataPromise = Promise.resolve(data);
  if (memoryFallback) return;
  try {
    await idbPut(DATA_KEY, data);
  } catch (err) {
    memoryFallback = true;
    console.warn("[training] IndexedDB 写入失败，降级为内存", err);
  }
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueue.then(task, task);
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  if (typeof window !== "undefined") {
    (window as Window & { __PP_TRAINING_FLUSH__?: Promise<void> }).__PP_TRAINING_FLUSH__ = writeQueue;
  }
  return next;
}

async function saveMistakes(state: MistakeState): Promise<void> {
  state.revision++;
  mistakes = state;
  try {
    localStorage.setItem(MISTAKES_KEY, JSON.stringify(state));
  } catch {}
  if (!memoryFallback) {
    await idbPut(MISTAKES_KEY, state).catch(() => undefined);
  }
}

async function readMistakes(data: StoredData): Promise<MistakeState> {
  if (mistakes) return mistakes;
  const now = Date.now();
  let local = null;
  try {
    local = restoreMistakes(JSON.parse(localStorage.getItem(MISTAKES_KEY) ?? "null"), now);
  } catch {}
  const backup = memoryFallback ? null : restoreMistakes(await idbGet(MISTAKES_KEY).catch(() => null), now);
  mistakes = backup && (!local || backup.revision > local.revision) ? backup : local;
  if (!mistakes) {
    mistakes = migrateMistakes(data.spots, data.logs);
    if (Object.keys(data.spots).length > 0) await saveMistakes(mistakes);
  }
  return mistakes;
}

export function listMistakes(): Promise<{ spot: TrainingSpot; streak: number }[]> {
  return enqueue(async () => structuredClone((await readMistakes(await readData())).items));
}

export function clearMistakes(): Promise<void> {
  return enqueue(async () => {
    const state = await readMistakes(await readData());
    state.items = [];
    await saveMistakes(state);
  });
}

export function recordProfileDecision(spot: TrainingSpot, lossBb: number): Promise<void> {
  return enqueue(async () => {
    const state = await readMistakes(await readData());
    if (applyProfile(state, spot, lossBb, Date.now())) await saveMistakes(state);
  });
}

export function loadLeakRadar(): Promise<{ streets: RadarRow[]; opponents: RadarRow[] }> {
  return enqueue(async () => {
    const data = await readData();
    const state = await readMistakes(data);
    return leakRadar(data.logs, state.profiles, Date.now());
  });
}

function actionForCoach(action: Action, obs: Observation): PlayerAction {
  if (action.type !== "bet" && action.type !== "raise") return { kind: action.type };
  const me = obs.seats.find((s) => s.seat === obs.seat);
  const maxTo = obs.legal?.betRange?.max ?? (me ? me.committedThisStreet + me.stack : undefined);
  const isAllIn = maxTo !== undefined && action.to >= maxTo;
  return { kind: isAllIn ? "allin" : action.type, to: action.to };
}

function scoreForGrade(g: DecisionLog["grade"]): number {
  return g === "best" ? 1 : g === "ok" ? 0.75 : g === "mistake" ? 0.35 : 0;
}

let coachDataPromise: Promise<Awaited<ReturnType<typeof loadCoachData>>> | null = null;
async function coachData(): Promise<Awaited<ReturnType<typeof loadCoachData>>> {
  coachDataPromise ??= loadCoachData();
  return coachDataPromise;
}

const FALLBACK_GRADING: GradingConfig = {
  bestEpsPotPct: 0.5,
  okMaxPotPct: 2,
  mistakeMaxPotPct: 8,
  mixedMinFreq: 0.1,
  l1: { lowFreqGrade: "ok", zeroFreqGrade: "mistake" },
};

function isTrusted(source: StrategySource): boolean {
  return source === "L1" || source === "L2" || source === "L3";
}

function removeSpotRefs(state: ProgressState, ids: readonly string[]): ProgressState {
  if (ids.length === 0) return state;
  const dead = ids.map((id) => `${id}#`);
  const items = state.wrongbook.items.filter((item) => {
    if (ids.includes(item.ref)) return false;
    return !dead.some((prefix) => item.ref.startsWith(prefix));
  });
  return items.length === state.wrongbook.items.length
    ? state
    : { ...state, wrongbook: { ...state.wrongbook, items } };
}

/** 记录一次决策；评分与 HUD 使用同一份 @pp/coach grading 配置。 */
export async function recordDecision(input: {
  kind: "table" | "drill";
  spot: TrainingSpot;
  advice: Advice;
  action: Action;
  now?: number;
}): Promise<DecisionLog> {
  return enqueue(async () => {
    const at = input.now ?? Date.now();
    let data;
    try {
      data = await coachData();
    } catch (err) {
      console.warn("[training] 点评数据读取失败，使用默认评级", err);
      data = { grading: FALLBACK_GRADING, concepts: [] } as unknown as Awaited<ReturnType<typeof loadCoachData>>;
    }
    const effectiveSpot =
      input.advice.fallback && !input.advice.spot.fallback
        ? { ...input.advice.spot, fallback: true }
        : input.advice.spot;
    const gr = grade(effectiveSpot, actionForCoach(input.action, input.spot.obs), data.grading ?? FALLBACK_GRADING);
    const conceptIds = [...new Set(tagDecision(input.spot.obs, effectiveSpot, data.concepts))];
    const spot: TrainingSpot = { ...input.spot, conceptIds };
    const log: DecisionLog = {
      at,
      kind: input.kind,
      spotId: spot.id,
      street: spot.obs.street,
      conceptIds,
      source: input.advice.layer,
      grade: gr.grade,
      evLossPotPct: gr.evLossPotPct,
      evLossBb: gr.evLossBb,
      ...(input.advice.headsUp !== undefined ? { headsUp: input.advice.headsUp } : {}),
      ...(input.advice.scenarioId !== undefined ? { scenarioId: input.advice.scenarioId } : {}),
      ...(input.advice.libHit !== undefined ? { libHit: input.advice.libHit } : {}),
    };

    const currentData = await readData();
    const nextLogs = [...currentData.logs, log].slice(-MAX_LOGS);

    // 不评级的决策（固定兜底 / off-tree）：不计入掌握度、错题本或可重练局面库。
    if (gr.grade === "ungraded") {
      await writeData({ logs: nextLogs, spots: currentData.spots });
      return log;
    }

    let state = await readProgress();
    const ctx = makeContext(at);
    if (input.kind === "table") {
      state = recordHandDecision(
        state,
        {
          at,
          grade: gr.grade,
          evLossPotPct: gr.evLossPotPct,
          conceptIds,
          handId: spot.id,
          decisionId: "",
        },
        ctx,
      );
    } else {
      state = recordDrillResult(
        state,
        {
          at,
          correct: gr.grade === "best" || gr.grade === "ok",
          score: scoreForGrade(gr.grade),
          conceptIds,
          drillId: spot.id,
        },
        ctx,
      );
      // 快练答对同一局面时推进原有 SM-2 排程；答错由 recordDrillResult 重置。
      const item = state.wrongbook.items.find((x) => x.key === `drill:${spot.id}`);
      if (item && (gr.grade === "best" || gr.grade === "ok")) {
        state = review(state, item.id, qualityOfGrade(gr.grade), at);
      }
    }

    // L4 只能贡献能力证据，不能成为可信错题或漏洞样本。
    if (!isTrusted(log.source) && (gr.grade === "mistake" || gr.grade === "blunder")) {
      const key = input.kind === "drill" ? `drill:${spot.id}` : `hand:${spot.id}#`;
      state = {
        ...state,
        wrongbook: { ...state.wrongbook, items: state.wrongbook.items.filter((item) => item.key !== key) },
      };
    }

    let nextSpots = { ...currentData.spots };
    const shouldStoreSpot = isTrusted(log.source) && (log.grade === "mistake" || log.grade === "blunder");
    if (shouldStoreSpot) nextSpots[spot.id] = spot;
    const spotIds = Object.keys(nextSpots);
    const evicted = spotIds.length > MAX_SPOTS ? spotIds.slice(0, spotIds.length - MAX_SPOTS) : [];
    for (const id of evicted) delete nextSpots[id];
    state = removeSpotRefs(state, evicted);
    if (isTrusted(log.source)) {
      const queue = await readMistakes(currentData);
      if (applyDecision(queue, spot, log)) await saveMistakes(queue);
    }
    await writeProgress(state);
    await writeData({ logs: nextLogs, spots: nextSpots });
    return log;
  });
}

/** 按时间倒序返回决策日志。 */
export async function listDecisionLogs(opts: { sinceMs?: number; kind?: "table" | "drill" } = {}): Promise<DecisionLog[]> {
  await writeQueue;
  const data = await readData();
  return data.logs
    .filter((log) => (opts.sinceMs === undefined || log.at >= opts.sinceMs) && (opts.kind === undefined || log.kind === opts.kind))
    .sort((a, b) => b.at - a.at);
}

export async function getSpot(id: string): Promise<TrainingSpot | null> {
  await writeQueue;
  return (await readData()).spots[id] ?? null;
}

/** 到期错题，按 SM-2 到期时间升序。 */
export async function dueSpots(now: number, limit: number): Promise<TrainingSpot[]> {
  await writeQueue;
  const state = await readProgress();
  const items = dueItems(state, now);
  const data = await readData();
  const out: TrainingSpot[] = [];
  for (const item of items) {
    if (out.length >= Math.max(0, limit)) break;
    const exact = data.spots[item.ref];
    const prefix = exact ?? Object.values(data.spots).find((spot) => item.ref === `${spot.id}#` || item.ref.startsWith(`${spot.id}#`));
    if (prefix) out.push(prefix);
  }
  return out;
}

/** 在时间窗口内即将到期的错题，用于训练小结的“明天到期”。 */
export async function upcomingSpots(from: number, to: number, limit: number): Promise<TrainingSpot[]> {
  await writeQueue;
  const state = await readProgress();
  const data = await readData();
  const out: TrainingSpot[] = [];
  for (const item of wrongItems(state)) {
    if (item.dueAt <= from || item.dueAt > to) continue;
    if (out.length >= Math.max(0, limit)) break;
    const exact = data.spots[item.ref];
    const prefix = exact ?? Object.values(data.spots).find((spot) => item.ref === `${spot.id}#` || item.ref.startsWith(`${spot.id}#`));
    if (prefix) out.push(prefix);
  }
  return out;
}

/** 从 hero 视角观测构造可重练局面。 */
export function makeSpotFromObs(obs: Observation, heroSeat: SeatIndex, origin: TrainingSpot["origin"]): TrainingSpot {
  const n = obs.events.filter((event) => event.type === "action" && event.seat === heroSeat).length + 1;
  const id = origin === "hand" ? `hand:${Date.now()}:${obs.handId}#${n}` : `gen:${obs.handId}:${n}`;
  const street = {
    preflop: tr("Preflop", "翻前"),
    flop: tr("Flop", "翻牌"),
    turn: tr("Turn", "转牌"),
    river: tr("River", "河牌"),
  }[obs.street];
  const board = obs.board.length > 0 ? ` · ${obs.board.join(" ")}` : "";
  const cards = obs.holeCards ? ` · ${obs.holeCards.join("")}` : "";
  return {
    id,
    obs: { ...obs, board: [...obs.board], events: [...obs.events], seats: obs.seats.map((seat) => ({ ...seat })) },
    heroSeat,
    origin,
    conceptIds: [],
    label: tr(`Hand #${obs.handId} · ${street}${board}${cards}`, `第 ${obs.handId} 手 · ${street}${board}${cards}`),
  };
}

export function noteTrainingDrop(kind: "late" | "failed"): void {
  if (kind === "late") lateAdviceDrops += 1;
  else failedAdviceDrops += 1;
  if (typeof window !== "undefined") {
    (window as Window & { __PP_TRAINING_STATS__?: ReturnType<typeof trainingRecordStats> }).__PP_TRAINING_STATS__ = trainingRecordStats();
  }
}

export function trainingRecordStats(): { lateAdviceDrops: number; failedAdviceDrops: number } {
  return { lateAdviceDrops, failedAdviceDrops };
}

/** 测试 / 开发用：清空本模块内存与 IndexedDB 缓存句柄。 */
export function resetTrainingStoreForTests(): void {
  mistakes = null;
  memoryData = EMPTY_DATA();
  dbPromise = null;
  memoryFallback = typeof indexedDB === "undefined";
  dataPromise = null;
  writeQueue = Promise.resolve();
  lateAdviceDrops = 0;
  failedAdviceDrops = 0;
  progressMemory = null;
  resetProgressStateForTests();
}
