import type { Env, Interval, Plan } from '../types.js';

export const PLAN_LIMITS: Record<Plan, number> = {
  pro: 5000,
  team: 50000,
};

export const PLAN_LABELS: Record<Plan, string> = {
  pro: 'Pro',
  team: 'Team',
};

export const PLAN_KEY_LIMITS: Record<Plan, number> = {
  pro: 1,
  team: 5,
};

export function isPlan(value: unknown): value is Plan {
  return value === 'pro' || value === 'team';
}

export function isInterval(value: unknown): value is Interval {
  return value === 'month' || value === 'year';
}

export function priceIdFor(env: Env, plan: Plan, interval: Interval): string | undefined {
  if (plan === 'pro') return interval === 'year' ? env.STRIPE_PRICE_PRO_ANNUAL : env.STRIPE_PRICE_PRO;
  return interval === 'year' ? env.STRIPE_PRICE_TEAM_ANNUAL : env.STRIPE_PRICE_TEAM;
}

export function planFromPriceId(env: Env, priceId: string | undefined): Plan | undefined {
  if (!priceId) return undefined;
  if ([env.STRIPE_PRICE_PRO, env.STRIPE_PRICE_PRO_ANNUAL].includes(priceId)) return 'pro';
  if ([env.STRIPE_PRICE_TEAM, env.STRIPE_PRICE_TEAM_ANNUAL].includes(priceId)) return 'team';
  return undefined;
}
