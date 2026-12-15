import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../src/router.js';
import { activateLicense, createLicense, createPendingClaim, getLicenseById } from '../src/lib/licenses.js';
import { jsonRequest, makeEnv, mockStripeResponse } from './helpers.js';

function claimRequest(sessionId = 'cs_test_claim_1') {
  return jsonRequest('/api/license/claim', { sessionId });
}

function session(overrides: Record<string, unknown> = {}) {
  return {
    id: 'cs_test_claim_1',
    status: 'complete',
    payment_status: 'paid',
    customer: 'cus_1',
    subscription: 'sub_1',
    metadata: {},
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/license/claim', () => {
  it('validates the session id', async () => {
    const env = makeEnv();
    expect((await handleRequest(jsonRequest('/api/license/claim', { sessionId: 'nope' }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/license/claim', {}), env)).status).toBe(400);
  });

  it('returns 503 without a Stripe secret', async () => {
    const env = makeEnv({ STRIPE_SECRET_KEY: undefined });
    const response = await handleRequest(claimRequest(), env);
    expect(response.status).toBe(503);
  });

  it('rejects a session with no license metadata', async () => {
    mockStripeResponse(session());
    const env = makeEnv();
    expect((await handleRequest(claimRequest(), env)).status).toBe(404);
  });

  it('rejects an unpaid session', async () => {
    const env = makeEnv();
    const { license } = await createLicense(env.LICENSES, 'pro');
    await createPendingClaim(env.LICENSES, license.id, 'pro', 'msafe_pending_key');
    mockStripeResponse(session({ metadata: { licenseId: license.id }, status: 'open', payment_status: 'unpaid' }));
    expect((await handleRequest(claimRequest(), env)).status).toBe(402);
  });

  it('rejects an expired claim', async () => {
    const env = makeEnv();
    const { license } = await createLicense(env.LICENSES, 'pro');
    mockStripeResponse(session({ metadata: { licenseId: license.id } }));
    expect((await handleRequest(claimRequest(), env)).status).toBe(410);
  });

  it('activates the license and returns the key once (idempotent on refresh)', async () => {
    const env = makeEnv();
    const { license, key } = await createLicense(env.LICENSES, 'pro');
    await createPendingClaim(env.LICENSES, license.id, 'pro', key);
    mockStripeResponse(
      session({ metadata: { licenseId: license.id }, payment_status: 'no_payment_required' }),
    );

    const first = await handleRequest(claimRequest(), env);
    expect(first.status).toBe(200);
    const firstData = (await first.json()) as { licenseKey: string; plan: string };
    expect(firstData.licenseKey).toBe(key);
    expect(firstData.plan).toBe('pro');
    expect((await getLicenseById(env.LICENSES, license.id))?.status).toBe('active');

    const second = await handleRequest(claimRequest(), env);
    expect(second.status).toBe(200);
    expect(((await second.json()) as { licenseKey: string }).licenseKey).toBe(key);
  });

  it('keeps an existing active license active', async () => {
    const env = makeEnv();
    const { license, key } = await createLicense(env.LICENSES, 'team');
    await activateLicense(env.LICENSES, license.id, { status: 'active' });
    await createPendingClaim(env.LICENSES, license.id, 'team', key);
    mockStripeResponse(session({ metadata: { licenseId: license.id } }));
    const response = await handleRequest(claimRequest(), env);
    expect(response.status).toBe(200);
    expect((await getLicenseById(env.LICENSES, license.id))?.plan).toBe('team');
  });
});
