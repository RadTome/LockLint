import { describe, expect, it } from 'vitest';
import { extractAllOperations, getLockInfo, lockRank, parseSql, sizeEscalation } from '@locklint/engine';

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
});
