import type { Env } from '../types.js';
import { authenticate } from './auth.js';
import { ApiError, allowedMethods, isRecord, json, readJson, requireEnv } from '../lib/http.js';
import {
  activateLicense,
  getLicenseById,
  getPendingClaim,
  markPendingClaimed,
  quotaResetAt,
  readUsage,
  rotateLicenseKey,
} from '../lib/licenses.js';
import { PLAN_LIMITS } from '../lib/plans.js';
import { stripeRequest } from '../lib/stripe.js';
import type { StripeCheckoutSession } from '../lib/stripe.js';

function licenseSummary(license: Awaited<ReturnType<typeof authenticate>>, used: number) {
  return {
    plan: license.plan,
    status: license.status,
    keyPrefix: license.keyPrefix,
    createdAt: license.createdAt,
    currentPeriodEnd: license.currentPeriodEnd ?? null,
    usage: {
      used,
      limit: PLAN_LIMITS[license.plan],
      resetsAt: quotaResetAt().toISOString(),
    },
    features: {
      ciApi: true,
      policyOverrides: true,
      maxApiKeys: license.plan === 'team' ? 5 : 1,
    },
  };
}

/** GET /api/license */
export async function handleLicense(request: Request, env: Env): Promise<Response> {
  allowedMethods(request, ['GET']);
  const license = await authenticate(request, env);
  const used = await readUsage(env.LICENSES, license.id);
  return json({ license: licenseSummary(license, used) });
}

/** POST /api/license/rotate */
export async function handleRotate(request: Request, env: Env): Promise<Response> {
  allowedMethods(request, ['POST']);
  const license = await authenticate(request, env);
  const rotated = await rotateLicenseKey(env.LICENSES, license);
  return json({
    licenseKey: rotated.key,
    keyPrefix: rotated.license.keyPrefix,
    message: 'Save this key now. The previous key no longer works.',
  });
}

/** POST /api/license/claim  { sessionId } */
export async function handleClaim(request: Request, env: Env): Promise<Response> {
  allowedMethods(request, ['POST']);
  const body = await readJson(request, 4096);
  if (!isRecord(body) || typeof body.sessionId !== 'string' || !/^cs_[A-Za-z0-9_]{5,200}$/.test(body.sessionId)) {
    throw new ApiError(400, 'BAD_REQUEST', 'sessionId must be a Stripe checkout session id.');
  }
  requireEnv(env.STRIPE_SECRET_KEY, 'STRIPE_SECRET_KEY');

  const session = await stripeRequest<StripeCheckoutSession>(
    env,
    'GET',
    `/checkout/sessions/${encodeURIComponent(body.sessionId)}`,
  );
  const licenseId = session.metadata?.licenseId;
  if (!licenseId) throw new ApiError(404, 'NOT_FOUND', 'This checkout session has no license attached.');

  const pending = await getPendingClaim(env.LICENSES, licenseId);
  const license = await getLicenseById(env.LICENSES, licenseId);
  if (!pending || !license) {
    throw new ApiError(410, 'GONE', 'This license claim has expired. Use your saved API key or contact support.');
  }

  const paid =
    session.status === 'complete' &&
    (session.payment_status === 'paid' || session.payment_status === 'no_payment_required');
  if (!paid) {
    throw new ApiError(402, 'PAYMENT_REQUIRED', 'This checkout is not paid yet.');
  }

  await activateLicense(env.LICENSES, licenseId, {
    status: 'active',
    plan: pending.plan,
    stripeCustomerId: typeof session.customer === 'string' ? session.customer : license.stripeCustomerId,
    stripeSubscriptionId:
      typeof session.subscription === 'string' ? session.subscription : license.stripeSubscriptionId,
  });
  await markPendingClaimed(env.LICENSES, pending);

  return json({
    licenseKey: pending.rawKey,
    plan: pending.plan,
    keyPrefix: `${pending.rawKey.slice(0, 12)}...`,
    message: 'Save this API key now. It is shown only from this claim page.',
  });
}
