import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { createBillingService, type BillingService } from '../src/server.ts';
import { hashLicenseKey } from '../src/store.ts';
import { verifyCreemSignature } from '../src/creem.ts';
import { DEFAULT_RESEND_FROM } from '../src/delivery.ts';

const WEBHOOK_SECRET = 'whsec_test_pixel_poker_secret_12345';
const PRODUCT_MONTHLY = 'prod_pp_monthly';
const PRODUCT_LIFETIME = 'prod_pp_lifetime';
const PRODUCT_OTHER = 'prod_unrelated_other_app';

interface RecordedFetch {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function signBody(raw: string, secret = WEBHOOK_SECRET): string {
  return createHmac('sha256', secret).update(Buffer.from(raw, 'utf8')).digest('hex');
}

function extractLicenseKeyFromResend(body: Record<string, unknown>): string {
  const text = String(body['text'] ?? '');
  const match = text.match(/pp_pro_[A-Za-z0-9_-]+/);
  assert.ok(match, 'expected Resend email text to contain a pp_pro_ license key');
  return match[0];
}

describe('pixel-poker billing service', () => {
  let service: BillingService | null = null;
  let tempDir: string | null = null;
  let baseUrl = '';
  let nowMs = Date.parse('2026-12-26T00:00:00.000Z');
  let fetchCalls: RecordedFetch[] = [];
  let logs: Record<string, unknown>[] = [];
  let resendStatus = 200;

  async function start(overrides: Record<string, unknown> = {}): Promise<void> {
    tempDir = mkdtempSync(join(tmpdir(), 'pp-billing-test-'));
    fetchCalls = [];
    logs = [];
    resendStatus = 200;
    nowMs = Date.parse('2026-12-26T00:00:00.000Z');

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      const headers: Record<string, string> = {};
      if (init?.headers) {
        const h = new Headers(init.headers);
        h.forEach((v, k) => { headers[k] = v; });
      }
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
      fetchCalls.push({ url, method, headers, body });

      if (url.endsWith('/checkouts')) {
        return new Response(
          JSON.stringify({ id: 'chk_test_123', checkout_url: 'https://checkout.creem.io/test/chk_test_123' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === 'https://api.resend.com/emails') {
        return new Response(
          JSON.stringify(resendStatus === 200 ? { id: 're_msg_1' } : { message: 'rate_limited' }),
          { status: resendStatus, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('unexpected url', { status: 500 });
    };

    service = createBillingService({
      dbPath: join(tempDir, 'billing.sqlite'),
      publicBaseUrl: 'https://poker.acity.me',
      creemApiKey: 'creem_test_api_key_xyz',
      creemWebhookSecret: WEBHOOK_SECRET,
      proMonthlyProductId: PRODUCT_MONTHLY,
      proLifetimeProductId: PRODUCT_LIFETIME,
      resendApiKey: 're_test_key_abc',
      fetchImpl: mockFetch,
      now: () => nowMs,
      log: (entry) => { logs.push(entry); },
      ...overrides,
    });

    await new Promise<void>((resolve) => {
      service!.server.listen(0, '127.0.0.1', resolve);
    });
    const addr = service.server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  }

  afterEach(async () => {
    if (service) {
      await service.close();
      service = null;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  async function postWebhook(payload: unknown, sigOverride?: string | null): Promise<Response> {
    const raw = JSON.stringify(payload);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (sigOverride !== null) {
      headers['creem-signature'] = sigOverride ?? signBody(raw);
    }
    return fetch(`${baseUrl}/webhooks/creem`, { method: 'POST', headers, body: raw });
  }

  it('returns healthz and stable plans contract', async () => {
    await start();

    const health = await fetch(`${baseUrl}/api/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, dbOk: true, service: 'pixel-poker-billing' });

    const plansRes = await fetch(`${baseUrl}/api/plans`);
    assert.equal(plansRes.status, 200);
    const plansJson = await plansRes.json() as {
      billingEnabled: boolean;
      plans: Array<{ code: string; name: string; priceUsd: number; interval: string }>;
    };
    assert.equal(plansJson.billingEnabled, true);
    assert.equal(plansJson.plans.length, 2);
    assert.equal(plansJson.plans[0]?.code, 'pro_monthly');
    assert.equal(plansJson.plans[0]?.name, 'Pro Monthly');
    assert.equal(plansJson.plans[0]?.priceUsd, 9.9);
    assert.equal(plansJson.plans[0]?.interval, 'month');
    assert.equal(plansJson.plans[1]?.code, 'pro_lifetime');
    assert.equal(plansJson.plans[1]?.name, 'Pro Lifetime Study Pass');
    assert.equal(plansJson.plans[1]?.priceUsd, 39);
    assert.equal(plansJson.plans[1]?.interval, 'one_time');
  });

  it('reports billingEnabled=false when Creem credentials are missing', async () => {
    await start({ creemApiKey: '', proMonthlyProductId: '', proLifetimeProductId: '' });
    const plansRes = await fetch(`${baseUrl}/api/plans`);
    const plansJson = await plansRes.json() as { billingEnabled: boolean };
    assert.equal(plansJson.billingEnabled, false);

    const checkout = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planCode: 'pro_lifetime', email: 'student@example.com' }),
    });
    assert.equal(checkout.status, 503);
  });

  it('creates Creem test checkout with compliant study metadata', async () => {
    await start();
    const res = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planCode: 'pro_lifetime', email: '  Student@Example.com  ' }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      checkoutId: 'chk_test_123',
      checkoutUrl: 'https://checkout.creem.io/test/chk_test_123',
      mode: 'test',
    });

    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0]!;
    assert.equal(call.url, 'https://test-api.creem.io/v1/checkouts');
    assert.equal(call.headers['x-api-key'], 'creem_test_api_key_xyz');
    assert.equal(call.body['product_id'], PRODUCT_LIFETIME);
    assert.equal(call.body['success_url'], 'https://poker.acity.me/?checkout=success');
    assert.deepEqual(call.body['customer'], { email: 'student@example.com' });
    assert.deepEqual(call.body['metadata'], {
      app: 'pixel-poker',
      plan_code: 'pro_lifetime',
      product_type: 'gto_math_study_trainer',
    });

    const serialized = JSON.stringify(call.body).toLowerCase();
    for (const forbidden of ['gambl', 'wager', 'casino', 'deposit', 'cash-out', 'betting']) {
      assert.equal(serialized.includes(forbidden), false, `forbidden term found: ${forbidden}`);
    }
  });

  it('validates checkout inputs', async () => {
    await start();
    const badPlan = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planCode: 'pro_invalid', email: 'a@example.com' }),
    });
    assert.equal(badPlan.status, 400);

    const badEmail = await fetch(`${baseUrl}/api/checkout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planCode: 'pro_monthly', email: 'not-an-email' }),
    });
    assert.equal(badEmail.status, 400);
    assert.equal(fetchCalls.length, 0);
  });

  it('rejects bad, missing, or uppercase HMAC-SHA256 webhook signatures', async () => {
    await start();
    const payload = { id: 'evt_bad_sig', eventType: 'checkout.completed', object: {} };
    const raw = JSON.stringify(payload);
    const upperSig = signBody(raw).toUpperCase();

    assert.equal(verifyCreemSignature(Buffer.from(raw), upperSig, WEBHOOK_SECRET), false);
    assert.equal(verifyCreemSignature(Buffer.from(raw), signBody(raw), WEBHOOK_SECRET), true);

    assert.equal((await postWebhook(payload, null)).status, 401);
    assert.equal((await postWebhook(payload, '0'.repeat(64))).status, 401);
    assert.equal((await postWebhook(payload, upperSig)).status, 401);
  });

  it('ignores unrelated product_id webhooks for shared Creem store safety', async () => {
    await start();
    const res = await postWebhook({
      id: 'evt_other_1',
      eventType: 'checkout.completed',
      object: {
        product: { id: PRODUCT_OTHER },
        order: { id: 'ord_other_1' },
        customer: { email: 'other@example.com' },
        metadata: { plan_code: 'pro_monthly' },
      },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, ignored: true });
    assert.equal(fetchCalls.length, 0);

    const missingProduct = await postWebhook({
      id: 'evt_no_prod_1',
      eventType: 'checkout.completed',
      object: {
        order: { id: 'ord_no_prod_1' },
        customer: { email: 'other@example.com' },
      },
    });
    assert.equal(missingProduct.status, 200);
    assert.deepEqual(await missingProduct.json(), { ok: true, ignored: true });
    assert.equal(fetchCalls.length, 0);
  });

  it('mints SHA-256 hashed lifetime key, sends Resend email, activates, and deduplicates replays', async () => {
    await start();
    const event = {
      id: 'evt_life_1',
      eventType: 'checkout.completed',
      object: {
        product: PRODUCT_LIFETIME,
        order: { id: 'ord_life_1', transaction: 'tx_life_1', amount_paid: 3900, currency: 'USD' },
        customer: { email: 'learner@example.com' },
        metadata: { plan_code: 'pro_lifetime' },
      },
    };

    const res1 = await postWebhook(event);
    assert.equal(res1.status, 200);
    assert.deepEqual(await res1.json(), {
      ok: true,
      minted: true,
      planCode: 'pro_lifetime',
      deliveryStatus: 'delivered',
    });

    assert.equal(fetchCalls.length, 1);
    const resendCall = fetchCalls[0]!;
    assert.equal(resendCall.url, 'https://api.resend.com/emails');
    assert.equal(resendCall.headers['authorization'], 'Bearer re_test_key_abc');
    assert.equal(resendCall.body['from'], DEFAULT_RESEND_FROM);
    assert.deepEqual(resendCall.body['to'], ['learner@example.com']);

    const emailBody = JSON.stringify(resendCall.body).toLowerCase();
    for (const forbidden of ['gambl', 'wager', 'casino', 'deposit', 'cash-out', 'betting']) {
      assert.equal(emailBody.includes(forbidden), false, `forbidden term found in email: ${forbidden}`);
    }

    const licenseKey = extractLicenseKeyFromResend(resendCall.body);
    // Ensure plaintext key is never logged or stored raw in SQLite.
    assert.equal(JSON.stringify(logs).includes(licenseKey), false);
    assert.equal(JSON.stringify(logs).includes('learner@example.com'), false);
    const storedRow = service!.store.db.prepare('SELECT key_hash, key_prefix FROM licenses LIMIT 1').get() as {
      key_hash: string;
      key_prefix: string;
    };
    assert.equal(storedRow.key_hash, hashLicenseKey(licenseKey));
    assert.notEqual(storedRow.key_hash, licenseKey);
    assert.equal(storedRow.key_prefix, licenseKey.slice(0, 12));

    // Exact event replay -> idempotent duplicate, no second email.
    const replay = await postWebhook(event);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { ok: true, duplicate: true, eventId: 'evt_life_1' });
    assert.equal(fetchCalls.length, 1);

    // Different event ID referencing same order -> idempotent duplicate, no second key.
    const orderReplay = await postWebhook({ ...event, id: 'evt_life_2' });
    assert.equal(orderReplay.status, 200);
    assert.deepEqual(await orderReplay.json(), { ok: true, duplicate: true, eventId: 'evt_life_2' });
    assert.equal(fetchCalls.length, 1);

    // Activate valid key.
    const act = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey }),
    });
    assert.equal(act.status, 200);
    assert.deepEqual(await act.json(), {
      active: true,
      planCode: 'pro_lifetime',
      tier: 'pro',
      expiresAt: null,
      emailMasked: 'l***@example.com',
    });

    // Activate unknown key.
    const badAct = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey: 'pp_pro_does_not_exist' }),
    });
    assert.equal(badAct.status, 404);
    assert.deepEqual(await badAct.json(), {
      active: false,
      planCode: null,
      tier: 'free',
      expiresAt: null,
      emailMasked: null,
      error: 'invalid_license_key',
    });

    // Refund revokes immediately and idempotently.
    const refund = await postWebhook({
      id: 'evt_refund_1',
      eventType: 'refund.created',
      object: {
        id: 'ref_1',
        order: 'ord_life_1',
        refund_amount: 3900,
      },
    });
    assert.equal(refund.status, 200);
    assert.deepEqual(await refund.json(), { ok: true, updated: true, eventType: 'refund.created' });

    const refundReplay = await postWebhook({
      id: 'evt_refund_2',
      eventType: 'refund.created',
      object: { id: 'ref_1', order: 'ord_life_1', refund_amount: 3900 },
    });
    assert.equal(refundReplay.status, 200);
    assert.deepEqual(await refundReplay.json(), { ok: true, duplicate: true, eventId: 'evt_refund_2' });

    const afterRefund = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey }),
    });
    assert.equal(afterRefund.status, 403);
    const afterRefundJson = await afterRefund.json() as Record<string, unknown>;
    assert.equal(afterRefundJson['active'], false);
    assert.equal(afterRefundJson['tier'], 'free');
    assert.equal(afterRefundJson['planCode'], null);
    assert.equal(afterRefundJson['error'], 'license_revoked');
  });

  it('handles monthly subscription renewal, cancellation with period end, expiration, and dispute', async () => {
    await start();
    const initialEnd = '2027-01-25T00:00:00.000Z';
    const renewedEnd = '2027-02-25T00:00:00.000Z';

    const mintRes = await postWebhook({
      id: 'evt_sub_paid_1',
      type: 'subscription.paid',
      object: {
        id: 'sub_pp_1',
        product: PRODUCT_MONTHLY,
        last_transaction_id: 'tx_sub_1',
        current_period_end_date: initialEnd,
        customer: { email: 'monthly@example.com' },
        metadata: { plan_code: 'pro_monthly' },
      },
    });
    assert.equal(mintRes.status, 200);
    const licenseKey = extractLicenseKeyFromResend(fetchCalls[0]!.body);

    // Renewal extends expiry without issuing a second key/email.
    const renewRes = await postWebhook({
      id: 'evt_sub_paid_2',
      type: 'subscription.paid',
      object: {
        id: 'sub_pp_1',
        product: PRODUCT_MONTHLY,
        last_transaction_id: 'tx_sub_2',
        current_period_end_date: renewedEnd,
        customer: { email: 'monthly@example.com' },
      },
    });
    assert.equal(renewRes.status, 200);
    assert.deepEqual(await renewRes.json(), { ok: true, renewed: true, planCode: 'pro_monthly' });
    assert.equal(fetchCalls.length, 1);

    const activeCheck = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey }),
    });
    assert.equal(activeCheck.status, 200);
    assert.equal((await activeCheck.json() as { expiresAt: string }).expiresAt, renewedEnd);

    // Cancel with future period end keeps access until that timestamp.
    const cancelRes = await postWebhook({
      id: 'evt_sub_cancel_1',
      eventType: 'subscription.canceled',
      object: { id: 'sub_pp_1', current_period_end_date: renewedEnd },
    });
    assert.equal(cancelRes.status, 200);
    const stillValid = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey }),
    });
    assert.equal(stillValid.status, 200);

    // Advance clock past period end -> inactive.
    nowMs = Date.parse('2027-02-26T00:00:00.000Z');
    const expiredByClock = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey }),
    });
    assert.equal(expiredByClock.status, 403);
    assert.equal((await expiredByClock.json() as { error: string }).error, 'license_canceled');

    // Explicit expiration event.
    nowMs = Date.parse('2027-01-10T00:00:00.000Z');
    const expireEvent = await postWebhook({
      id: 'evt_sub_expire_1',
      eventType: 'subscription.expired',
      object: { id: 'sub_pp_1' },
    });
    assert.equal(expireEvent.status, 200);
    const afterExpire = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey }),
    });
    assert.equal(afterExpire.status, 403);
    assert.equal((await afterExpire.json() as { error: string }).error, 'license_expired');

    // Dispute on a second license revokes immediately.
    await postWebhook({
      id: 'evt_disp_mint',
      eventType: 'checkout.completed',
      object: {
        product: PRODUCT_LIFETIME,
        order: { id: 'ord_disp_1' },
        customer: { email: 'dispute@example.com' },
      },
    });
    const disputeKey = extractLicenseKeyFromResend(fetchCalls[1]!.body);
    const disputeRes = await postWebhook({
      id: 'evt_disp_1',
      eventType: 'dispute.created',
      object: { id: 'disp_1', order_id: 'ord_disp_1' },
    });
    assert.equal(disputeRes.status, 200);
    const afterDispute = await fetch(`${baseUrl}/api/license/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ licenseKey: disputeKey }),
    });
    assert.equal(afterDispute.status, 403);
    assert.equal((await afterDispute.json() as { error: string }).error, 'license_revoked');
  });

  it('records dry_run without Resend key and failed status when Resend returns non-2xx', async () => {
    await start({ resendApiKey: '' });
    const dryRes = await postWebhook({
      id: 'evt_dry_1',
      eventType: 'checkout.completed',
      object: {
        product: PRODUCT_LIFETIME,
        order: { id: 'ord_dry_1' },
        customer: { email: 'dry@example.com' },
      },
    });
    assert.equal(dryRes.status, 200);
    assert.equal((await dryRes.json() as { deliveryStatus: string }).deliveryStatus, 'dry_run');
    await service!.close();
    service = null;

    await start();
    resendStatus = 429;
    const failRes = await postWebhook({
      id: 'evt_fail_1',
      eventType: 'checkout.completed',
      object: {
        product: PRODUCT_LIFETIME,
        order: { id: 'ord_fail_1' },
        customer: { email: 'fail@example.com' },
      },
    });
    assert.equal(failRes.status, 200);
    assert.equal((await failRes.json() as { deliveryStatus: string }).deliveryStatus, 'failed');
    const row = service!.store.db.prepare('SELECT delivery_status, delivery_error FROM billing_events WHERE event_id = ?').get('evt_fail_1') as {
      delivery_status: string;
      delivery_error: string;
    };
    assert.equal(row.delivery_status, 'failed');
    assert.equal(row.delivery_error, 'HTTP 429');
  });

  it('ignores unrelated revocation webhooks that match no local license', async () => {
    await start();
    const res = await postWebhook({
      id: 'evt_other_refund',
      eventType: 'refund.created',
      object: { id: 'ref_other', order_id: 'ord_never_seen' },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, ignored: true });
  });
});
