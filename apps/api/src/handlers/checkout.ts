import type { Env, Interval, Plan } from '../types.js';
import { authenticate } from './auth.js';
import {
  ApiError,
  allowedMethods,
  isRecord,
  json,
  readJson,
  requireEnv,
} from '../lib/http.js';
import {
  checkRateLimit,
  createLicense,
  createPendingClaim,
  getLicenseById,
} from '../lib/licenses.js';
import { isInterval, isPlan, priceIdFor } from '../lib/plans.js';
import { stripeRequest } from '../lib/stripe.js';
import type { StripeCheckoutSession, StripePortalSession } from '../lib/stripe.js';

/** POST /api/checkout  { plan: "pro"|"team", interval?: "month"|"year" } */
export async function handleCheckout(request: Request, env: Env): Promise<Response> {
  allowedMethods(request, ['POST']);
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!(await checkRateLimit(env.RATE_LIMIT, `checkout:${ip}`, 10, 600))) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many checkout attempts. Try again in a few minutes.');
  }

  const body = await readJson(request, 4096);
  if (!isRecord(body)) throw new ApiError(400, 'BAD_REQUEST', 'Body must be a JSON object.');
  if (!isPlan(body.plan)) throw new ApiError(400, 'BAD_REQUEST', 'plan must be pro or team.');
  const plan: Plan = body.plan;
  const interval: Interval = body.interval === undefined ? 'month' : isInterval(body.interval) ? body.interval : 'month';
  if (body.interval !== undefined && !isInterval(body.interval)) {
    throw new ApiError(400, 'BAD_REQUEST', 'interval must be month or year.');
  }

  const priceId = priceIdFor(env, plan, interval);
  if (!priceId) {
    throw new ApiError(503, 'CONFIGURATION', `Stripe price for ${plan}/${interval} is not configured.`);
  }
  const appUrl = requireEnv(env.APP_URL, 'APP_URL').replace(/\/$/, '');

  const { license, key } = await createLicense(env.LICENSES, plan);
  await createPendingClaim(env.LICENSES, license.id, plan, key);

  let session: StripeCheckoutSession;
  try {
    session = await stripeRequest<StripeCheckoutSession>(env, 'POST', '/checkout/sessions', {
      mode: 'subscription',
      success_url: `${appUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/pricing?canceled=1`,
      allow_promotion_codes: true,
      client_reference_id: license.id,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: { licenseId: license.id, plan },
      subscription_data: { metadata: { licenseId: license.id, plan } },
    });
  } catch (error) {
    await env.LICENSES.delete(`license:id:${license.id}`);
    await env.LICENSES.delete(`license:hash:${license.keyHash}`);
    await env.LICENSES.delete(`pending:${license.id}`);
    throw error;
  }

  if (!session.url) {
    throw new ApiError(502, 'UPSTREAM_ERROR', 'Stripe did not return a checkout URL.');
  }
  return json({ url: session.url, sessionId: session.id });
}

/** POST /api/checkout/portal */
export async function handlePortal(request: Request, env: Env): Promise<Response> {
  allowedMethods(request, ['POST']);
  const license = await authenticate(request, env);
  if (!license.stripeCustomerId) {
    throw new ApiError(400, 'NO_CUSTOMER', 'This license has no Stripe customer yet. Complete checkout first.');
  }
  const appUrl = requireEnv(env.APP_URL, 'APP_URL').replace(/\/$/, '');
  const portal = await stripeRequest<StripePortalSession>(env, 'POST', '/billing_portal/sessions', {
    customer: license.stripeCustomerId,
    return_url: `${appUrl}/account`,
  });
  return json({ url: portal.url });
}

/** Used by tests and webhooks to detect a deleted license. */
export async function licenseExists(env: Env, id: string): Promise<boolean> {
  return Boolean(await getLicenseById(env.LICENSES, id));
}
