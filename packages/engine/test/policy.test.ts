import { describe, expect, it } from 'vitest';
import { analyzeSql } from '@migrasafe/engine';

const DANGEROUS = 'ALTER TABLE users ADD COLUMN plan text NOT NULL;';
const MEDIUM = 'ALTER TABLE users DROP COLUMN legacy_flag;';

describe('policy engine', () => {
  it('fails on high by default', () => {
    expect(analyzeSql(DANGEROUS).summary.passesPolicy).toBe(false);
  });

  it('passes medium findings under the default policy', () => {
    const report = analyzeSql(MEDIUM);
    expect(report.findings.some((f) => f.ruleId === 'MS012')).toBe(true);
    expect(report.summary.passesPolicy).toBe(true);
  });

  it('can fail on medium', () => {
    const report = analyzeSql(MEDIUM, { policy: { failOn: 'medium' } });
    expect(report.summary.passesPolicy).toBe(false);
    expect(report.summary.policyViolations).toContain('MS012');
  });

  it('never fails when failOn is never', () => {
    expect(analyzeSql(DANGEROUS, { policy: { failOn: 'never' } }).summary.passesPolicy).toBe(true);
  });

  it('removes rules set to off', () => {
    const report = analyzeSql(DANGEROUS, { policy: { rules: { MS001: 'off', MS019: 'off' } } });
    expect(report.findings.some((f) => f.ruleId === 'MS001')).toBe(false);
  });

  it('never fails a warn rule, even when critical', () => {
    const report = analyzeSql(DANGEROUS, { policy: { rules: { MS001: 'warn', MS019: 'warn' } } });
    expect(report.findings.find((f) => f.ruleId === 'MS001')?.policyAction).toBe('warn');
    expect(report.summary.passesPolicy).toBe(true);
  });

  it('always fails an error rule, even with failOn never', () => {
    const report = analyzeSql(MEDIUM, { policy: { failOn: 'never', rules: { MS012: 'error' } } });
    expect(report.summary.passesPolicy).toBe(false);
  });

  it('deduplicates policy violations by rule id', () => {
    const report = analyzeSql(
      'ALTER TABLE a ADD COLUMN x int NOT NULL; ALTER TABLE b ADD COLUMN y int NOT NULL;',
      { policy: { rules: { MS019: 'off' } } },
    );
    expect(report.summary.policyViolations.filter((v) => v === 'MS001')).toHaveLength(1);
  });
});
