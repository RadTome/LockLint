import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../src/router.js';
import { activateLicense } from '../src/lib/licenses.js';
import { apiRequest, jsonRequest, makeEnv, mockStripeResponse, seedLicense } from './helpers.js';

const auth = (key: string) => ({ authorization: `Bearer ${key}` });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/checkout', () => {
  it('returns 503 when the price is not configured', async () => {
    const env = makeEnv({ STRIPE_PRICE_PRO: undefined });
    const response = await handleRequest(jsonRequest('/api/checkout', { plan: 'pro' }), env);
    expect(response.status).toBe(503);
  });

  it('validates plan and interval', async () => {
    const env = makeEnv();
    expect((await handleRequest(jsonRequest('/api/checkout', { plan: 'free' }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/checkout', { plan: 'pro', interval: 'week' }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/checkout', {}), env)).status).toBe(400);
  });

  it('creates a Stripe subscription checkout with license metadata', async () => {
    mockStripeResponse({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    const env = makeEnv();
    const response = await handleRequest(jsonRequest('/api/checkout', { plan: 'pro' }), env);
    expect(response.status).toBe(200);
    const data = (await response.json()) as { url: string; sessionId: string };
    expect(data.url).toContain('stripe.com');
    expect(data.sessionId).toBe('cs_test_1');

    const fetchMock = vi.mocked(fetch);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('https://api.stripe.com/v1/checkout/sessions');
    const params = new URLSearchParams(String(init?.body));
    expect(params.get('mode')).toBe('subscription');
    expect(params.get('line_items[0][price]')).toBe('price_pro');
    expect(params.get('metadata[licenseId]')).toMatch(/^lic_/);
    expect(params.get('subscription_data[metadata][licenseId]')).toBe(params.get('metadata[licenseId]'));
    expect(params.get('success_url')).toBe('https://migrasafe.dev/checkout/success?session_id={CHECKOUT_SESSION_ID}');
    expect(params.get('client_reference_id')).toBe(params.get('metadata[licenseId]'));
  });

  it('uses the annual price when requested', async () => {
    mockStripeResponse({ id: 'cs_test_2', url: 'https://checkout.stripe.com/c/pay/cs_test_2' });
    const env = makeEnv();
    await handleRequest(jsonRequest('/api/checkout', { plan: 'team', interval: 'year' }), env);
    const params = new URLSearchParams(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body));
    expect(params.get('line_items[0][price]')).toBe('price_team_year');
  });

  it('cleans up the pending license when Stripe fails', async () => {
    mockStripeResponse({ error: { message: 'Card gateways are down' } }, 500);
    const env = makeEnv();
    const response = await handleRequest(jsonRequest('/api/checkout', { plan: 'pro' }), env);
    expect(response.status).toBe(502);
    const params = new URLSearchParams(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body));
    const licenseId = params.get('metadata[licenseId]')!;
    expect(await env.LICENSES.get(`license:id:${licenseId}`)).toBeNull();
    expect(await env.LICENSES.get(`pending:${licenseId}`)).toBeNull();
  });
});

describe('POST /api/checkout/portal', () => {
  it('requires authentication', async () => {
    const response = await handleRequest(apiRequest('/api/checkout/portal', { method: 'POST' }), makeEnv());
    expect(response.status).toBe(401);
  });

  it('requires a Stripe customer', async () => {
    const env = makeEnv();
    const { key } = await seedLicense(env);
    const response = await handleRequest(
      apiRequest('/api/checkout/portal', { method: 'POST', headers: auth(key) }),
      env,
    );
    expect(response.status).toBe(400);
  });

  it('creates a billing portal session', async () => {
    mockStripeResponse({ id: 'bps_1', url: 'https://billing.stripe.com/session/test' });
    const env = makeEnv();
    const { licenseId, key } = await seedLicense(env);
    await activateLicense(env.LICENSES, licenseId, { stripeCustomerId: 'cus_123' });
    const response = await handleRequest(
      apiRequest('/api/checkout/portal', { method: 'POST', headers: auth(key) }),
      env,
    );
    expect(response.status).toBe(200);
    const data = (await response.json()) as { url: string };
    expect(data.url).toContain('billing.stripe.com');
    const params = new URLSearchParams(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body));
    expect(params.get('customer')).toBe('cus_123');
    expect(params.get('return_url')).toBe('https://migrasafe.dev/account');
  });
});
