import { describe, expect, it } from 'vitest';
import { analyzeSql } from '@locklint/engine';

/**
 * Robustness tests: the engine faces arbitrary user SQL, so it must never
 * throw, must stay deterministic, and must keep its summary invariants.
 * The generator is seeded, so any failure is reproducible.
 */

const TOKENS = [
  'ALTER TABLE users ADD COLUMN plan text NOT NULL;',
  'ALTER TABLE t ADD COLUMN x int, ALTER COLUMN y TYPE bigint;',
  'CREATE INDEX CONCURRENTLY idx ON users (email);',
  'CREATE UNIQUE INDEX idx ON users USING gin (email);',
  'BEGIN;',
  'COMMIT;',
  'ROLLBACK;',
  'DROP TABLE IF EXISTS old_events;',
  'UPDATE users SET a = 1;',
  'DELETE FROM sessions WHERE expired_at < now();',
  "SELECT '-- not a comment';",
  '-- locklint:ignore MS001',
  '-- locklint:ignore-file all',
  '/* block comment */',
  '$$ body; with semicolons; $$',
  '$tag$ inside; $tag$',
  'ALTER TABLE "weird name" ADD COLUMN "x;y" int;',
  'LOCK TABLE users IN ACCESS EXCLUSIVE MODE;',
  'REFRESH MATERIALIZED VIEW mv;',
  "ALTER TYPE status ADD VALUE 'x';",
  'VACUUM FULL t;',
  ';',
  '\u0000',
  '\r\n',
  '🔥 emoji',
  '`backtick`',
  '[]',
  '(',
  ')',
  "'unterminated",
  '/* unterminated',
  '$$unterminated',
  'ALTER TABLE users RENAME COLUMN a TO b;',
  'TRUNCATE audit_log;',
];

/** Small deterministic LCG so failures are reproducible from the seed. */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

describe('engine robustness', () => {
  it('never throws and is deterministic on random SQL fragments', () => {
    const random = rng(42);
    for (let i = 0; i < 250; i++) {
      const parts = 1 + Math.floor(random() * 10);
      let sql = '';
      for (let p = 0; p < parts; p++) sql += `${TOKENS[Math.floor(random() * TOKENS.length)]!} `;

      const first = analyzeSql(sql);
      const second = analyzeSql(sql);
      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
      expect(first.summary.score).toBeGreaterThanOrEqual(0);
      expect(first.summary.score).toBeLessThanOrEqual(100);
      expect(first.findings.length).toBeLessThanOrEqual(500);
      expect(first.summary.counts.critical).toBeGreaterThanOrEqual(0);
    }
  });

  it('handles pathological inputs', () => {
    const cases = [
      '',
      '   ',
      ';'.repeat(500),
      '-- only a comment',
      '/* unterminated',
      "'unterminated",
      '$$unterminated',
      `ALTER TABLE t ADD COLUMN x int${', ADD COLUMN y int'.repeat(100)};`,
      `${'BEGIN;'.repeat(100)}${'COMMIT;'.repeat(100)}`,
      '\u0000\u0001\uFEFF',
      `ALTER TABLE ${'"x" '.repeat(50)}ADD COLUMN y int;`,
      'ALTER TABLE t ADD COLUMN x int;'.repeat(200),
    ];
    for (const sql of cases) {
      expect(() => analyzeSql(sql)).not.toThrow();
    }
  });

  it('respects maxFindings', () => {
    const report = analyzeSql('CREATE INDEX idx ON t (x);'.repeat(120), { maxFindings: 7 });
    expect(report.findings.length).toBeLessThanOrEqual(7);
  });

  it('stays linear on dollar-heavy input', () => {
    const sql = `SELECT ${'$'.repeat(100_000)};`;
    const start = performance.now();
    expect(() => analyzeSql(sql)).not.toThrow();
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('handles adversarial ReDoS inputs in linear time', () => {
    const inputs = [
      `ALTER TABLE t ADD COLUMN c text DEFAULT ${'x '.repeat(5000)}NOT NULL;`,
      `ALTER TABLE t ADD COLUMN c ${'a '.repeat(5000)};`,
      `LOCK TABLE t IN ${'SHARE '.repeat(5000)};`,
      `ALTER TABLE t ADD CONSTRAINT uq UNIQUE (${'('.repeat(5000)};`,
      `-- locklint:ignore A${'0'.repeat(10000)}z\nDROP TABLE t;`,
      `BEGIN; ALTER TABLE t ADD COLUMN a int NOT NULL; ALTER TABLE t ADD COLUMN b int NOT NULL${';'.repeat(10000)}`,
      `ALTER TABLE t ALTER COLUMN c TYPE ${'text '.repeat(5000)}using x;`,
    ];
    const start = performance.now();
    for (const sql of inputs) {
      expect(() => analyzeSql(sql)).not.toThrow();
    }
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
