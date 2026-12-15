import { describe, expect, it } from 'vitest';
import {
  checkRateLimit,
  createLicense,
  getLicenseByKey,
  incrementUsage,
  monthKey,
  quotaResetAt,
  readUsage,
  rotateLicenseKey,
} from '../src/lib/licenses.js';
import { makeEnv, MemoryKV } from './helpers.js';

describe('license keys', () => {
  it('creates a key and finds the license by hash', async () => {
    const kv = new MemoryKV();
    const { license, key } = await createLicense(kv, 'pro');
    expect(key.startsWith('msafe_')).toBe(true);
    expect(license.status).toBe('pending');
    const found = await getLicenseByKey(kv, key);
    expect(found?.id).toBe(license.id);
    expect(JSON.stringify(found)).not.toContain(key);
  });

  it('rejects malformed keys', async () => {
    const kv = new MemoryKV();
    expect(await getLicenseByKey(kv, 'nope')).toBeNull();
    expect(await getLicenseByKey(kv, 'msafe_short')).toBeNull();
  });

  it('rotates the key and invalidates the old one', async () => {
    const kv = new MemoryKV();
    const { license, key } = await createLicense(kv, 'team');
    const rotated = await rotateLicenseKey(kv, license);
    expect(rotated.key).not.toBe(key);
    expect(await getLicenseByKey(kv, key)).toBeNull();
    expect((await getLicenseByKey(kv, rotated.key))?.id).toBe(license.id);
  });
});

describe('usage and quotas', () => {
  it('increments usage per month', async () => {
    const kv = new MemoryKV();
    const date = new Date(Date.UTC(2026, 11, 14));
    expect(await readUsage(kv, 'lic_1', date)).toBe(0);
    await incrementUsage(kv, 'lic_1', date);
    expect(await incrementUsage(kv, 'lic_1', date)).toBe(2);
    expect(monthKey(date)).toBe('2026-12');
    expect(await readUsage(kv, 'lic_1', new Date(Date.UTC(2027, 0, 1)))).toBe(0);
    expect(quotaResetAt(date).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('ignores corrupt usage records', async () => {
    const kv = new MemoryKV();
    await kv.put('usage:lic_1:2026-12', 'not-json');
    expect(await readUsage(kv, 'lic_1', new Date(Date.UTC(2026, 11, 1)))).toBe(0);
  });

  it('rate limits a fixed window', async () => {
    const kv = new MemoryKV();
    const now = 1_800_000_000_000;
    expect(await checkRateLimit(kv, 'checkout:ip', 2, 600, now)).toBe(true);
    expect(await checkRateLimit(kv, 'checkout:ip', 2, 600, now)).toBe(true);
    expect(await checkRateLimit(kv, 'checkout:ip', 2, 600, now)).toBe(false);
    expect(await checkRateLimit(kv, 'checkout:ip', 2, 600, now + 600_000)).toBe(true);
  });

  it('allows everything without a rate-limit KV', async () => {
    expect(await checkRateLimit(undefined, 'x', 1, 60)).toBe(true);
  });

  it('works with the env KV binding', async () => {
    const env = makeEnv();
    expect(await checkRateLimit(env.RATE_LIMIT, 'checkout:test', 1, 60)).toBe(true);
    expect(await checkRateLimit(env.RATE_LIMIT, 'checkout:test', 1, 60)).toBe(false);
  });
});
