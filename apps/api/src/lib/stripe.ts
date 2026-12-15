import type { Env } from '../types.js';
import { constantTimeEqual, hmacSha256Hex } from './crypto.js';
import { ApiError, requireEnv } from './http.js';

/**
 * Minimal Stripe REST client. We intentionally avoid the SDK: the Worker only
 * needs three endpoints and WebCrypto handles webhook signatures.
 */

export interface StripeCheckoutSession {
  id: string;
  url?: string | null;
  status?: string;
  payment_status?: string;
  customer?: string | null;
  subscription?: string | null;
  metadata?: Record<string, string>;
}

export interface StripePortalSession {
  id: string;
  url: string;
}

export interface StripeSubscription {
  id: string;
  status: string;
  customer: string;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items?: { data?: Array<{ price?: { id?: string } }> };
}

export interface StripeEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

export interface ParsedSignature {
  timestamp: number;
  signatures: string[];
}

export function parseSignatureHeader(header: string): ParsedSignature | null {
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === 't') timestamp = Number(value);
    if (key === 'v1' && value) signatures.push(value);
  }
  if (!timestamp || !Number.isFinite(timestamp) || signatures.length === 0) return null;
  return { timestamp, signatures };
}

/** Verify a Stripe-Signature header with a replay window. */
export async function verifyStripeSignature(
  payload: string,
  header: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): Promise<boolean> {
  const parsed = parseSignatureHeader(header);
  if (!parsed) return false;
  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) return false;
  const expected = await hmacSha256Hex(secret, `${parsed.timestamp}.${payload}`);
  return parsed.signatures.some((signature) => constantTimeEqual(signature.toLowerCase(), expected));
}

function appendParams(out: URLSearchParams, prefix: string, value: unknown): void {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => appendParams(out, `${prefix}[${index}]`, item));
    return;
  }
  if (typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      appendParams(out, prefix ? `${prefix}[${key}]` : key, item);
    }
    return;
  }
  out.append(prefix, String(value));
}

export function encodeStripeParams(params: Record<string, unknown>): string {
  const out = new URLSearchParams();
  appendParams(out, '', params);
  return out.toString();
}

export async function stripeRequest<T>(
  env: Env,
  method: 'GET' | 'POST',
  path: string,
  params?: Record<string, unknown>,
): Promise<T> {
  const secret = requireEnv(env.STRIPE_SECRET_KEY, 'STRIPE_SECRET_KEY');
  const body = params ? encodeStripeParams(params) : undefined;
  let response: Response;
  try {
    response = await fetch(`https://api.stripe.com/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${secret}`,
        ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body,
    });
  } catch {
    throw new ApiError(502, 'UPSTREAM_ERROR', 'Could not reach Stripe.');
  }
  if (!response.ok) {
    let message = 'Stripe rejected the request.';
    try {
      const data = (await response.json()) as { error?: { message?: string } };
      if (data.error?.message) message = data.error.message;
    } catch {
      // keep generic message
    }
    throw new ApiError(502, 'UPSTREAM_ERROR', message);
  }
  return (await response.json()) as T;
}
