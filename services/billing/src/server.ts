import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  CreemError,
  createCreemCheckout,
  parseCreemWebhookEvent,
  verifyCreemSignature,
  type ParsedCreemEvent,
} from './creem.ts';
import { dispatchLicenseKeyEmail, maskEmailForLog, type DeliveryResult } from './delivery.ts';
import {
  isConfiguredProductId,
  isPlanCode,
  listPublicPlans,
  resolvePlanByProductId,
  resolveProductId,
  type BillingProductsConfig,
  type PlanCode,
} from './plans.ts';
import { BillingStore, computeExpiryIso } from './store.ts';

const MAX_BODY_BYTES = 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface BillingServerConfig extends BillingProductsConfig {
  dbPath: string;
  publicBaseUrl: string;
  creemApiKey?: string;
  creemEnv?: string;
  creemWebhookSecret?: string;
  creemBaseUrlOverride?: string;
  resendApiKey?: string;
  resendFrom?: string;
  fetchImpl?: typeof globalThis.fetch;
  now?: () => number;
  log?: (entry: Record<string, unknown>) => void;
}

export interface BillingService {
  server: Server;
  store: BillingStore;
  close: () => Promise<void>;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(payload);
}

async function readRawBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new CreemError('payload_too_large', 'Request body exceeds 1 MiB limit', 413);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function parseJsonObject(raw: Buffer): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.toString('utf8')) as unknown;
  } catch {
    throw new CreemError('invalid_json', 'Request body must be valid JSON', 400);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CreemError('invalid_json', 'Request body must be a JSON object', 400);
  }
  return parsed as Record<string, unknown>;
}

function isLifecycleRevocation(eventType: string): boolean {
  return (
    eventType === 'refund.created' ||
    eventType === 'dispute.created' ||
    eventType === 'subscription.canceled' ||
    eventType === 'subscription.expired'
  );
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

function resolveGrantPlanCode(
  event: ParsedCreemEvent,
  products: BillingProductsConfig,
): PlanCode {
  const fromProduct = resolvePlanByProductId(event.productId, products);
  if (fromProduct) return fromProduct;
  if (isPlanCode(event.planCode)) return event.planCode;
  return 'pro_monthly';
}

function buildGrantIdempotencyKey(event: ParsedCreemEvent): string {
  if (event.eventType === 'checkout.completed') {
    if (event.orderId) return `checkout:${event.orderId}`;
    if (event.transactionId) return `checkout_tx:${event.transactionId}`;
    return `event:${event.eventId}`;
  }
  if (event.eventType === 'subscription.paid') {
    if (event.subscriptionId && event.transactionId) {
      return `sub_paid:${event.subscriptionId}:${event.transactionId}`;
    }
    if (event.subscriptionId && event.currentPeriodEnd) {
      return `sub_paid:${event.subscriptionId}:${event.currentPeriodEnd}`;
    }
    return `event:${event.eventId}`;
  }
  return `event:${event.eventId}`;
}

function buildRevocationIdempotencyKey(event: ParsedCreemEvent): string {
  if (event.eventType === 'refund.created') {
    return `refund:${event.refundId ?? event.orderId ?? event.transactionId ?? event.eventId}`;
  }
  if (event.eventType === 'dispute.created') {
    return `dispute:${event.disputeId ?? event.orderId ?? event.transactionId ?? event.eventId}`;
  }
  if (event.eventType === 'subscription.canceled') {
    return `sub_cancel:${event.subscriptionId ?? event.eventId}`;
  }
  return `sub_expire:${event.subscriptionId ?? event.eventId}`;
}

export function createBillingService(config: BillingServerConfig): BillingService {
  const store = new BillingStore(config.dbPath);
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  const nowFn = config.now ?? Date.now;
  const log = config.log ?? ((entry) => {
    console.log(JSON.stringify(entry));
  });
  const products: BillingProductsConfig = {
    proMonthlyProductId: config.proMonthlyProductId,
    proLifetimeProductId: config.proLifetimeProductId,
  };
  const publicBaseUrl = config.publicBaseUrl.replace(/\/+$/, '');

  async function handleWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const webhookSecret = config.creemWebhookSecret?.trim() ?? '';
    if (!webhookSecret) {
      sendJson(res, 503, { ok: false, error: 'webhook_not_configured' });
      return;
    }

    const rawBody = await readRawBody(req);
    const sig = headerString(req.headers['creem-signature']);
    if (!verifyCreemSignature(rawBody, sig, webhookSecret)) {
      log({ event: 'webhook_rejected', reason: 'invalid_signature' });
      sendJson(res, 401, { ok: false, error: 'invalid_signature' });
      return;
    }

    const payload = parseJsonObject(rawBody);
    const event = parseCreemWebhookEvent(payload);
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();

    if (store.hasEvent(event.eventId)) {
      sendJson(res, 200, { ok: true, duplicate: true, eventId: event.eventId });
      return;
    }

    // Shared Creem store safety: strictly ignore unrelated product_ids.
    const productMatches = isConfiguredProductId(event.productId, products);
    if (event.productId && !productMatches) {
      store.recordEvent({
        eventId: event.eventId,
        eventType: event.eventType,
        productId: event.productId,
        status: 'ignored',
        nowIso,
      });
      log({ event: 'webhook_ignored', eventType: event.eventType, reason: 'unrelated_product' });
      sendJson(res, 200, { ok: true, ignored: true });
      return;
    }

    if (event.eventType === 'checkout.completed' || event.eventType === 'subscription.paid') {
      if (!productMatches) {
        // Without a verified matching product_id, only ignore safely for shared-store isolation.
        store.recordEvent({
          eventId: event.eventId,
          eventType: event.eventType,
          productId: event.productId,
          status: 'ignored',
          nowIso,
        });
        log({ event: 'webhook_ignored', eventType: event.eventType, reason: 'missing_matching_product' });
        sendJson(res, 200, { ok: true, ignored: true });
        return;
      }

      const idempotencyKey = buildGrantIdempotencyKey(event);
      if (store.hasIdempotencyKey(idempotencyKey)) {
        store.recordEvent({
          eventId: event.eventId,
          eventType: event.eventType,
          idempotencyKey: null,
          productId: event.productId,
          status: 'duplicate',
          nowIso,
        });
        sendJson(res, 200, { ok: true, duplicate: true, eventId: event.eventId });
        return;
      }

      const existingByRef = store.findLicenseByRefs({
        orderId: event.orderId,
        subscriptionId: event.subscriptionId,
        transactionId: event.transactionId,
      });

      if (existingByRef) {
        if (event.eventType === 'subscription.paid' && existingByRef.status !== 'refunded' && existingByRef.status !== 'disputed') {
          const expiresAt = computeExpiryIso(existingByRef.planCode, nowMs, event.currentPeriodEnd);
          store.renewLicense({
            licenseId: existingByRef.id,
            transactionId: event.transactionId,
            expiresAt,
            nowIso,
          });
          store.recordEvent({
            eventId: event.eventId,
            eventType: event.eventType,
            idempotencyKey,
            licenseId: existingByRef.id,
            productId: event.productId,
            status: 'processed',
            nowIso,
          });
          log({
            event: 'license_renewed',
            eventType: event.eventType,
            planCode: existingByRef.planCode,
            keyPrefix: existingByRef.keyPrefix,
          });
          sendJson(res, 200, { ok: true, renewed: true, planCode: existingByRef.planCode });
          return;
        }

        store.recordEvent({
          eventId: event.eventId,
          eventType: event.eventType,
          idempotencyKey,
          licenseId: existingByRef.id,
          productId: event.productId,
          status: 'duplicate',
          nowIso,
        });
        sendJson(res, 200, { ok: true, duplicate: true, eventId: event.eventId });
        return;
      }

      if (!event.customerEmail) {
        store.recordEvent({
          eventId: event.eventId,
          eventType: event.eventType,
          idempotencyKey: null,
          productId: event.productId,
          status: 'skipped',
          nowIso,
        });
        sendJson(res, 200, { ok: true, skipped: true, reason: 'missing_customer_email' });
        return;
      }

      const planCode = resolveGrantPlanCode(event, products);
      const expiresAt = computeExpiryIso(planCode, nowMs, event.currentPeriodEnd);
      const minted = store.mintLicense({
        customerEmail: event.customerEmail,
        planCode,
        orderId: event.orderId,
        subscriptionId: event.subscriptionId,
        transactionId: event.transactionId,
        expiresAt,
        nowIso,
      });

      store.recordEvent({
        eventId: event.eventId,
        eventType: event.eventType,
        idempotencyKey,
        licenseId: minted.license.id,
        productId: event.productId,
        status: 'processed',
        deliveryStatus: 'none',
        nowIso,
      });

      const delivery: DeliveryResult = await dispatchLicenseKeyEmail(
        {
          eventId: event.eventId,
          customerEmail: event.customerEmail,
          licenseKey: minted.plaintextKey,
          keyPrefix: minted.license.keyPrefix,
          planCode,
          expiresAt,
        },
        {
          resendApiKey: config.resendApiKey,
          resendFrom: config.resendFrom,
          publicBaseUrl,
        },
        fetchImpl,
      );

      store.updateEventDelivery({
        eventId: event.eventId,
        deliveryStatus: delivery.status,
        deliveryProvider: delivery.provider,
        deliveryNote: delivery.note,
        deliveryError: delivery.lastError ?? null,
      });

      log({
        event: 'license_minted',
        eventType: event.eventType,
        planCode,
        keyPrefix: minted.license.keyPrefix,
        email: maskEmailForLog(event.customerEmail),
        deliveryStatus: delivery.status,
      });

      sendJson(res, 200, {
        ok: true,
        minted: true,
        planCode,
        deliveryStatus: delivery.status,
      });
      return;
    }

    if (isLifecycleRevocation(event.eventType)) {
      const target = store.findLicenseByRefs({
        orderId: event.orderId,
        transactionId: event.transactionId,
        subscriptionId: event.subscriptionId,
      });

      if (!target) {
        // Shared-store safety: if no license matches in our DB, ignore quietly.
        store.recordEvent({
          eventId: event.eventId,
          eventType: event.eventType,
          productId: event.productId,
          status: 'ignored',
          nowIso,
        });
        sendJson(res, 200, { ok: true, ignored: true });
        return;
      }

      const idempotencyKey = buildRevocationIdempotencyKey(event);
      if (store.hasIdempotencyKey(idempotencyKey)) {
        store.recordEvent({
          eventId: event.eventId,
          eventType: event.eventType,
          idempotencyKey: null,
          licenseId: target.id,
          productId: event.productId,
          status: 'duplicate',
          nowIso,
        });
        sendJson(res, 200, { ok: true, duplicate: true, eventId: event.eventId });
        return;
      }

      if (event.eventType === 'refund.created') {
        store.updateLicenseStatus({ licenseId: target.id, status: 'refunded', expiresAt: nowIso, nowIso });
      } else if (event.eventType === 'dispute.created') {
        store.updateLicenseStatus({ licenseId: target.id, status: 'disputed', expiresAt: nowIso, nowIso });
      } else if (event.eventType === 'subscription.expired') {
        const nextExpiry = target.expiresAt && Date.parse(target.expiresAt) < nowMs ? target.expiresAt : nowIso;
        store.updateLicenseStatus({ licenseId: target.id, status: 'expired', expiresAt: nextExpiry, nowIso });
      } else if (event.eventType === 'subscription.canceled') {
        const futurePeriodEnd = event.currentPeriodEnd && Date.parse(event.currentPeriodEnd) > nowMs
          ? event.currentPeriodEnd
          : nowIso;
        store.updateLicenseStatus({ licenseId: target.id, status: 'canceled', expiresAt: futurePeriodEnd, nowIso });
      }

      store.recordEvent({
        eventId: event.eventId,
        eventType: event.eventType,
        idempotencyKey,
        licenseId: target.id,
        productId: event.productId,
        status: 'processed',
        nowIso,
      });

      log({
        event: 'license_updated',
        eventType: event.eventType,
        keyPrefix: target.keyPrefix,
      });

      sendJson(res, 200, { ok: true, updated: true, eventType: event.eventType });
      return;
    }

    store.recordEvent({
      eventId: event.eventId,
      eventType: event.eventType,
      productId: event.productId,
      status: 'ignored',
      nowIso,
    });
    sendJson(res, 200, { ok: true, ignored: true });
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const path = url.pathname;
      const method = (req.method ?? 'GET').toUpperCase();

      if (path === '/api/healthz') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
          return;
        }
        const dbOk = store.healthCheck();
        sendJson(res, dbOk ? 200 : 503, { ok: dbOk, dbOk, service: 'pixel-poker-billing' });
        return;
      }

      if (path === '/api/plans') {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
          return;
        }
        sendJson(res, 200, listPublicPlans(config.creemApiKey, products));
        return;
      }

      if (path === '/api/checkout') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
          return;
        }
        const body = parseJsonObject(await readRawBody(req));
        const planCode = body['planCode'];
        const emailRaw = body['email'];
        const email = typeof emailRaw === 'string' ? emailRaw.trim().toLowerCase() : '';

        if (!isPlanCode(planCode)) {
          sendJson(res, 400, { ok: false, error: 'invalid_plan_code' });
          return;
        }
        if (!EMAIL_RE.test(email)) {
          sendJson(res, 400, { ok: false, error: 'invalid_email' });
          return;
        }
        const productId = resolveProductId(planCode, products);
        if (!productId) {
          sendJson(res, 503, { ok: false, error: 'plan_not_configured' });
          return;
        }

        const result = await createCreemCheckout(
          {
            planCode,
            productId,
            email,
            successUrl: `${publicBaseUrl}/?checkout=success`,
          },
          {
            apiKey: config.creemApiKey,
            env: config.creemEnv,
            baseUrlOverride: config.creemBaseUrlOverride,
          },
          fetchImpl,
        );

        log({ event: 'checkout_created', planCode, mode: result.mode, email: maskEmailForLog(email) });
        sendJson(res, 200, result);
        return;
      }

      if (path === '/api/license/activate') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
          return;
        }
        const body = parseJsonObject(await readRawBody(req));
        const key = typeof body['licenseKey'] === 'string' ? body['licenseKey'] : '';
        if (!key.trim()) {
          sendJson(res, 400, {
            active: false,
            planCode: null,
            tier: 'free',
            expiresAt: null,
            emailMasked: null,
            error: 'missing_license_key',
          });
          return;
        }
        const check = store.verifyActivation(key, nowFn());
        if (!check.active) {
          const status = check.error === 'invalid_license_key' ? 404 : 403;
          sendJson(res, status, check);
          return;
        }
        sendJson(res, 200, {
          active: true,
          planCode: check.planCode,
          tier: 'pro',
          expiresAt: check.expiresAt,
          emailMasked: check.emailMasked,
        });
        return;
      }

      if (path === '/webhooks/creem') {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
          return;
        }
        await handleWebhook(req, res);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'not_found' });
    } catch (err) {
      if (err instanceof CreemError) {
        sendJson(res, err.status, { ok: false, error: err.code, message: err.message });
        return;
      }
      log({ event: 'server_error', message: err instanceof Error ? err.message : 'unknown' });
      sendJson(res, 500, { ok: false, error: 'internal_error' });
    }
  });

  return {
    server,
    store,
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      store.close();
    },
  };
}
