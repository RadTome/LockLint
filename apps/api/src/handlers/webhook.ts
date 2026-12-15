import type { Env, LicenseStatus, Plan } from '../types.js';
import { ApiError, allowedMethods, isRecord, json, requireEnv } from '../lib/http.js';
import {
  activateLicense,
  findLicenseByCustomer,
  getLicenseById,
} from '../lib/licenses.js';
import { isPlan, planFromPriceId } from '../lib/plans.js';
import { verifyStripeSignature } from '../lib/stripe.js';
import type { StripeEvent } from '../lib/stripe.js';

const MAX_WEBHOOK_BYTES = 512 * 1024;

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

function metadataOf(object: Record<string, unknown>): Record<string, unknown> {
  return record(object.metadata) ?? {};
}

function subscriptionStatus(value: unknown): LicenseStatus {
  switch (value) {
    case 'active':
    case 'trialing':
      return 'active';
    case 'past_due':
    case 'unpaid':
      return 'past_due';
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled';
    default:
      return 'active';
  }
}

function subscriptionPriceId(object: Record<string, unknown>): string | undefined {
  const items = record(object.items);
  const data = items?.data;
  if (!Array.isArray(data)) return undefined;
  const first = record(data[0]);
  return str(record(first?.price)?.id);
}

async function licenseIdForObject(env: Env, object: Record<string, unknown>): Promise<string | undefined> {
  const fromMetadata = str(metadataOf(object).licenseId);
  if (fromMetadata) return fromMetadata;
  const customer = str(object.customer);
  if (customer) {
    const license = await findLicenseByCustomer(env.LICENSES, customer);
    if (license) return license.id;
  }
  return undefined;
}

async function handleEvent(env: Env, event: StripeEvent): Promise<void> {
  const object = event.data.object;

  switch (event.type) {
    case 'checkout.session.completed': {
      const licenseId = str(metadataOf(object).licenseId);
      if (!licenseId) return;
      const existing = await getLicenseById(env.LICENSES, licenseId);
      if (!existing) return;
      const metadataPlan = metadataOf(object).plan;
      const plan: Plan = isPlan(metadataPlan) ? metadataPlan : existing.plan;
      await activateLicense(env.LICENSES, licenseId, {
        status: 'active',
        plan,
        stripeCustomerId: str(object.customer) ?? existing.stripeCustomerId,
        stripeSubscriptionId: str(object.subscription) ?? existing.stripeSubscriptionId,
      });
      return;
    }
    case 'customer.subscription.updated': {
      const licenseId = await licenseIdForObject(env, object);
      if (!licenseId) return;
      const existing = await getLicenseById(env.LICENSES, licenseId);
      if (!existing) return;
      const metadataPlan = metadataOf(object).plan;
      const plan = isPlan(metadataPlan) ? metadataPlan : (planFromPriceId(env, subscriptionPriceId(object)) ?? existing.plan);
      const periodEnd = typeof object.current_period_end === 'number' ? object.current_period_end : undefined;
      await activateLicense(env.LICENSES, licenseId, {
        status: subscriptionStatus(object.status),
        plan,
        stripeCustomerId: str(object.customer) ?? existing.stripeCustomerId,
        stripeSubscriptionId: str(object.id) ?? existing.stripeSubscriptionId,
        currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000).toISOString() : existing.currentPeriodEnd,
      });
      return;
    }
    case 'customer.subscription.deleted': {
      const licenseId = await licenseIdForObject(env, object);
      if (!licenseId) return;
      const existing = await getLicenseById(env.LICENSES, licenseId);
      if (!existing) return;
      await activateLicense(env.LICENSES, licenseId, {
        status: 'canceled',
        stripeCustomerId: str(object.customer) ?? existing.stripeCustomerId,
      });
      return;
    }
    case 'invoice.payment_failed': {
      const licenseId = await licenseIdForObject(env, object);
      if (!licenseId) return;
      await activateLicense(env.LICENSES, licenseId, { status: 'past_due' });
      return;
    }
    default:
      return;
  }
}

/**
 * POST /api/stripe/webhook
 * Raw body + Stripe-Signature HMAC verification, replay window, event idempotency.
 */
export async function handleWebhook(request: Request, env: Env): Promise<Response> {
  allowedMethods(request, ['POST']);
  const secret = requireEnv(env.STRIPE_WEBHOOK_SECRET, 'STRIPE_WEBHOOK_SECRET');
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_WEBHOOK_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Webhook payload too large.');
  }
  const payload = await request.text();
  if (new TextEncoder().encode(payload).length > MAX_WEBHOOK_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Webhook payload too large.');
  }
  const signature = request.headers.get('stripe-signature');
  if (!signature) throw new ApiError(400, 'BAD_REQUEST', 'Missing Stripe-Signature header.');
  if (!(await verifyStripeSignature(payload, signature, secret))) {
    throw new ApiError(400, 'INVALID_SIGNATURE', 'Invalid or expired Stripe signature.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload) as unknown;
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', 'Webhook body must be valid JSON.');
  }
  if (!isRecord(parsed) || typeof parsed.id !== 'string' || typeof parsed.type !== 'string' || !isRecord(parsed.data)) {
    throw new ApiError(400, 'BAD_REQUEST', 'Malformed Stripe event.');
  }
  const event = parsed as unknown as StripeEvent;
  if (!isRecord(event.data.object)) throw new ApiError(400, 'BAD_REQUEST', 'Malformed Stripe event data.');

  if (await env.LICENSES.get(`event:${event.id}`)) {
    return json({ received: true, duplicate: true });
  }

  await handleEvent(env, event);
  await env.LICENSES.put(`event:${event.id}`, '1', { expirationTtl: 60 * 60 * 24 * 30 });
  return json({ received: true, type: event.type });
}
