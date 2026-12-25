// Pro Study Pass state: the license key and the last answer from
// /api/license/activate, kept in localStorage. Components read it through
// useLicense(); the free Spot Trainer allowance lives here too.
import { useSyncExternalStore } from "react";
import { activateLicense, BillingError, type ActivateResponse } from "./billing";

const LICENSE_KEY = "pixel-poker.license";
const QUOTA_KEY = "pixel-poker.free-spots";
const RECHECK_MS = 24 * 60 * 60 * 1000;

export const FREE_SPOTS_PER_DAY = 5;

export interface License {
  key: string;
  active: boolean;
  tier: "pro" | "free";
  planCode: string | null;
  expiresAt: string | null;
  emailMasked: string | null;
  checkedAt: number;
}

export interface LicenseState {
  license: License | null;
  pro: boolean;
  /** Spot Trainer spots answered today (UTC) on the free tier. */
  spotsUsed: number;
}

const listeners = new Set<() => void>();

function readJson<T>(key: string): T | null {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode: the state lives for this page only.
  }
}

function isPro(license: License | null, now = Date.now()): boolean {
  if (!license || !license.active || license.tier !== "pro") return false;
  if (license.expiresAt === null) return true;
  const end = Date.parse(license.expiresAt);
  return Number.isNaN(end) || end > now;
}

export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

function readSpotsUsed(): number {
  const saved = readJson<{ day: string; used: number }>(QUOTA_KEY);
  return saved && saved.day === utcDay() && Number.isFinite(saved.used) ? Math.max(0, Math.floor(saved.used)) : 0;
}

function read(): LicenseState {
  const license = readJson<License>(LICENSE_KEY);
  return { license, pro: isPro(license), spotsUsed: readSpotsUsed() };
}

let snapshot: LicenseState = read();

function publish(): void {
  snapshot = read();
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  const onStorage = (event: StorageEvent): void => {
    if (event.key === LICENSE_KEY || event.key === QUOTA_KEY) publish();
  };
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    listeners.delete(fn);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}

export function useLicense(): LicenseState {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot);
}

export function licenseState(): LicenseState {
  return snapshot;
}

function store(key: string, res: ActivateResponse): License {
  const license: License = {
    key,
    active: res.active === true,
    tier: res.tier === "pro" ? "pro" : "free",
    planCode: res.planCode ?? null,
    expiresAt: res.expiresAt ?? null,
    emailMasked: res.emailMasked ?? null,
    checkedAt: Date.now(),
  };
  writeJson(LICENSE_KEY, license);
  publish();
  return license;
}

/** Validate a key with the billing service and remember the result. */
export async function activate(rawKey: string): Promise<License> {
  const key = rawKey.trim();
  const res = await activateLicense(key);
  return store(key, res);
}

export function clearLicense(): void {
  writeJson(LICENSE_KEY, null);
  publish();
}

/**
 * Re-check a saved key once a day so a cancelled monthly pass lapses.
 * A network failure keeps the cached answer: the trainer works offline.
 */
export async function revalidateLicense(): Promise<void> {
  const license = snapshot.license;
  if (!license || Date.now() - license.checkedAt < RECHECK_MS) return;
  try {
    store(license.key, await activateLicense(license.key));
  } catch (err) {
    // 404 unknown key / 403 revoked, cancelled or expired: the pass has lapsed.
    if (err instanceof BillingError && (err.status === 403 || err.status === 404)) {
      store(license.key, { active: false, planCode: license.planCode, tier: "free", expiresAt: license.expiresAt, emailMasked: license.emailMasked });
    }
    // Anything else (offline, service down): keep the cached answer and retry next launch.
  }
}

/** Free spots left today; Infinity for Pro. */
export function spotsLeft(state: LicenseState = snapshot): number {
  return state.pro ? Number.POSITIVE_INFINITY : Math.max(0, FREE_SPOTS_PER_DAY - state.spotsUsed);
}

/** Count one answered Spot Trainer spot against today's free allowance. */
export function countFreeSpot(): void {
  if (snapshot.pro) return;
  writeJson(QUOTA_KEY, { day: utcDay(), used: readSpotsUsed() + 1 });
  publish();
}
