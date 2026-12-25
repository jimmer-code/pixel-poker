export type PlanCode = 'pro_monthly' | 'pro_lifetime';

export interface PlanDefinition {
  code: PlanCode;
  name: string;
  description: string;
  priceUsd: number;
  priceDisplay: string;
  interval: 'month' | 'one_time';
  durationDays: number | null;
}

export interface PublicPlan extends PlanDefinition {
  productConfigured: boolean;
}

export interface BillingProductsConfig {
  proMonthlyProductId?: string;
  proLifetimeProductId?: string;
}

export const PLANS: readonly PlanDefinition[] = [
  {
    code: 'pro_monthly',
    name: 'Pro Monthly',
    description: 'Unlimited Spot Trainer drills, full Leak Report & Mistake Notebook analytics, and complete GTO solver EV/frequency breakdowns.',
    priceUsd: 9.9,
    priceDisplay: '$9.90/mo',
    interval: 'month',
    durationDays: 31,
  },
  {
    code: 'pro_lifetime',
    name: 'Pro Lifetime Study Pass',
    description: 'One-time pass for the browser-native WASM GTO study trainer: unlimited drills, leak analytics, and full EV breakdowns.',
    priceUsd: 39,
    priceDisplay: '$39 one-time',
    interval: 'one_time',
    durationDays: null,
  },
];

export function isPlanCode(value: unknown): value is PlanCode {
  return value === 'pro_monthly' || value === 'pro_lifetime';
}

export function getPlan(code: PlanCode): PlanDefinition {
  const found = PLANS.find((plan) => plan.code === code);
  if (!found) {
    throw new Error(`Unknown plan code: ${code}`);
  }
  return found;
}

export function resolveProductId(code: PlanCode, config: BillingProductsConfig): string | null {
  const raw = code === 'pro_monthly' ? config.proMonthlyProductId : config.proLifetimeProductId;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function resolvePlanByProductId(
  productId: string | null | undefined,
  config: BillingProductsConfig,
): PlanCode | null {
  const clean = productId?.trim();
  if (!clean) return null;
  if (config.proMonthlyProductId?.trim() === clean) return 'pro_monthly';
  if (config.proLifetimeProductId?.trim() === clean) return 'pro_lifetime';
  return null;
}

export function isConfiguredProductId(
  productId: string | null | undefined,
  config: BillingProductsConfig,
): boolean {
  return resolvePlanByProductId(productId, config) !== null;
}

export function listPublicPlans(
  creemApiKey: string | undefined,
  config: BillingProductsConfig,
): { billingEnabled: boolean; plans: PublicPlan[] } {
  const hasApiKey = Boolean(creemApiKey?.trim());
  const plans = PLANS.map((plan) => ({
    ...plan,
    productConfigured: resolveProductId(plan.code, config) !== null,
  }));
  const billingEnabled = hasApiKey && plans.some((plan) => plan.productConfigured);
  return { billingEnabled, plans };
}
