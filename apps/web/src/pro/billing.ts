// Client for the billing service (services/billing). All three endpoints are
// same-origin under /api; the dev server proxies /api to the local backend.

export type PlanCode = "pro_monthly" | "pro_lifetime";

export interface Plan {
  code: PlanCode;
  name: string;
  priceUsd: number;
  interval: "month" | "one_time";
}

export interface PlansResponse {
  billingEnabled: boolean;
  plans: Plan[];
}

export interface CheckoutResponse {
  checkoutUrl: string;
  checkoutId: string;
  mode: "test" | "live";
}

export interface ActivateResponse {
  active: boolean;
  planCode: string | null;
  tier: "pro" | "free";
  expiresAt: string | null;
  emailMasked: string | null;
}

/** Shown when /api/plans cannot be reached, so the page still explains the offer. */
export const FALLBACK_PLANS: Plan[] = [
  { code: "pro_monthly", name: "Pro Study Pass · Monthly", priceUsd: 9.9, interval: "month" },
  { code: "pro_lifetime", name: "Pro Study Pass · Lifetime", priceUsd: 39, interval: "one_time" },
];

export class BillingError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    });
  } catch {
    throw new BillingError("network", null);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // Non-JSON error pages fall through to the status check.
  }
  if (!res.ok) {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
    throw new BillingError(message, res.status);
  }
  return body as T;
}

export async function fetchPlans(): Promise<PlansResponse> {
  const data = await call<PlansResponse>("/api/plans");
  const plans = Array.isArray(data?.plans) ? data.plans.filter((p) => p.code === "pro_monthly" || p.code === "pro_lifetime") : [];
  return { billingEnabled: data?.billingEnabled === true, plans };
}

export function startCheckout(planCode: PlanCode, email: string): Promise<CheckoutResponse> {
  return call<CheckoutResponse>("/api/checkout", { method: "POST", body: JSON.stringify({ planCode, email }) });
}

export function activateLicense(licenseKey: string): Promise<ActivateResponse> {
  return call<ActivateResponse>("/api/license/activate", { method: "POST", body: JSON.stringify({ licenseKey }) });
}
