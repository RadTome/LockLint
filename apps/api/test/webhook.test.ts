import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../src/router.js';
import { activateLicense, createLicense, getLicenseById } from '../src/lib/licenses.js';
import { makeEnv, seedLicense, webhookRequest } from './helpers.js';

const NOW = Math.floor(Date.now() / 1000);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('POST /api/stripe/webhook', () => {
  it('rejects a missing signature', async () => {
    const env = makeEnv();
    const request = new Request('https://migrasafe.dev/api/stripe/webhook', {
      method: 'POST',
      body: JSON.stringify({ id: 'evt_1', type: 'x', data: { object: {} } }),
    });
    expect((await handleRequest(request, env)).status).toBe(400);
  });

  it('rejects a bad signature', async () => {
    const env = makeEnv();
    const request = new Request('https://migrasafe.dev/api/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': `t=${NOW},v1=deadbeef` },
      body: '{"id":"evt_1"}',
    });
    expect((await handleRequest(request, env)).status).toBe(400);
  });

  it('rejects an expired signature', async () => {
    const env = makeEnv();
    const event = { id: 'evt_old', type: 'customer.created', data: { object: {} } };
    expect((await handleRequest(await webhookRequest(env, event, NOW - 1000), env)).status).toBe(400);
  });

  it('rejects malformed JSON even with a valid signature', async () => {
    const env = makeEnv();
    const payload = '{not-json';
    const { stripeSignature } = await import('./helpers.js');
    const header = await stripeSignature(payload, env.STRIPE_WEBHOOK_SECRET!);
    const request = new Request('https://migrasafe.dev/api/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': header },
      body: payload,
    });
    expect((await handleRequest(request, env)).status).toBe(400);
  });

  it('activates a license on checkout.session.completed and is idempotent', async () => {
    const env = makeEnv();
    const { license } = await createLicense(env.LICENSES, 'pro');
    const event = {
      id: 'evt_checkout_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_1',
          metadata: { licenseId: license.id, plan: 'pro' },
          customer: 'cus_1',
          subscription: 'sub_1',
        },
      },
    };

    const first = await handleRequest(await webhookRequest(env, event), env);
    expect(first.status).toBe(200);
    const updated = await getLicenseById(env.LICENSES, license.id);
    expect(updated).toMatchObject({ status: 'active', stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1' });

    const second = await handleRequest(await webhookRequest(env, event), env);
    expect(second.status).toBe(200);
    expect(((await second.json()) as { duplicate: boolean }).duplicate).toBe(true);
  });

  it('syncs subscription updates (plan, status, period end)', async () => {
    const env = makeEnv();
    const { licenseId } = await seedLicense(env);
    await activateLicense(env.LICENSES, licenseId, { stripeCustomerId: 'cus_42' });
    const periodEnd = 1_893_456_000;
    const event = {
      id: 'evt_sub_updated',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_42',
          customer: 'cus_42',
          status: 'active',
          current_period_end: periodEnd,
          metadata: { licenseId },
          items: { data: [{ price: { id: 'price_team' } }] },
        },
      },
    };
    expect((await handleRequest(await webhookRequest(env, event), env)).status).toBe(200);
    const updated = await getLicenseById(env.LICENSES, licenseId);
    expect(updated?.plan).toBe('team');
    expect(updated?.currentPeriodEnd).toBe(new Date(periodEnd * 1000).toISOString());
  });

  it('cancels on subscription.deleted', async () => {
    const env = makeEnv();
    const { licenseId } = await seedLicense(env);
    const event = {
      id: 'evt_sub_deleted',
      type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_1', customer: 'cus_1', metadata: { licenseId }, status: 'canceled' } },
    };
    await handleRequest(await webhookRequest(env, event), env);
    expect((await getLicenseById(env.LICENSES, licenseId))?.status).toBe('canceled');
  });

  it('marks past_due on invoice.payment_failed via the customer mapping', async () => {
    const env = makeEnv();
    const { licenseId } = await seedLicense(env);
    await activateLicense(env.LICENSES, licenseId, { stripeCustomerId: 'cus_pay' });
    const event = {
      id: 'evt_invoice_failed',
      type: 'invoice.payment_failed',
      data: { object: { id: 'in_1', customer: 'cus_pay', metadata: {} } },
    };
    await handleRequest(await webhookRequest(env, event), env);
    expect((await getLicenseById(env.LICENSES, licenseId))?.status).toBe('past_due');
  });

  it('acknowledges unknown event types without side effects', async () => {
    const env = makeEnv();
    const event = { id: 'evt_unknown', type: 'customer.created', data: { object: { id: 'cus_x' } } };
    const response = await handleRequest(await webhookRequest(env, event), env);
    expect(response.status).toBe(200);
    expect(await env.LICENSES.get('event:evt_unknown')).toBe('1');
  });

  it('rejects malformed event shapes', async () => {
    const env = makeEnv();
    const event = { id: 'evt_bad', type: 'checkout.session.completed', data: 'not-an-object' };
    expect((await handleRequest(await webhookRequest(env, event), env)).status).toBe(400);
  });
});
