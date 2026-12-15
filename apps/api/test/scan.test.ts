import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/router.js';
import { activateLicense, createLicense, getLicenseById, monthKey } from '../src/lib/licenses.js';
import { apiRequest, jsonRequest, makeEnv, seedLicense } from './helpers.js';

async function scan(env: ReturnType<typeof makeEnv>, key: string, sql = 'ALTER TABLE users ADD COLUMN plan text NOT NULL;') {
  return handleRequest(
    jsonRequest('/api/scan', { sql }, { headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' } }),
    env,
  );
}

describe('POST /api/scan', () => {
  it('requires an API key', async () => {
    const env = makeEnv();
    const response = await handleRequest(jsonRequest('/api/scan', { sql: 'SELECT 1;' }), env);
    expect(response.status).toBe(401);
    const data = (await response.json()) as { error: { code: string } };
    expect(data.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects an invalid key', async () => {
    const env = makeEnv();
    const response = await scan(env, 'msafe_not_a_real_key_but_long_enough');
    expect(response.status).toBe(401);
  });

  it('rejects a pending subscription with 402', async () => {
    const env = makeEnv();
    const { license, key } = await createLicense(env.LICENSES, 'pro');
    expect(license.status).toBe('pending');
    const response = await scan(env, key);
    expect(response.status).toBe(402);
  });

  it('rejects a canceled subscription', async () => {
    const env = makeEnv();
    const { licenseId, key } = await seedLicense(env);
    await activateLicense(env.LICENSES, licenseId, { status: 'canceled' });
    expect((await scan(env, key)).status).toBe(402);
  });

  it('allows past_due subscriptions (grace)', async () => {
    const env = makeEnv();
    const { key } = await seedLicense(env, 'pro', 'past_due');
    expect((await scan(env, key)).status).toBe(200);
  });

  it('analyzes SQL, consumes quota and returns rate headers', async () => {
    const env = makeEnv();
    const { licenseId, key } = await seedLicense(env);
    const response = await scan(env, key);
    expect(response.status).toBe(200);
    expect(response.headers.get('x-ratelimit-limit')).toBe('5000');
    expect(response.headers.get('x-ratelimit-remaining')).toBe('4999');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const data = (await response.json()) as {
      findings: Array<{ ruleId: string }>;
      summary: { passesPolicy: boolean };
      meta: { scansUsed: number; plan: string };
    };
    expect(data.findings.map((f) => f.ruleId)).toContain('MS001');
    expect(data.summary.passesPolicy).toBe(false);
    expect(data.meta).toMatchObject({ scansUsed: 1, plan: 'pro' });
    const usage = await env.LICENSES.get(`usage:${licenseId}:${monthKey()}`);
    expect(JSON.parse(usage!)).toEqual({ scans: 1 });
  });

  it('does not persist customer SQL', async () => {
    const env = makeEnv();
    const { key } = await seedLicense(env);
    await scan(env, key, 'ALTER TABLE secret_table ADD COLUMN secret_col text NOT NULL;');
    const stored = await Promise.all((env.LICENSES as unknown as { keys(): string[] }).keys().map((k) => env.LICENSES.get(k)));
    expect(stored.join('\n')).not.toContain('secret_table');
  });

  it('enforces the monthly quota', async () => {
    const env = makeEnv();
    const { licenseId, key } = await seedLicense(env);
    await env.LICENSES.put(`usage:${licenseId}:${monthKey()}`, JSON.stringify({ scans: 5000 }));
    const response = await scan(env, key);
    expect(response.status).toBe(429);
    const data = (await response.json()) as { error: { code: string } };
    expect(data.error.code).toBe('QUOTA_EXCEEDED');
    expect(response.headers.get('x-ratelimit-remaining')).toBe('0');
  });

  it('validates the request body', async () => {
    const env = makeEnv();
    const { key } = await seedLicense(env);
    const auth = { authorization: `Bearer ${key}` };

    expect((await handleRequest(jsonRequest('/api/scan', {}, { headers: auth }), env)).status).toBe(400);
    expect((await handleRequest(apiRequest('/api/scan', { method: 'POST', headers: { ...auth, 'content-type': 'text/plain' }, body: 'x' }), env)).status).toBe(415);
    expect((await handleRequest(apiRequest('/api/scan', { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{' }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/scan', { sql: '   ' }, { headers: auth }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/scan', { sql: 'SELECT 1;', options: { postgresVersion: 99 } }, { headers: auth }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/scan', { sql: 'SELECT 1;', options: { tableSizeHint: 'massive' } }, { headers: auth }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/scan', { sql: 'SELECT 1;', options: { policy: { rules: { MS999: 'off' } } } }, { headers: auth }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/scan', { sql: 'SELECT 1;', options: { policy: { failOn: 'sometimes' } } }, { headers: auth }), env)).status).toBe(400);
    expect((await handleRequest(jsonRequest('/api/scan', { sql: 'SELECT 1;', options: { includeInfo: 'yes' } }, { headers: auth }), env)).status).toBe(400);
  });

  it('rejects oversized SQL', async () => {
    const env = makeEnv();
    const { key } = await seedLicense(env);
    const response = await scan(env, key, `SELECT '${'x'.repeat(101 * 1024)}';`);
    expect(response.status).toBe(413);
  });

  it('applies policy overrides from the request', async () => {
    const env = makeEnv();
    const { key } = await seedLicense(env);
    const response = await handleRequest(
      jsonRequest(
        '/api/scan',
        { sql: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;', options: { policy: { rules: { MS001: 'warn', MS019: 'off' } } } },
        { headers: { authorization: `Bearer ${key}` } },
      ),
      env,
    );
    const data = (await response.json()) as { summary: { passesPolicy: boolean } };
    expect(data.summary.passesPolicy).toBe(true);
  });

  it('keeps license state intact after a scan', async () => {
    const env = makeEnv();
    const { licenseId, key } = await seedLicense(env);
    await scan(env, key);
    expect((await getLicenseById(env.LICENSES, licenseId))?.status).toBe('active');
  });
});
