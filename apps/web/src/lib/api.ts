const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? '/api';

export type Plan = 'pro' | 'team';
export type Interval = 'month' | 'year';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

interface ErrorEnvelope {
  error?: { code?: string; message?: string };
}

async function apiFetch<T>(path: string, init: RequestInit = {}, apiKey?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set('content-type', 'application/json');
  if (apiKey) headers.set('authorization', `Bearer ${apiKey}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiRequestError(0, 'NETWORK', 'Could not reach the MigraSafe API. Check your connection or API base URL.');
  }
  const data = (await response.json().catch(() => null)) as (T & ErrorEnvelope) | null;
  if (!response.ok) {
    throw new ApiRequestError(
      response.status,
      data?.error?.code ?? 'REQUEST_FAILED',
      data?.error?.message ?? `Request failed (${response.status}).`,
    );
  }
  return data as T;
}

export interface CheckoutResponse {
  url: string;
  sessionId: string;
}

export interface LicenseInfo {
  plan: Plan;
  status: string;
  keyPrefix: string;
  createdAt: string;
  currentPeriodEnd: string | null;
  usage: { used: number; limit: number; resetsAt: string };
  features: { ciApi: boolean; policyOverrides: boolean; maxApiKeys: number };
}

export interface ClaimResponse {
  licenseKey: string;
  plan: Plan;
  keyPrefix: string;
  message: string;
}

export function createCheckout(plan: Plan, interval: Interval): Promise<CheckoutResponse> {
  return apiFetch<CheckoutResponse>('/checkout', {
    method: 'POST',
    body: JSON.stringify({ plan, interval }),
  });
}

export function getLicense(apiKey: string): Promise<{ license: LicenseInfo }> {
  return apiFetch<{ license: LicenseInfo }>('/license', {}, apiKey);
}

export function rotateLicense(apiKey: string): Promise<{ licenseKey: string; keyPrefix: string; message: string }> {
  return apiFetch('/license/rotate', { method: 'POST' }, apiKey);
}

export function claimLicense(sessionId: string): Promise<ClaimResponse> {
  return apiFetch<ClaimResponse>('/license/claim', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  });
}

export function createPortal(apiKey: string): Promise<{ url: string }> {
  return apiFetch<{ url: string }>('/checkout/portal', { method: 'POST' }, apiKey);
}
