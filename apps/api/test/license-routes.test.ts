import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/router.js';
import { apiRequest, makeEnv, seedLicense } from './helpers.js';

const auth = (key: string) => ({ authorization: `Bearer ${key}` });

describe('license routes', () => {
  it('returns plan, usage and features for a valid key', async () => {
    const env = makeEnv();
    const { key } = await seedLicense(env, 'team');
    const response = await handleRequest(apiRequest('/api/license', { headers: auth(key) }), env);
    expect(response.status).toBe(200);
    const data = (await response.json()) as {
      license: { plan: string; status: string; usage: { used: number; limit: number }; features: { maxApiKeys: number } };
    };
    expect(data.license.plan).toBe('team');
    expect(data.license.status).toBe('active');
    expect(data.license.usage).toMatchObject({ used: 0, limit: 50000 });
    expect(data.license.features.maxApiKeys).toBe(5);
  });

  it('requires a key', async () => {
    const response = await handleRequest(apiRequest('/api/license'), makeEnv());
    expect(response.status).toBe(401);
  });

  it('rotates a key and invalidates the old one', async () => {
    const env = makeEnv();
    const { key } = await seedLicense(env);
    const rotate = await handleRequest(apiRequest('/api/license/rotate', { method: 'POST', headers: auth(key) }), env);
    expect(rotate.status).toBe(200);
    const data = (await rotate.json()) as { licenseKey: string; keyPrefix: string };
    expect(data.licenseKey).toMatch(/^msafe_/);
    expect(data.licenseKey).not.toBe(key);

    expect((await handleRequest(apiRequest('/api/license', { headers: auth(key) }), env)).status).toBe(401);
    const withNew = await handleRequest(apiRequest('/api/license', { headers: auth(data.licenseKey) }), env);
    expect(withNew.status).toBe(200);
    expect(((await withNew.json()) as { license: { keyPrefix: string } }).license.keyPrefix).toBe(data.keyPrefix);
  });

  it('rejects a canceled license', async () => {
    const env = makeEnv();
    const { licenseId, key } = await seedLicense(env);
    const { activateLicense } = await import('../src/lib/licenses.js');
    await activateLicense(env.LICENSES, licenseId, { status: 'canceled' });
    expect((await handleRequest(apiRequest('/api/license', { headers: auth(key) }), env)).status).toBe(402);
  });
});
