import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, claimLicense, createCheckout, getLicense } from '../src/lib/api';

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockFetch(data: unknown, status = 200) {
  const mock = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  })) as unknown as typeof fetch;
  vi.stubGlobal('fetch', mock);
  return mock;
}

describe('API client', () => {
  it('posts checkout plan and interval', async () => {
    const mock = mockFetch({ url: 'https://checkout.stripe.com/x', sessionId: 'cs_1' });
    const result = await createCheckout('team', 'year');
    expect(result.sessionId).toBe('cs_1');
    const [url, init] = vi.mocked(mock).mock.calls[0]!;
    expect(String(url)).toBe('/api/checkout');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ plan: 'team', interval: 'year' });
  });

  it('sends the bearer token on authenticated calls', async () => {
    const mock = mockFetch({ license: { plan: 'pro' } });
    await getLicense('msafe_abc');
    const [, init] = vi.mocked(mock).mock.calls[0]!;
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer msafe_abc');
  });

  it('claims a checkout session', async () => {
    const mock = mockFetch({ licenseKey: 'msafe_new', plan: 'pro', keyPrefix: 'msafe_new...', message: 'ok' });
    expect((await claimLicense('cs_test_1')).licenseKey).toBe('msafe_new');
    expect(JSON.parse(String(vi.mocked(mock).mock.calls[0]?.[1]?.body))).toEqual({ sessionId: 'cs_test_1' });
  });

  it('maps error envelopes to ApiRequestError', async () => {
    mockFetch({ error: { code: 'UNAUTHORIZED', message: 'Invalid API key.' } }, 401);
    await expect(getLicense('bad')).rejects.toMatchObject({
      name: 'ApiRequestError',
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Invalid API key.',
    });
  });

  it('maps network failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('failed'); }));
    await expect(getLicense('x')).rejects.toBeInstanceOf(ApiRequestError);
    await expect(getLicense('x')).rejects.toMatchObject({ code: 'NETWORK' });
  });
});
