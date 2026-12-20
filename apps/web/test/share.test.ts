import { describe, expect, it } from 'vitest';
import { MAX_SQL_SIZE } from '../src/lib/limits';
import { DEFAULT_STATE, decodeState, encodeState } from '../src/lib/share';

describe('share tokens', () => {
  it('round-trips state, including unicode SQL', () => {
    const state = { ...DEFAULT_STATE, sql: "ALTER TABLE nötes ADD COLUMN emoji text DEFAULT '🐘';", pg: 17, size: 'huge' as const, failOn: 'critical' as const };
    const decoded = decodeState(encodeState(state));
    expect(decoded).toEqual(state);
  });

  it('rejects malformed or unsupported tokens', () => {
    expect(decodeState('not-base64')).toBeNull();
    expect(decodeState(btoa(JSON.stringify({ v: 2, sql: 'x' })).replace(/=+$/, ''))).toBeNull();
    const oversized = btoa(JSON.stringify({ v: 1, sql: 'x'.repeat(MAX_SQL_SIZE + 1) }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeState(oversized)).toBeNull();
  });

  it('refuses to encode a share link over the SQL limit', () => {
    expect(() => encodeState({ ...DEFAULT_STATE, sql: 'x'.repeat(MAX_SQL_SIZE + 1) })).toThrow(/100 KB/);
  });

  it('defaults invalid option fields instead of failing', () => {
    const token = btoa(JSON.stringify({ v: 1, sql: 'SELECT 1;', pg: 99, size: 'massive', failOn: 'sometimes' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeState(token)).toMatchObject({ sql: 'SELECT 1;', pg: 15, size: 'medium', failOn: 'high', includeInfo: true });
  });

  it('produces URL-safe output', () => {
    const token = encodeState({ ...DEFAULT_STATE, sql: 'SELECT 1; -- ??>>' });
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});
