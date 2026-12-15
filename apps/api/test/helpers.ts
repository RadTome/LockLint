import { vi } from 'vitest';
import type { Env, KVLike, Plan } from '../src/types.js';
import { hmacSha256Hex } from '../src/lib/crypto.js';
import { activateLicense, createLicense } from '../src/lib/licenses.js';

export class MemoryKV implements KVLike {
  private store = new Map<string, { value: string; expiresAt?: number }>();

  async get(key: string): Promise<string | null> {
    const item = this.store.get(key);
    if (!item) return null;
    if (item.expiresAt !== undefined && item.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    return item.value;
  }

  async put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> {
    this.store.set(key, {
      value,
      expiresAt: options?.expirationTtl ? Date.now() + options.expirationTtl * 1000 : undefined,
    });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  keys(): string[] {
    return [...this.store.keys()];
  }

  clear(): void {
    this.store.clear();
  }
}

export function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    LICENSES: new MemoryKV(),
    RATE_LIMIT: new MemoryKV(),
    APP_URL: 'https://migrasafe.dev',
    STRIPE_SECRET_KEY: 'sk_test_123',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    STRIPE_PRICE_PRO: 'price_pro',
    STRIPE_PRICE_TEAM: 'price_team',
    STRIPE_PRICE_PRO_ANNUAL: 'price_pro_year',
    STRIPE_PRICE_TEAM_ANNUAL: 'price_team_year',
    ...overrides,
  };
}

export async function seedLicense(
  env: Env,
  plan: Plan = 'pro',
  status: 'active' | 'past_due' = 'active',
): Promise<{ licenseId: string; key: string }> {
  const created = await createLicense(env.LICENSES, plan);
  if (status !== 'pending') {
    await activateLicense(env.LICENSES, created.license.id, { status });
  }
  return { licenseId: created.license.id, key: created.key };
}

export function jsonRequest(path: string, body: unknown, init: RequestInit = {}): Request {
  return new Request(`https://migrasafe.dev${path}`, {
    ...init,
    method: init.method ?? 'POST',
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    body: JSON.stringify(body),
  });
}

export function apiRequest(path: string, init: RequestInit = {}): Request {
  return new Request(`https://migrasafe.dev${path}`, init);
}

export async function stripeSignature(
  payload: string,
  secret: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const signature = await hmacSha256Hex(secret, `${timestamp}.${payload}`);
  return `t=${timestamp},v1=${signature}`;
}

export async function webhookRequest(
  env: Env,
  event: unknown,
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<Request> {
  const payload = JSON.stringify(event);
  const header = await stripeSignature(payload, env.STRIPE_WEBHOOK_SECRET!, timestamp);
  return new Request('https://migrasafe.dev/api/stripe/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'stripe-signature': header },
    body: payload,
  });
}

export function mockStripeResponse(data: unknown, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })),
  );
}
