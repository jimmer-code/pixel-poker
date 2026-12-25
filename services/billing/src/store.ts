import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getPlan, type PlanCode } from './plans.ts';
import { maskEmail, type DeliveryStatus } from './delivery.ts';

export type LicenseStatus = 'active' | 'canceled' | 'expired' | 'refunded' | 'disputed';

export interface LicenseRow {
  id: number;
  keyHash: string;
  keyPrefix: string;
  customerEmail: string;
  planCode: PlanCode;
  status: LicenseStatus;
  orderId: string | null;
  subscriptionId: string | null;
  transactionId: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActivationCheckResult {
  active: boolean;
  planCode: PlanCode | null;
  tier: 'pro' | 'free';
  expiresAt: string | null;
  emailMasked: string | null;
  status?: LicenseStatus;
  error?: 'invalid_license_key' | 'license_revoked' | 'license_canceled' | 'license_expired';
}

export interface MintedLicense {
  license: LicenseRow;
  plaintextKey: string;
}

export function hashLicenseKey(plaintextKey: string): string {
  return createHash('sha256').update(plaintextKey.trim()).digest('hex');
}

export function generateLicenseKey(): { plaintextKey: string; keyHash: string; keyPrefix: string } {
  const token = randomBytes(18).toString('base64url');
  const plaintextKey = `pp_pro_${token}`;
  return {
    plaintextKey,
    keyHash: hashLicenseKey(plaintextKey),
    keyPrefix: plaintextKey.slice(0, 12),
  };
}

function mapLicenseRow(row: Record<string, unknown>): LicenseRow {
  return {
    id: Number(row['id']),
    keyHash: String(row['key_hash']),
    keyPrefix: String(row['key_prefix']),
    customerEmail: String(row['customer_email']),
    planCode: String(row['plan_code']) as PlanCode,
    status: String(row['status']) as LicenseStatus,
    orderId: row['order_id'] ? String(row['order_id']) : null,
    subscriptionId: row['subscription_id'] ? String(row['subscription_id']) : null,
    transactionId: row['transaction_id'] ? String(row['transaction_id']) : null,
    expiresAt: row['expires_at'] ? String(row['expires_at']) : null,
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

export function computeExpiryIso(planCode: PlanCode, nowMs: number, periodEndIso?: string | null): string | null {
  const plan = getPlan(planCode);
  if (plan.durationDays === null) return null;
  if (periodEndIso) {
    const parsed = Date.parse(periodEndIso);
    if (Number.isFinite(parsed) && parsed > nowMs) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date(nowMs + plan.durationDays * 86_400_000).toISOString();
}

export class BillingStore {
  readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS licenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key_hash TEXT NOT NULL UNIQUE,
        key_prefix TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        plan_code TEXT NOT NULL,
        status TEXT NOT NULL,
        order_id TEXT UNIQUE,
        subscription_id TEXT,
        transaction_id TEXT,
        expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_licenses_subscription_id ON licenses(subscription_id);
      CREATE INDEX IF NOT EXISTS idx_licenses_transaction_id ON licenses(transaction_id);

      CREATE TABLE IF NOT EXISTS billing_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        license_id INTEGER REFERENCES licenses(id),
        product_id TEXT,
        status TEXT NOT NULL,
        delivery_status TEXT NOT NULL DEFAULT 'none',
        delivery_provider TEXT,
        delivery_note TEXT,
        delivery_error TEXT,
        created_at TEXT NOT NULL
      );
    `);
  }

  close(): void {
    this.db.close();
  }

  healthCheck(): boolean {
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok?: number } | undefined;
      return row?.ok === 1;
    } catch {
      return false;
    }
  }

  hasEvent(eventId: string): boolean {
    const row = this.db.prepare('SELECT 1 AS found FROM billing_events WHERE event_id = ?').get(eventId) as { found?: number } | undefined;
    return row?.found === 1;
  }

  hasIdempotencyKey(key: string): boolean {
    const row = this.db.prepare('SELECT 1 AS found FROM billing_events WHERE idempotency_key = ?').get(key) as { found?: number } | undefined;
    return row?.found === 1;
  }

  recordEvent(input: {
    eventId: string;
    eventType: string;
    idempotencyKey?: string | null;
    licenseId?: number | null;
    productId?: string | null;
    status: 'processed' | 'ignored' | 'duplicate' | 'skipped';
    deliveryStatus?: DeliveryStatus;
    deliveryProvider?: string | null;
    deliveryNote?: string | null;
    deliveryError?: string | null;
    nowIso?: string;
  }): void {
    this.db.prepare(`
      INSERT INTO billing_events (
        event_id, event_type, idempotency_key, license_id, product_id, status,
        delivery_status, delivery_provider, delivery_note, delivery_error, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.eventId,
      input.eventType,
      input.idempotencyKey ?? null,
      input.licenseId ?? null,
      input.productId ?? null,
      input.status,
      input.deliveryStatus ?? 'none',
      input.deliveryProvider ?? null,
      input.deliveryNote ?? null,
      input.deliveryError ?? null,
      input.nowIso ?? new Date().toISOString(),
    );
  }

  updateEventDelivery(input: {
    eventId: string;
    deliveryStatus: DeliveryStatus;
    deliveryProvider: string | null;
    deliveryNote: string | null;
    deliveryError?: string | null;
  }): void {
    this.db.prepare(`
      UPDATE billing_events
      SET delivery_status = ?, delivery_provider = ?, delivery_note = ?, delivery_error = ?
      WHERE event_id = ?
    `).run(
      input.deliveryStatus,
      input.deliveryProvider,
      input.deliveryNote,
      input.deliveryError ?? null,
      input.eventId,
    );
  }

  findLicenseById(id: number): LicenseRow | null {
    const row = this.db.prepare('SELECT * FROM licenses WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? mapLicenseRow(row) : null;
  }

  findLicenseByKey(plaintextKey: string): LicenseRow | null {
    const keyHash = hashLicenseKey(plaintextKey);
    const row = this.db.prepare('SELECT * FROM licenses WHERE key_hash = ?').get(keyHash) as Record<string, unknown> | undefined;
    return row ? mapLicenseRow(row) : null;
  }

  findLicenseByRefs(refs: {
    orderId?: string | null;
    subscriptionId?: string | null;
    transactionId?: string | null;
  }): LicenseRow | null {
    if (refs.orderId) {
      const row = this.db.prepare('SELECT * FROM licenses WHERE order_id = ? ORDER BY id DESC LIMIT 1').get(refs.orderId) as Record<string, unknown> | undefined;
      if (row) return mapLicenseRow(row);
    }
    if (refs.transactionId) {
      const row = this.db.prepare('SELECT * FROM licenses WHERE transaction_id = ? ORDER BY id DESC LIMIT 1').get(refs.transactionId) as Record<string, unknown> | undefined;
      if (row) return mapLicenseRow(row);
    }
    if (refs.subscriptionId) {
      const row = this.db.prepare('SELECT * FROM licenses WHERE subscription_id = ? ORDER BY id DESC LIMIT 1').get(refs.subscriptionId) as Record<string, unknown> | undefined;
      if (row) return mapLicenseRow(row);
    }
    return null;
  }

  mintLicense(input: {
    customerEmail: string;
    planCode: PlanCode;
    orderId?: string | null;
    subscriptionId?: string | null;
    transactionId?: string | null;
    expiresAt: string | null;
    nowIso: string;
  }): MintedLicense {
    const { plaintextKey, keyHash, keyPrefix } = generateLicenseKey();
    const res = this.db.prepare(`
      INSERT INTO licenses (
        key_hash, key_prefix, customer_email, plan_code, status,
        order_id, subscription_id, transaction_id, expires_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
    `).run(
      keyHash,
      keyPrefix,
      input.customerEmail,
      input.planCode,
      input.orderId ?? null,
      input.subscriptionId ?? null,
      input.transactionId ?? null,
      input.expiresAt,
      input.nowIso,
      input.nowIso,
    );
    const license = this.findLicenseById(Number(res.lastInsertRowid));
    if (!license) throw new Error('Failed to load newly inserted license');
    return { license, plaintextKey };
  }

  renewLicense(input: {
    licenseId: number;
    transactionId?: string | null;
    expiresAt: string | null;
    nowIso: string;
  }): LicenseRow {
    this.db.prepare(`
      UPDATE licenses
      SET status = 'active',
          transaction_id = COALESCE(?, transaction_id),
          expires_at = ?,
          updated_at = ?
      WHERE id = ?
    `).run(input.transactionId ?? null, input.expiresAt, input.nowIso, input.licenseId);
    const updated = this.findLicenseById(input.licenseId);
    if (!updated) throw new Error('Failed to reload renewed license');
    return updated;
  }

  updateLicenseStatus(input: {
    licenseId: number;
    status: LicenseStatus;
    expiresAt?: string | null | undefined;
    nowIso: string;
  }): LicenseRow {
    if (input.expiresAt !== undefined) {
      this.db.prepare(`
        UPDATE licenses SET status = ?, expires_at = ?, updated_at = ? WHERE id = ?
      `).run(input.status, input.expiresAt, input.nowIso, input.licenseId);
    } else {
      this.db.prepare(`
        UPDATE licenses SET status = ?, updated_at = ? WHERE id = ?
      `).run(input.status, input.nowIso, input.licenseId);
    }
    const updated = this.findLicenseById(input.licenseId);
    if (!updated) throw new Error('Failed to reload updated license');
    return updated;
  }

  verifyActivation(licenseKey: string, nowMs = Date.now()): ActivationCheckResult {
    const inactive = (
      error: NonNullable<ActivationCheckResult['error']>,
      status?: LicenseStatus,
    ): ActivationCheckResult => ({
      active: false,
      planCode: null,
      tier: 'free',
      expiresAt: null,
      emailMasked: null,
      ...(status ? { status } : {}),
      error,
    });

    const trimmed = licenseKey.trim();
    if (!trimmed) {
      return inactive('invalid_license_key');
    }
    const license = this.findLicenseByKey(trimmed);
    if (!license) {
      return inactive('invalid_license_key');
    }
    if (license.status === 'refunded' || license.status === 'disputed') {
      return inactive('license_revoked', license.status);
    }
    if (license.status === 'expired') {
      return inactive('license_expired', 'expired');
    }
    if (license.status === 'canceled') {
      if (license.expiresAt && Date.parse(license.expiresAt) > nowMs) {
        return {
          active: true,
          planCode: license.planCode,
          tier: 'pro',
          expiresAt: license.expiresAt,
          emailMasked: maskEmail(license.customerEmail),
          status: 'canceled',
        };
      }
      return inactive('license_canceled', 'canceled');
    }
    if (license.expiresAt && Date.parse(license.expiresAt) <= nowMs) {
      return inactive('license_expired', 'expired');
    }
    return {
      active: true,
      planCode: license.planCode,
      tier: 'pro',
      expiresAt: license.expiresAt,
      emailMasked: maskEmail(license.customerEmail),
      status: 'active',
    };
  }
}
