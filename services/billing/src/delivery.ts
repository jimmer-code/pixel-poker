import { getPlan, type PlanCode } from './plans.ts';

export type DeliveryStatus = 'delivered' | 'failed' | 'dry_run' | 'none';

export interface DeliveryConfig {
  resendApiKey?: string;
  resendFrom?: string;
  publicBaseUrl?: string;
}

export interface LicenseDeliveryPayload {
  eventId: string;
  customerEmail: string;
  licenseKey: string;
  keyPrefix: string;
  planCode: PlanCode;
  expiresAt: string | null;
}

export interface DeliveryResult {
  status: DeliveryStatus;
  provider: string | null;
  note: string;
  lastError?: string;
}

export const DEFAULT_RESEND_FROM = 'GTO Study Trainer <keys@br.acity.me>';
export const DELIVERY_TIMEOUT_MS = 8_000;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function maskLicenseKey(keyPrefix: string): string {
  const clean = keyPrefix.trim();
  return clean ? `${clean}...` : 'pp_pro_...';
}

export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const trimmed = email.trim();
  const at = trimmed.indexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return '***';
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  return local.length > 1 ? `${local[0]}***@${domain}` : `***@${domain}`;
}

export function maskEmailForLog(email: string | null): string {
  if (!email) return 'unknown';
  const [local = '', domain = ''] = email.trim().split('@');
  if (!local || !domain) return '***';
  return `${local.slice(0, 1)}***@${domain.slice(0, 1)}***`;
}

/**
 * Sends a newly minted Pro Study Pass license key via Resend API.
 * Never includes the plaintext key in any returned message, error, or log string.
 */
export async function dispatchLicenseKeyEmail(
  payload: LicenseDeliveryPayload,
  config: DeliveryConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<DeliveryResult> {
  const masked = maskLicenseKey(payload.keyPrefix);
  const resendKey = config.resendApiKey?.trim();
  if (!resendKey) {
    return {
      status: 'dry_run',
      provider: 'none',
      note: `dry_run_no_resend_key:${masked}`,
    };
  }

  const from = config.resendFrom?.trim() || DEFAULT_RESEND_FROM;
  const baseUrl = (config.publicBaseUrl?.trim() || 'https://poker.acity.me').replace(/\/+$/, '');
  const plan = getPlan(payload.planCode);
  const accessNote = payload.expiresAt
    ? `Valid through ${payload.expiresAt.slice(0, 10)} (UTC)`
    : 'Lifetime access (never expires)';

  const safeKey = escapeHtml(payload.licenseKey);
  const safePlan = escapeHtml(plan.name);
  const safeAccess = escapeHtml(accessNote);
  const safeUrl = escapeHtml(baseUrl);

  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${resendKey}`,
      },
      body: JSON.stringify({
        from,
        to: [payload.customerEmail],
        subject: 'Your GTO Study Trainer Pro Key',
        text: [
          'Thank you for upgrading to GTO Study Trainer Pro.',
          'All equilibrium calculations run 100% locally in your browser via WASM.',
          '',
          `Plan: ${plan.name}`,
          `Access: ${accessNote}`,
          `Pro License Key: ${payload.licenseKey}`,
          '',
          `How to activate:`,
          `1. Open ${baseUrl}`,
          `2. Click "Pro Study Pass" -> "Already have a Pro Key?"`,
          `3. Paste your license key to unlock unlimited Spot Trainer drills, full Leak Report analytics, and complete GTO EV breakdowns.`,
          '',
          'Store this key safely — we only store a SHA-256 hash and cannot recover the plaintext key.',
        ].join('\n'),
        html: [
          '<p>Thank you for upgrading to <strong>GTO Study Trainer Pro</strong>.</p>',
          '<p>Your pure mathematical game-theory study trainer runs 100% locally in your browser via WASM.</p>',
          `<p><strong>Plan:</strong> ${safePlan}<br><strong>Access:</strong> ${safeAccess}</p>`,
          `<p><strong>Pro License Key:</strong> <code>${safeKey}</code></p>`,
          `<p>Open <a href="${safeUrl}">${safeUrl}</a>, click <strong>Pro Study Pass</strong> &rarr; <strong>Already have a Pro Key?</strong>, and paste your key to unlock Pro features immediately.</p>`,
          '<p style="color:#666;font-size:12px;">Store this key safely — we only store a SHA-256 hash and cannot recover the plaintext key.</p>',
        ].join(''),
      }),
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });

    if (!res.ok) {
      return {
        status: 'failed',
        provider: 'resend',
        note: `resend_delivery_failed:${masked}`,
        lastError: `HTTP ${res.status}`,
      };
    }

    return {
      status: 'delivered',
      provider: 'resend',
      note: `delivered_via_resend:${masked}`,
    };
  } catch (err) {
    const reason = err instanceof Error
      ? err.message.replaceAll(payload.licenseKey, '[REDACTED]')
      : 'network_error';
    return {
      status: 'failed',
      provider: 'resend',
      note: `resend_delivery_error:${masked}`,
      lastError: reason,
    };
  }
}
