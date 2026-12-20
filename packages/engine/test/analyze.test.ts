import { describe, expect, it } from 'vitest';
import { analyzeSql, exceedsSqlLimit, MAX_SQL_BYTES, sqlByteLength } from '@locklint/engine';
import type { Finding } from '@locklint/engine';
import { scoreFindings } from '@locklint/engine';

function finding(severity: Finding['severity'], statementIndex = 0): Finding {
  return {
    ruleId: 'MS001',
    severity,
    title: 't',
    message: 'm',
    statementIndex,
    line: 1,
    operationKind: 'add_column',
  };
}

describe('scoring', () => {
  it('gives a clean migration an A', () => {
    expect(scoreFindings([])).toEqual({ score: 100, grade: 'A' });
  });

  it('deducts for severity and caps per-statement extras', () => {
    expect(scoreFindings([finding('critical')]).score).toBe(65);
    expect(scoreFindings([finding('high')]).score).toBe(82);
    expect(scoreFindings([finding('medium')]).score).toBe(92);
    const many = scoreFindings([
      finding('critical'),
      finding('critical'),
      finding('critical'),
      finding('critical'),
      finding('critical'),
      finding('critical'),
      finding('critical'),
    ]);
    expect(many.score).toBe(55);
  });

  it('never goes below zero', () => {
    const findings = Array.from({ length: 10 }, (_, i) => finding('critical', i));
    expect(scoreFindings(findings).score).toBe(0);
    expect(scoreFindings(findings).grade).toBe('F');
  });
});

describe('analyzeSql', () => {
  it('returns a clean report for empty input', () => {
    const report = analyzeSql('');
    expect(report.findings).toEqual([]);
    expect(report.statements).toEqual([]);
    expect(report.summary).toMatchObject({ score: 100, grade: 'A', passesPolicy: true, riskiestLock: null });
  });

  it('ignores comments-only input', () => {
    expect(analyzeSql('-- TODO\n/* nothing */').summary.statements).toBe(0);
  });

  it('analyzes a realistic migration', () => {
    const sql = `-- migration
BEGIN;
ALTER TABLE users ADD COLUMN plan text NOT NULL;
CREATE INDEX idx_users_plan ON users (plan);
ALTER TABLE orders ADD CONSTRAINT orders_user_fk FOREIGN KEY (user_id) REFERENCES users (id);
COMMIT;`;
    const report = analyzeSql(sql, { tableSizeHint: 'large' });
    expect(report.summary.statements).toBe(5);
    expect(report.summary.operations).toBe(3);
    expect(report.summary.riskiestLock).toBe('ACCESS EXCLUSIVE');
    expect(report.summary.hasBlockingDdl).toBe(true);
    expect(report.summary.passesPolicy).toBe(false);
    expect(report.summary.score).toBeLessThan(50);
    expect(report.findings.map((f) => f.ruleId)).toEqual(
      expect.arrayContaining(['MS001', 'MS005', 'MS007', 'MS019', 'MS020']),
    );
  });

  it('is deterministic', () => {
    const sql = 'ALTER TABLE t ADD COLUMN x int NOT NULL; CREATE INDEX i ON t (x);';
    expect(analyzeSql(sql)).toEqual(analyzeSql(sql));
  });

  it('caps findings', () => {
    const sql = Array.from({ length: 20 }, (_, i) => `ALTER TABLE t${i} ADD COLUMN x int NOT NULL;`).join('\n');
    expect(analyzeSql(sql, { maxFindings: 5 }).findings.length).toBeLessThanOrEqual(5);
  });

  it('keeps the policy verdict when the cap hides the critical finding', () => {
    const sql = [
      ...Array.from({ length: 500 }, (_, i) => `ALTER TABLE t${i} ADD COLUMN x int NOT NULL DEFAULT 0;`),
      'ALTER TABLE last_one ADD COLUMN y int NOT NULL;',
    ].join('\n');
    const report = analyzeSql(sql, { maxFindings: 500 });
    expect(report.findings).toHaveLength(500);
    expect(report.findings.some((f) => f.ruleId === 'MS001')).toBe(false);
    expect(report.summary.passesPolicy).toBe(false);
    expect(report.summary.counts.critical).toBe(1);
  });

  it('can exclude info findings', () => {
    const sql = "ALTER TABLE t ADD COLUMN x int NOT NULL DEFAULT 0;";
    expect(analyzeSql(sql, { postgresVersion: 15 }).findings.some((f) => f.ruleId === 'MS024')).toBe(true);
    expect(
      analyzeSql(sql, { postgresVersion: 15, includeInfo: false }).findings.some((f) => f.ruleId === 'MS024'),
    ).toBe(false);
  });

  it('reports source line numbers on findings', () => {
    const report = analyzeSql('-- comment\nALTER TABLE t ADD COLUMN x int NOT NULL;');
    expect(report.findings[0]?.line).toBe(2);
    expect(report.statements[0]?.line).toBe(2);
  });
});

describe('input size guard', () => {
  it('measures UTF-8 bytes and compares against MAX_SQL_BYTES', () => {
    expect(sqlByteLength('abc')).toBe(3);
    expect(sqlByteLength('é')).toBe(2);
    expect(MAX_SQL_BYTES).toBe(100 * 1024);
    expect(exceedsSqlLimit('x'.repeat(MAX_SQL_BYTES))).toBe(false);
    expect(exceedsSqlLimit('x'.repeat(MAX_SQL_BYTES + 1))).toBe(true);
    expect(exceedsSqlLimit('é'.repeat(MAX_SQL_BYTES / 2 + 1))).toBe(true);
  });
});
