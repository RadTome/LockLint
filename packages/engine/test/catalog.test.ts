import { describe, expect, it } from 'vitest';
import { getRule, RULES, RULE_BY_ID, SEVERITIES } from '@migrasafe/engine';

describe('rule catalog integrity', () => {
  it('contains 30 rules with unique ids and slugs', () => {
    expect(RULES).toHaveLength(30);
    expect(new Set(RULES.map((r) => r.id)).size).toBe(30);
    expect(new Set(RULES.map((r) => r.slug)).size).toBe(30);
  });

  it('has valid, fully documented metadata', () => {
    for (const rule of RULES) {
      expect(rule.id).toMatch(/^MS\d{3}$/);
      expect(rule.slug).toMatch(/^[a-z0-9-]+$/);
      expect(SEVERITIES).toContain(rule.severity);
      expect(rule.title.length).toBeGreaterThan(5);
      expect(rule.summary.length).toBeGreaterThan(30);
      expect(rule.why.length).toBeGreaterThan(30);
      expect(rule.lock.length).toBeGreaterThan(10);
      expect(rule.badExample).not.toBe(rule.goodExample);
      expect(rule.seoKeywords.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('indexes every rule by id', () => {
    expect(RULE_BY_ID.size).toBe(30);
    expect(getRule('MS001').slug).toBe('add-column-not-null');
    expect(() => getRule('MS999')).toThrow('Unknown rule');
  });
});
