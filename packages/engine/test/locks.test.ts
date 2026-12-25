import { describe, expect, it } from 'vitest';
import {
  extractAllOperations,
  getLockInfo,
  lockRank,
  parseSql,
  resolveTableSize,
  rowCountToSizeHint,
  sizeEscalation,
  sizeSeverityDelta,
} from '@locklint/engine';

function locksFor(sql: string) {
  return extractAllOperations(parseSql(sql)).map((operation) => getLockInfo(operation));
}

describe('lock model', () => {
  it('ranks lock modes by strength', () => {
    expect(lockRank('ACCESS EXCLUSIVE')).toBe(8);
    expect(lockRank('ACCESS EXCLUSIVE')).toBeGreaterThan(lockRank('SHARE'));
    expect(lockRank('SHARE')).toBeGreaterThan(lockRank('ACCESS SHARE'));
    expect(lockRank('not-a-lock')).toBe(0);
  });

  it('escalates only slow operations with table size', () => {
    expect(sizeEscalation('metadata', 'huge')).toBe(0);
    expect(sizeEscalation('scan', 'medium')).toBe(0);
    expect(sizeEscalation('scan', 'large')).toBe(1);
    expect(sizeEscalation('rewrite', 'large')).toBe(1);
    expect(sizeEscalation('index_build', 'huge')).toBe(2);
    expect(sizeEscalation(undefined, 'huge')).toBe(0);
  });

  it('models representative operations', () => {
    expect(locksFor('CREATE INDEX CONCURRENTLY idx ON t (x);')[0]?.level).toBe('SHARE UPDATE EXCLUSIVE');
    expect(locksFor('CREATE INDEX idx ON t (x);')[0]?.level).toBe('SHARE');
    expect(locksFor('ALTER TABLE t ADD COLUMN x int NOT NULL;')[0]?.level).toBe('ACCESS EXCLUSIVE');
    expect(locksFor('ALTER TABLE t ALTER COLUMN x SET NOT NULL;')[0]?.duration).toBe('scan');
    expect(locksFor('SELECT 1;')).toHaveLength(0);
  });

  it('models explicit LOCK TABLE modes', () => {
    const [exclusive] = locksFor('LOCK TABLE users IN SHARE MODE;');
    expect(exclusive?.level).toBe('SHARE');
    expect(exclusive?.blocksReads).toBe(false);
    expect(exclusive?.blocksWrites).toBe(true);

    const [access] = locksFor('LOCK TABLE users;');
    expect(access?.level).toBe('ACCESS EXCLUSIVE');
    expect(access?.blocksReads).toBe(true);
  });

  it('models SET LOGGED as a rewrite', () => {
    const [locked] = locksFor('ALTER TABLE events SET UNLOGGED;');
    expect(locked?.level).toBe('ACCESS EXCLUSIVE');
    expect(locked?.duration).toBe('rewrite');
  });

  it('maps row counts and resolves per-table stats with schema stripping', () => {
    expect(rowCountToSizeHint(40)).toBe('small');
    expect(rowCountToSizeHint(50_000)).toBe('medium');
    expect(rowCountToSizeHint(2_500_000)).toBe('large');
    expect(rowCountToSizeHint(15_000_000)).toBe('huge');

    const stats = { users: 15_000_000, feature_flags: 40, 'billing.invoices': 'large' as const };
    expect(resolveTableSize('public.users', 'medium', stats)).toEqual({
      hint: 'huge',
      fromStats: true,
      rows: 15_000_000,
    });
    expect(resolveTableSize('feature_flags', 'medium', stats)).toEqual({
      hint: 'small',
      fromStats: true,
      rows: 40,
    });
    expect(resolveTableSize('billing.invoices', 'medium', stats)).toEqual({
      hint: 'large',
      fromStats: true,
    });
    expect(resolveTableSize('unknown_table', 'medium', stats)).toEqual({
      hint: 'medium',
      fromStats: false,
    });

    expect(sizeSeverityDelta('scan', 'small', true)).toBe(-1);
    expect(sizeSeverityDelta('scan', 'small', false)).toBe(0);
    expect(sizeSeverityDelta('index_build', 'large', true)).toBe(1);
    expect(sizeSeverityDelta('rewrite', 'huge', true)).toBe(2);
    expect(sizeSeverityDelta('metadata', 'small', true)).toBe(0);
  });
});
