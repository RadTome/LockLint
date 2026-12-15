import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/router.js';
import { apiRequest, makeEnv } from './helpers.js';

describe('router', () => {
  it('serves health', async () => {
    const response = await handleRequest(apiRequest('/api/health'), makeEnv());
    expect(response.status).toBe(200);
    const data = (await response.json()) as { ok: boolean; engineVersion: string };
    expect(data.ok).toBe(true);
    expect(data.engineVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const response = await handleRequest(apiRequest('/api/nope'), makeEnv());
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
  });

  it('returns 405 with an Allow header', async () => {
    const response = await handleRequest(apiRequest('/api/health', { method: 'POST' }), makeEnv());
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toContain('GET');
  });

  it('handles CORS preflight for the configured origin', async () => {
    const response = await handleRequest(
      apiRequest('/api/scan', { method: 'OPTIONS', headers: { origin: 'https://migrasafe.dev' } }),
      makeEnv(),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('https://migrasafe.dev');
    expect(response.headers.get('access-control-allow-headers')).toContain('Authorization');
  });

  it('does not reflect unknown origins', async () => {
    const response = await handleRequest(
      apiRequest('/api/health', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }),
      makeEnv(),
    );
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('sets security headers on JSON responses', async () => {
    const response = await handleRequest(apiRequest('/api/health'), makeEnv());
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('falls back to static assets for non-API routes', async () => {
    const env = makeEnv({
      ASSETS: {
        fetch: async () => new Response('<html>app</html>', { headers: { 'content-type': 'text/html' } }),
      },
    });
    const response = await handleRequest(apiRequest('/analyzer'), env);
    expect(await response.text()).toContain('app');
  });

  it('returns plain 404 without an asset binding', async () => {
    const response = await handleRequest(apiRequest('/analyzer'), makeEnv());
    expect(response.status).toBe(404);
  });
});
