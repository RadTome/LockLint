import type { KVLike, LicenseRecord, PendingClaim, Plan } from '../types.js';
import { randomToken, sha256Hex } from './crypto.js';

export const LICENSE_PREFIX = 'msafe_';
const KEY_BYTES = 24;
const CLAIM_TTL_SECONDS = 60 * 60 * 24;

export function generateLicenseKey(): string {
  return `${LICENSE_PREFIX}${randomToken(KEY_BYTES)}`;
}

export function keyPrefix(key: string): string {
  return `${key.slice(0, 12)}...`;
}

async function saveLicense(kv: KVLike, license: LicenseRecord): Promise<void> {
  const raw = JSON.stringify(license);
  await kv.put(`license:hash:${license.keyHash}`, raw);
  await kv.put(`license:id:${license.id}`, raw);
  if (license.stripeCustomerId) {
    await kv.put(`license:customer:${license.stripeCustomerId}`, license.id);
  }
}

export async function createLicense(kv: KVLike, plan: Plan): Promise<{ license: LicenseRecord; key: string }> {
  const key = generateLicenseKey();
  const license: LicenseRecord = {
    id: `lic_${randomToken(9)}`,
    plan,
    status: 'pending',
    keyHash: await sha256Hex(key),
    keyPrefix: keyPrefix(key),
    createdAt: new Date().toISOString(),
  };
  await saveLicense(kv, license);
  return { license, key };
}

export async function getLicenseByKey(kv: KVLike, key: string): Promise<LicenseRecord | null> {
  if (!key.startsWith(LICENSE_PREFIX) || key.length < 30) return null;
  const hash = await sha256Hex(key);
  const raw = await kv.get(`license:hash:${hash}`);
  return raw ? (JSON.parse(raw) as LicenseRecord) : null;
}

export async function getLicenseById(kv: KVLike, id: string): Promise<LicenseRecord | null> {
  const raw = await kv.get(`license:id:${id}`);
  return raw ? (JSON.parse(raw) as LicenseRecord) : null;
}

export async function findLicenseByCustomer(kv: KVLike, customerId: string): Promise<LicenseRecord | null> {
  const id = await kv.get(`license:customer:${customerId}`);
  return id ? getLicenseById(kv, id) : null;
}

export async function activateLicense(
  kv: KVLike,
  id: string,
  updates: Partial<Omit<LicenseRecord, 'id' | 'keyHash'>>,
): Promise<LicenseRecord | null> {
  const license = await getLicenseById(kv, id);
  if (!license) return null;
  const next: LicenseRecord = { ...license, ...updates, status: updates.status ?? 'active' };
  await saveLicense(kv, next);
  return next;
}

export async function rotateLicenseKey(
  kv: KVLike,
  license: LicenseRecord,
): Promise<{ license: LicenseRecord; key: string }> {
  const key = generateLicenseKey();
  await kv.delete(`license:hash:${license.keyHash}`);
  const next: LicenseRecord = {
    ...license,
    keyHash: await sha256Hex(key),
    keyPrefix: keyPrefix(key),
  };
  await saveLicense(kv, next);
  return { license: next, key };
}

export async function createPendingClaim(
  kv: KVLike,
  licenseId: string,
  plan: Plan,
  rawKey: string,
): Promise<PendingClaim> {
  const pending: PendingClaim = {
    licenseId,
    plan,
    rawKey,
    createdAt: new Date().toISOString(),
  };
  await kv.put(`pending:${licenseId}`, JSON.stringify(pending), { expirationTtl: CLAIM_TTL_SECONDS });
  return pending;
}

export async function getPendingClaim(kv: KVLike, licenseId: string): Promise<PendingClaim | null> {
  const raw = await kv.get(`pending:${licenseId}`);
  return raw ? (JSON.parse(raw) as PendingClaim) : null;
}

export async function markPendingClaimed(kv: KVLike, pending: PendingClaim): Promise<void> {
  const next: PendingClaim = { ...pending, claimedAt: pending.claimedAt ?? new Date().toISOString() };
  await kv.put(`pending:${pending.licenseId}`, JSON.stringify(next), { expirationTtl: CLAIM_TTL_SECONDS });
}

export function monthKey(date: Date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function quotaResetAt(date: Date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
}

export async function readUsage(kv: KVLike, licenseId: string, date: Date = new Date()): Promise<number> {
  const raw = await kv.get(`usage:${licenseId}:${monthKey(date)}`);
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw) as { scans?: number };
    return Number.isFinite(parsed.scans) ? Math.max(0, parsed.scans ?? 0) : 0;
  } catch {
    return 0;
  }
}

export async function incrementUsage(kv: KVLike, licenseId: string, date: Date = new Date()): Promise<number> {
  const current = await readUsage(kv, licenseId, date);
  const next = current + 1;
  await kv.put(`usage:${licenseId}:${monthKey(date)}`, JSON.stringify({ scans: next }), {
    expirationTtl: 60 * 60 * 24 * 62,
  });
  return next;
}

/** Best-effort fixed-window rate limit. KV is not atomic; this deters abuse. */
export async function checkRateLimit(
  kv: KVLike | undefined,
  bucket: string,
  limit: number,
  windowSeconds: number,
  now: number = Date.now(),
): Promise<boolean> {
  if (!kv) return true;
  const window = Math.floor(now / 1000 / windowSeconds);
  const key = `ratelimit:${bucket}:${window}`;
  const raw = await kv.get(key);
  const count = raw ? Number(raw) || 0 : 0;
  if (count >= limit) return false;
  await kv.put(key, String(count + 1), { expirationTtl: windowSeconds * 2 });
  return true;
}
