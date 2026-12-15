export type Plan = 'pro' | 'team';
export type Interval = 'month' | 'year';
export type LicenseStatus = 'pending' | 'active' | 'past_due' | 'canceled';

export interface LicenseRecord {
  id: string;
  plan: Plan;
  status: LicenseStatus;
  keyHash: string;
  keyPrefix: string;
  createdAt: string;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  currentPeriodEnd?: string;
}

export interface PendingClaim {
  licenseId: string;
  plan: Plan;
  rawKey: string;
  createdAt: string;
  claimedAt?: string;
}

export interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface AssetFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  LICENSES: KVLike;
  RATE_LIMIT?: KVLike;
  ASSETS?: AssetFetcher;
  APP_URL?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_PRO?: string;
  STRIPE_PRICE_TEAM?: string;
  STRIPE_PRICE_PRO_ANNUAL?: string;
  STRIPE_PRICE_TEAM_ANNUAL?: string;
  ENVIRONMENT?: string;
}
