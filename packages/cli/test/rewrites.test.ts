import { describe, expect, it } from 'vitest';
import { analyzeSql, parseSql } from '@locklint/engine';
import { applyRewrites, statementSpans } from '../src/run.js';

describe('applyRewrites', () => {
  it('splices only the offending statement when two share one line', () => {
    const sql = 'ALTER TABLE keep ADD COLUMN fine text; ALTER TABLE users ADD COLUMN plan text NOT NULL;';
    const fixed = applyRewrites(sql, analyzeSql(sql));
    expect(fixed.applied).toBe(1);
    // The untouched neighbour and its separator survive byte for byte.
    expect(fixed.sql.startsWith('ALTER TABLE keep ADD COLUMN fine text; ')).toBe(true);
    expect(fixed.sql).toContain('ALTER TABLE users ADD COLUMN plan text;');
  });

  it('preserves CRLF line endings in untouched text and rewrites', () => {
    const sql =
      'ALTER TABLE keep ADD COLUMN fine text;\r\nALTER TABLE users ADD COLUMN plan text NOT NULL;\r\n';
    const fixed = applyRewrites(sql, analyzeSql(sql));
    expect(fixed.sql).toContain('ALTER TABLE keep ADD COLUMN fine text;\r\n');
    expect(fixed.sql.endsWith('\r\n')).toBe(true);
    expect(fixed.sql.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('is idempotent once the rewrite is applied', () => {
    const sql = 'CREATE INDEX i1 ON a (x);';
    const once = applyRewrites(sql, analyzeSql(sql));
    expect(once.applied).toBe(1);
    const twice = applyRewrites(once.sql, analyzeSql(once.sql));
    expect(twice.applied).toBe(0);
    expect(twice.sql).toBe(once.sql);
  });

  it('does not re-apply a rewrite when the same report is replayed on its output', () => {
    const sql = 'ALTER TABLE keep ADD COLUMN fine text; ALTER TABLE users ADD COLUMN plan text NOT NULL;';
    const report = analyzeSql(sql);
    const once = applyRewrites(sql, report);
    expect(once.applied).toBe(1);
    const twice = applyRewrites(once.sql, report);
    expect(twice.applied).toBe(0);
    expect(twice.sql).toBe(once.sql);
  });

  it('reports exact statement spans, including statements on the same line', () => {
    const sql = 'ALTER TABLE keep ADD COLUMN fine text; ALTER TABLE users ADD COLUMN plan text NOT NULL;';
    const spans = statementSpans(sql, parseSql(sql));
    const first = spans.get(0)!;
    const second = spans.get(1)!;
    expect(sql.slice(first.start, first.end)).toBe('ALTER TABLE keep ADD COLUMN fine text');
    expect(sql.slice(second.start, second.end)).toBe('ALTER TABLE users ADD COLUMN plan text NOT NULL');
    expect(second.start).toBe(first.end + 2);
  });

  it('rewrites the real statement instead of a preceding comment with identical text', () => {
    const sql = '-- CREATE INDEX i1 ON a (x)\nCREATE INDEX i1 ON a (x);';
    const fixed = applyRewrites(sql, analyzeSql(sql));
    expect(fixed.applied).toBe(1);
    expect(fixed.sql.startsWith('-- CREATE INDEX i1 ON a (x)\n')).toBe(true);
    expect(fixed.sql).toContain('CREATE INDEX CONCURRENTLY i1 ON a (x);');
  });

  it('rewrites both statements when two identical statements appear in one file', () => {
    const sql = 'CREATE INDEX i1 ON a (x);\nCREATE INDEX i1 ON a (x);';
    const fixed = applyRewrites(sql, analyzeSql(sql));
    expect(fixed.applied).toBe(2);
    expect(fixed.sql.match(/CREATE INDEX CONCURRENTLY i1 ON a \(x\);/g)).toHaveLength(2);
  });

  it('still rewrites a statement when the rewrite text already appears in a comment', () => {
    const stmt = 'CREATE INDEX i1 ON a (x);';
    const rewrite = analyzeSql(stmt).findings.find((f) => f.rewrite)!.rewrite!;
    const comment = `/*\n${rewrite}\n*/`;
    const sql = `${comment}\n${stmt}`;
    const fixed = applyRewrites(sql, analyzeSql(sql));
    expect(fixed.applied).toBe(1);
    expect(fixed.sql.startsWith(`${comment}\n`)).toBe(true);
    expect(fixed.sql.slice(comment.length + 1)).toContain('CREATE INDEX CONCURRENTLY i1 ON a (x);');
  });

  it('strips repeated trailing semicolons in generated rewrites without backtracking', () => {
    const sql = `CREATE INDEX i1 ON a (x)${';'.repeat(5000)}   `;
    const finding = analyzeSql(sql).findings.find((f) => f.ruleId === 'MS005');
    expect(finding?.rewrite).toContain('CREATE INDEX CONCURRENTLY i1 ON a (x);');
    expect(finding?.rewrite).not.toContain(';;');
  });
});
