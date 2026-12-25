import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PlanCode } from './plans.ts';

export const CREEM_TEST_BASE_URL = 'https://test-api.creem.io/v1';
export const CREEM_LIVE_BASE_URL = 'https://api.creem.io/v1';

const HEX_SHA256_LOWER = /^[0-9a-f]{64}$/;

export type CreemMode = 'test' | 'live';

export interface CreemConfig {
  apiKey?: string;
  env?: string;
  baseUrlOverride?: string;
}

export interface CreateCreemCheckoutInput {
  planCode: PlanCode;
  productId: string;
  email: string;
  successUrl: string;
}

export interface CreateCreemCheckoutResult {
  checkoutId: string;
  checkoutUrl: string;
  mode: CreemMode;
}

export interface ParsedCreemEvent {
  eventId: string;
  eventType: string;
  appTag: string | null;
  customerEmail: string | null;
  planCode: string | null;
  productId: string | null;
  orderId: string | null;
  subscriptionId: string | null;
  transactionId: string | null;
  refundId: string | null;
  disputeId: string | null;
  currentPeriodEnd: string | null;
  amountCents: number | null;
  currency: string | null;
}

export class CreemError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 502) {
    super(message);
    this.name = 'CreemError';
    this.code = code;
    this.status = status;
  }
}

export function resolveCreemMode(config: CreemConfig): CreemMode {
  if (config.env === 'test' || config.apiKey?.startsWith('creem_test_')) {
    return 'test';
  }
  return 'live';
}

export function resolveCreemBaseUrl(config: CreemConfig): string {
  if (config.baseUrlOverride) {
    return config.baseUrlOverride.replace(/\/+$/, '');
  }
  return resolveCreemMode(config) === 'test' ? CREEM_TEST_BASE_URL : CREEM_LIVE_BASE_URL;
}

/**
 * Verifies Creem's HMAC-SHA256 webhook signature against the exact raw request body.
 * Requires lowercase 64-char hex and uses constant-time comparison.
 */
export function verifyCreemSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!secret || secret.length === 0) return false;
  if (typeof signatureHeader !== 'string') return false;
  const provided = signatureHeader.trim();
  if (!HEX_SHA256_LOWER.test(provided)) return false;

  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(providedBuf, expectedBuf);
}

export async function createCreemCheckout(
  input: CreateCreemCheckoutInput,
  config: CreemConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<CreateCreemCheckoutResult> {
  const apiKey = config.apiKey?.trim();
  if (!apiKey) {
    throw new CreemError('creem_not_configured', 'CREEM_API_KEY is not configured', 503);
  }

  const baseUrl = resolveCreemBaseUrl(config);
  const mode = resolveCreemMode(config);

  const response = await fetchImpl(`${baseUrl}/checkouts`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({
      product_id: input.productId,
      success_url: input.successUrl,
      customer: { email: input.email },
      metadata: {
        app: 'pixel-poker',
        plan_code: input.planCode,
        product_type: 'gto_math_study_trainer',
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });

  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      json = parsed as Record<string, unknown>;
    }
  } catch {
    json = null;
  }

  if (!response.ok) {
    const detail = typeof json?.['message'] === 'string'
      ? json['message']
      : `Creem checkout API returned HTTP ${response.status}`;
    throw new CreemError(
      'creem_checkout_failed',
      detail,
      response.status >= 400 && response.status < 500 ? 400 : 502,
    );
  }

  const checkoutUrl = typeof json?.['checkout_url'] === 'string' ? json['checkout_url'] : '';
  const checkoutId = typeof json?.['id'] === 'string' ? json['id'] : '';
  if (!checkoutUrl || !checkoutId) {
    throw new CreemError('creem_invalid_response', 'Creem checkout response missing id or checkout_url', 502);
  }

  return { checkoutId, checkoutUrl, mode };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readIdOrObjectId(value: unknown): string | null {
  const direct = readString(value);
  if (direct) return direct;
  const obj = asRecord(value);
  return obj ? readString(obj['id']) : null;
}

function readInteger(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value);
  }
  return null;
}

function readIsoDate(value: unknown): string | null {
  const str = readString(value);
  if (str) {
    const ms = Date.parse(str);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 10_000_000_000 ? value : value * 1000;
    return new Date(ms).toISOString();
  }
  return null;
}

/**
 * Boundary parser for Creem.io webhook payloads.
 * Supports both `eventType` and `type`, and nested `object.customer/order/product/subscription/metadata`.
 */
export function parseCreemWebhookEvent(payload: unknown): ParsedCreemEvent {
  const root = asRecord(payload);
  if (!root) {
    throw new CreemError('invalid_webhook_payload', 'Webhook payload must be a JSON object', 400);
  }

  const eventId = readString(root['id']) ?? readString(root['eventId']);
  const eventType = readString(root['eventType']) ?? readString(root['type']);

  if (!eventId) {
    throw new CreemError('missing_event_id', 'Webhook payload missing id / eventId', 400);
  }
  if (!eventType) {
    throw new CreemError('missing_event_type', 'Webhook payload missing eventType / type', 400);
  }

  const obj = asRecord(root['object']) ?? root;
  const customer = asRecord(obj['customer']);
  const orderObj = asRecord(obj['order']);
  const subObj = asRecord(obj['subscription']);
  const txObj = asRecord(obj['transaction']);
  const lastTxObj = asRecord(obj['last_transaction']);
  const metadata =
    asRecord(obj['metadata']) ??
    asRecord(orderObj?.['metadata']) ??
    asRecord(subObj?.['metadata']) ??
    asRecord(root['metadata']);

  const customerEmail =
    readString(customer?.['email']) ??
    readString(obj['customer_email']) ??
    readString(root['customer_email']);

  const appTag = readString(metadata?.['app']);

  const planCode =
    readString(metadata?.['plan_code']) ??
    readString(metadata?.['planCode']);

  const productId =
    readIdOrObjectId(obj['product']) ??
    readString(obj['product_id']) ??
    readIdOrObjectId(orderObj?.['product']) ??
    readString(orderObj?.['product_id']) ??
    readIdOrObjectId(subObj?.['product']) ??
    readString(subObj?.['product_id']);

  const orderId =
    readIdOrObjectId(obj['order']) ??
    readString(obj['order_id']);

  const subscriptionId =
    readIdOrObjectId(obj['subscription']) ??
    readString(obj['subscription_id']) ??
    (eventType.startsWith('subscription.') ? readString(obj['id']) : null);

  const transactionId =
    readString(obj['last_transaction_id']) ??
    readString(txObj?.['id']) ??
    readIdOrObjectId(orderObj?.['transaction']) ??
    readString(lastTxObj?.['id']);

  const refundId =
    eventType === 'refund.created'
      ? (readString(obj['refund_id']) ?? readString(root['refund_id']) ?? (obj !== root ? readString(obj['id']) : null))
      : null;

  const disputeId =
    eventType === 'dispute.created'
      ? (readString(obj['dispute_id']) ?? readString(root['dispute_id']) ?? (obj !== root ? readString(obj['id']) : null))
      : null;

  const currentPeriodEnd =
    readIsoDate(obj['current_period_end_date']) ??
    readIsoDate(obj['current_period_end']) ??
    readIsoDate(subObj?.['current_period_end_date']) ??
    readIsoDate(subObj?.['current_period_end']);

  const amountCents =
    readInteger(txObj?.['amount_paid']) ??
    readInteger(txObj?.['amount']) ??
    readInteger(orderObj?.['amount_paid']) ??
    readInteger(orderObj?.['amount']) ??
    readInteger(obj['refund_amount']) ??
    readInteger(obj['amount']);

  const currencyRaw =
    readString(orderObj?.['currency']) ??
    readString(txObj?.['currency']) ??
    readString(obj['currency']);
  const currency = currencyRaw ? currencyRaw.toUpperCase() : null;

  return {
    eventId,
    eventType,
    appTag,
    customerEmail,
    planCode,
    productId,
    orderId,
    subscriptionId,
    transactionId,
    refundId,
    disputeId,
    currentPeriodEnd,
    amountCents,
    currency,
  };
}
