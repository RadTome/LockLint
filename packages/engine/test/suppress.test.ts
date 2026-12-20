import { describe, expect, it } from 'vitest';
import { analyzeSql, extractIgnoreDirectives } from '@locklint/engine';

const TWO_DANGEROUS = `ALTER TABLE a ADD COLUMN x text NOT NULL;
ALTER TABLE b ADD COLUMN y text NOT NULL;`;

describe('inline suppression directives', () => {
  it('extracts directives with scope and rules', () => {
    const directives = extractIgnoreDirectives(`-- locklint:ignore MS005, MS019
-- locklint:ignore-next-line MS001
-- locklint:ignore-file all
SELECT 1;`);
    expect(directives).toHaveLength(3);
    expect(directives[0]).toMatchObject({ scope: 'auto', rules: ['MS005', 'MS019'], line: 1 });
    expect(directives[1]).toMatchObject({ scope: 'next', rules: ['MS001'], line: 2 });
    expect(directives[2]).toMatchObject({ scope: 'file', rules: null, line: 3 });
  });

  it('applies ignore-next-line to the next statement only', () => {
    const report = analyzeSql(`-- locklint:ignore-next-line MS001
ALTER TABLE a ADD COLUMN x text NOT NULL;
ALTER TABLE b ADD COLUMN y text NOT NULL;`);
    expect(report.findings.filter((f) => f.ruleId === 'MS001').map((f) => f.table)).toEqual(['b']);
  });

  it('applies a trailing ignore to the statement on the same line', () => {
    const report = analyzeSql(`ALTER TABLE a ADD COLUMN x text NOT NULL; -- locklint:ignore MS001
ALTER TABLE b ADD COLUMN y text NOT NULL;`);
    expect(report.findings.filter((f) => f.ruleId === 'MS001').map((f) => f.table)).toEqual(['b']);
  });

  it('applies ignore-file to every statement', () => {
    const report = analyzeSql(`-- locklint:ignore-file all
${TWO_DANGEROUS}`);
    expect(report.findings).toHaveLength(0);
    expect(report.summary.passesPolicy).toBe(true);
  });

  it('only silences the listed rules', () => {
    const unfiltered = analyzeSql(TWO_DANGEROUS);
    const filtered = analyzeSql(`-- locklint:ignore-file MS001
${TWO_DANGEROUS}`);
    expect(unfiltered.findings.some((f) => f.ruleId === 'MS001')).toBe(true);
    expect(filtered.findings.some((f) => f.ruleId === 'MS001')).toBe(false);
    expect(filtered.findings.length).toBe(unfiltered.findings.length - unfiltered.findings.filter((f) => f.ruleId === 'MS001').length);
  });

  it('ignores directives inside string literals', () => {
    const report = analyzeSql(`SELECT '-- locklint:ignore-file all';
ALTER TABLE a ADD COLUMN x text NOT NULL;`);
    expect(report.findings.some((f) => f.ruleId === 'MS001')).toBe(true);
  });

  it('ignores directives inside E-strings with escaped quotes', () => {
    const report = analyzeSql(`SELECT E'it\\'s -- locklint:ignore-file all';
ALTER TABLE a ADD COLUMN x text NOT NULL;`);
    expect(report.findings.some((f) => f.ruleId === 'MS001')).toBe(true);
  });

  it('does not let an unknown rule token silence every rule', () => {
    const typo = analyzeSql(`-- locklint:ignore MS00X
ALTER TABLE a ADD COLUMN x text NOT NULL;`);
    expect(typo.findings.some((f) => f.ruleId === 'MS001')).toBe(true);

    const fileTypo = analyzeSql(`-- locklint:ignore-file NOT_A_RULE
ALTER TABLE a ADD COLUMN x text NOT NULL;`);
    expect(fileTypo.findings.some((f) => f.ruleId === 'MS001')).toBe(true);

    const bare = analyzeSql(`-- locklint:ignore
ALTER TABLE a ADD COLUMN x text NOT NULL;`);
    expect(bare.findings).toHaveLength(0);
  });

  it('supports programmatic suppressions (baseline entries)', () => {
    const report = analyzeSql(TWO_DANGEROUS, { suppress: [{ ruleId: 'MS001' }] });
    expect(report.findings.some((f) => f.ruleId === 'MS001')).toBe(false);
  });

  it('suppresses custom plugin rule IDs without silencing built-in rules', () => {
    const plugin = {
      id: 'ACME001',
      slug: 'no-drop',
      title: 'No DROP TABLE',
      severity: 'critical' as const,
      category: 'data-loss' as const,
      summary: 'No drop.',
      evaluate: ({ operations }: { operations: Array<{ kind: string; statementIndex: number; line: number; raw: string; inTransaction: boolean; details: Record<string, never> }> }) =>
        operations.filter((op) => op.kind === 'drop_table').map((op) => ({ op, message: 'No drop' })),
    };
    const report = analyzeSql('-- locklint:ignore ACME001 -- ticket SEC-123\nDROP TABLE legacy;', {
      plugins: [plugin as never],
    });
    expect(report.findings.map((f) => f.ruleId)).not.toContain('ACME001');
    expect(report.findings.map((f) => f.ruleId)).toContain('MS013');

    const malformed = analyzeSql('-- locklint:ignore MS005, 1ACME001, ACME001_extra\nDROP TABLE legacy;', {
      plugins: [plugin as never],
    });
    expect(malformed.findings.map((f) => f.ruleId)).toContain('ACME001');
    expect(malformed.findings.map((f) => f.ruleId)).toContain('MS013');
  });
});
