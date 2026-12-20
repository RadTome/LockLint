import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import type { Finding } from '@locklint/engine';
import {
  normalizePath,
  parseBaseline,
  serializeBaseline,
  suppressionsFor,
  withFileEntries,
} from '../src/baseline.js';

function finding(ruleId: string, line: number): Finding {
  return {
    ruleId,
    severity: 'high',
    title: ruleId,
    message: `${ruleId} at ${line}`,
    statementIndex: line,
    line,
    operationKind: 'other',
  };
}

describe('baseline files', () => {
  it('normalizes paths', () => {
    expect(normalizePath('db\\migrate\\001.sql')).toBe('db/migrate/001.sql');
    expect(normalizePath('./db/001.sql')).toBe('db/001.sql');
  });

  it('normalizes absolute paths to a stable cwd-relative key', () => {
    const cwd = process.cwd();
    const absolute = join(cwd, 'db', 'migrate', '001.sql');
    expect(normalizePath(absolute)).toBe('db/migrate/001.sql');
    expect(normalizePath(absolute)).toBe(normalizePath('db/migrate/001.sql'));
    expect(normalizePath(absolute, join(cwd, 'db'))).toBe('migrate/001.sql');
  });

  it('orders rule ids by code point, not locale', () => {
    const baseline = withFileEntries({ version: 1, files: {} }, 'a.sql', [finding('a', 1), finding('B', 1)]);
    expect(baseline.files['a.sql']?.map((entry) => entry.ruleId)).toEqual(['B', 'a']);
  });

  it('records, dedupes, sorts and removes entries', () => {
    const file = 'db\\migrate\\001.sql';
    const baseline = withFileEntries({ version: 1, files: {} }, file, [
      finding('MS005', 9),
      finding('MS001', 2),
      finding('MS005', 9),
    ]);
    expect(baseline.files['db/migrate/001.sql']).toEqual([
      { ruleId: 'MS001', line: 2 },
      { ruleId: 'MS005', line: 9 },
    ]);
    expect(suppressionsFor(baseline, 'db/migrate/001.sql')).toEqual([
      { ruleId: 'MS001', line: 2 },
      { ruleId: 'MS005', line: 9 },
    ]);
    expect(suppressionsFor(baseline, 'other.sql')).toEqual([]);
    expect(withFileEntries(baseline, file, []).files).toEqual({});
  });

  it('round-trips through serialization with sorted files', () => {
    const baseline = {
      version: 1 as const,
      files: {
        'b.sql': [{ ruleId: 'MS005', line: 4 }],
        'a.sql': [{ ruleId: 'MS001', line: 1 }],
      },
    };
    const text = serializeBaseline(baseline);
    expect(text.endsWith('\n')).toBe(true);
    expect(text.indexOf('a.sql')).toBeLessThan(text.indexOf('b.sql'));
    expect(parseBaseline(text)).toEqual(baseline);
  });

  it('rejects malformed baselines', () => {
    for (const text of [
      'nope',
      '[]',
      '{"version":2}',
      '{"version":1,"files":[]}',
      '{"version":1,"files":{"a.sql":[{"ruleId":1,"line":"x"}]}}',
    ]) {
      expect(() => parseBaseline(text)).toThrow();
    }
  });
});
