import type { DecisionLog, Profile, TrainingSpot } from "./types";

const streets = ["preflop", "flop", "turn", "river"] as const;
const profiles = ["station", "nit", "maniac"] as const;
const windowMs = 14 * 24 * 60 * 60 * 1000;
export const PROFILE_TOLERANCE_BB = 0.005;

export interface RadarRow {
  id: DecisionLog["street"] | "gto" | Profile;
  decisions: number;
  correct: number;
  lossBb: number | null;
}

interface ProfileResult {
  at: number;
  profile: Profile;
  lossBb: number;
}

export interface MistakeState {
  version: 1;
  revision: number;
  items: { spot: TrainingSpot; streak: number }[];
  profiles: ProfileResult[];
}

function isProfile(value: unknown): value is Profile {
  return profiles.some((id) => id === value);
}

function validLoss(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function playable(spot: TrainingSpot | undefined): spot is TrainingSpot {
  const obs = spot?.obs;
  return !!spot && typeof spot.id === "string" && spot.id.length > 0 &&
    typeof spot.label === "string" && Array.isArray(spot.conceptIds) &&
    (spot.origin === "hand" || streets.some((street) => street === spot.origin) ||
      (spot.origin === "exploit" && isProfile(spot.topic))) &&
    !!obs && streets.includes(obs.street) && Number.isInteger(spot.heroSeat) &&
    obs.seat === spot.heroSeat && obs.toAct === spot.heroSeat && obs.legal?.seat === spot.heroSeat &&
    Array.isArray(obs.seats) && obs.seats.every((seat) => Number.isInteger(seat?.seat)) &&
    obs.seats.some((seat) => seat.seat === spot.heroSeat) &&
    Array.isArray(obs.events) && obs.events.every((event) => typeof event?.type === "string") &&
    Array.isArray(obs.board) && Array.isArray(obs.holeCards) && obs.holeCards.length === 2 &&
    [...obs.board, ...obs.holeCards].every((card) => typeof card === "string" && /^[2-9TJQKA][cdhs]$/.test(card));
}

function recent(at: number, now: number): boolean {
  return Number.isFinite(at) && at >= now - windowMs && at <= now;
}

export function restoreMistakes(raw: unknown, now: number): MistakeState | null {
  const data = raw as MistakeState | null;
  if (data?.version !== 1 || !Number.isSafeInteger(data.revision) ||
      !Array.isArray(data.items) || !Array.isArray(data.profiles)) return null;
  const items = data.items.filter((item) => playable(item?.spot) && (item.streak === 0 || item.streak === 1));
  const results = data.profiles.filter((result) =>
    recent(result?.at, now) && isProfile(result.profile) && validLoss(result.lossBb));
  return { version: 1, revision: data.revision, items, profiles: results };
}

function updateQueue(state: MistakeState, spot: TrainingSpot, correct: boolean): boolean {
  const index = state.items.findIndex((item) => item.spot.id === spot.id);
  if (correct) {
    const item = state.items[index];
    if (!item) return false;
    item.streak++;
    if (item.streak === 2) state.items.splice(index, 1);
    return true;
  }
  if (index >= 0) state.items.splice(index, 1);
  state.items.unshift({ spot, streak: 0 });
  return true;
}

function gtoCorrect(log: DecisionLog): boolean | null {
  if (!log || !["L1", "L2", "L3"].includes(log.source) || !streets.includes(log.street) ||
      !["best", "ok", "mistake", "blunder"].includes(log.grade)) return null;
  return (log.grade === "best" || log.grade === "ok") &&
    !(validLoss(log.evLossPotPct) && log.evLossPotPct > 2);
}

export function applyDecision(state: MistakeState, spot: TrainingSpot, log: DecisionLog): boolean {
  const correct = gtoCorrect(log);
  if (correct !== null && playable(spot) && spot.origin !== "exploit" && spot.id === log.spotId) {
    return updateQueue(state, spot, correct);
  }
  return false;
}

export function migrateMistakes(spots: Record<string, TrainingSpot>, logs: DecisionLog[]): MistakeState {
  const state: MistakeState = { version: 1, revision: 0, items: [], profiles: [] };
  const logged = new Set(logs.map((log) => log?.spotId));
  const graded = new Set(logs.filter((log) => gtoCorrect(log) !== null).map((log) => log.spotId));
  for (const spot of Object.values(spots)) {
    if (!playable(spot) || spot.origin === "exploit") continue;
    if (!logged.has(spot.id) || graded.has(spot.id)) updateQueue(state, spot, false);
  }
  for (const log of logs) {
    const spot = spots[log?.spotId];
    if (spot) applyDecision(state, spot, log);
  }
  return state;
}

export function applyProfile(state: MistakeState, spot: TrainingSpot, lossBb: number, at: number): boolean {
  if (!playable(spot) || spot.origin !== "exploit" || !isProfile(spot.topic) || !validLoss(lossBb)) return false;
  state.profiles = state.profiles.filter((result) => recent(result.at, at));
  state.profiles.push({ at, profile: spot.topic, lossBb });
  updateQueue(state, spot, lossBb < PROFILE_TOLERANCE_BB);
  return true;
}

function row(id: RadarRow["id"]): RadarRow {
  return { id, decisions: 0, correct: 0, lossBb: null };
}

function count(target: RadarRow, correct: boolean, loss: number | null): void {
  target.decisions++;
  if (correct) target.correct++;
  if (validLoss(loss)) target.lossBb = (target.lossBb ?? 0) + loss;
}

export function leakRadar(logs: DecisionLog[], results: ProfileResult[], now: number) {
  const byStreet = streets.map(row);
  const gto = row("gto");
  const byProfile = profiles.map(row);
  for (const log of logs) {
    const correct = gtoCorrect(log);
    if (correct === null || !recent(log.at, now)) continue;
    count(byStreet[streets.indexOf(log.street)]!, correct, log.evLossBb);
    count(gto, correct, log.evLossBb);
  }
  for (const result of results) {
    if (!recent(result.at, now)) continue;
    count(byProfile[profiles.indexOf(result.profile)]!, result.lossBb < PROFILE_TOLERANCE_BB, result.lossBb);
  }
  return { streets: byStreet, opponents: [gto, ...byProfile] };
}
