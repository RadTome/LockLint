import { describe, expect, it } from 'vitest';
import { encodeStripeParams, parseSignatureHeader, verifyStripeSignature } from '../src/lib/stripe.js';
import { hmacSha256Hex } from '../src/lib/crypto.js';

const SECRET = 'whsec_test_secret';
const PAYLOAD = '{"id":"evt_1","type":"checkout.session.completed"}';

async function headerFor(timestamp: number, secret = SECRET): Promise<string> {
  return `t=${timestamp},v1=${await hmacSha256Hex(secret, `${timestamp}.${PAYLOAD}`)}`;
}

describe('Stripe signature verification', () => {
  it('parses timestamp and multiple v1 signatures', () => {
    expect(parseSignatureHeader('t=123,v1=abc,v1=def')).toEqual({ timestamp: 123, signatures: ['abc', 'def'] });
    expect(parseSignatureHeader('v1=abc')).toBeNull();
    expect(parseSignatureHeader('t=not-a-number,v1=abc')).toBeNull();
    expect(parseSignatureHeader('')).toBeNull();
  });

  it('accepts a valid signature', async () => {
    const now = 1_800_000_000;
    expect(await verifyStripeSignature(PAYLOAD, await headerFor(now), SECRET, now)).toBe(true);
  });

  it('rejects a tampered payload', async () => {
    const now = 1_800_000_000;
    const header = await headerFor(now);
    expect(await verifyStripeSignature(`${PAYLOAD} `, header, SECRET, now)).toBe(false);
  });

  it('rejects the wrong secret', async () => {
    const now = 1_800_000_000;
    expect(await verifyStripeSignature(PAYLOAD, await headerFor(now, 'wrong'), SECRET, now)).toBe(false);
  });

  it('rejects timestamps outside the tolerance window', async () => {
    const now = 1_800_000_000;
    const old = now - 301;
    expect(await verifyStripeSignature(PAYLOAD, await headerFor(old), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(PAYLOAD, await headerFor(now - 300), SECRET, now)).toBe(true);
  });

  it('rejects malformed headers', async () => {
    expect(await verifyStripeSignature(PAYLOAD, 'v1=deadbeef', SECRET, 1)).toBe(false);
    expect(await verifyStripeSignature(PAYLOAD, 't=1', SECRET, 1)).toBe(false);
  });
});

describe('Stripe parameter encoding', () => {
  it('encodes nested objects and arrays', () => {
    const encoded = encodeStripeParams({
      mode: 'subscription',
      metadata: { licenseId: 'lic_1' },
      line_items: [{ price: 'price_1', quantity: 1 }],
      skip: undefined,
    });
    const params = new URLSearchParams(encoded);
    expect(params.get('mode')).toBe('subscription');
    expect(params.get('metadata[licenseId]')).toBe('lic_1');
    expect(params.get('line_items[0][price]')).toBe('price_1');
    expect(params.get('line_items[0][quantity]')).toBe('1');
    expect(params.get('skip')).toBeNull();
  });
});
