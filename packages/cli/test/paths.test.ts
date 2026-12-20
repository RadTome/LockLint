import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  compareCodePoints,
  displayPath,
  filterChangedByInputs,
  matchesPathPattern,
  pathMatchVariants,
  policyForFile,
} from '../src/run.js';

describe('path normalization', () => {
  it('matches relative globs against absolute inputs', () => {
    const cwd = process.cwd();
    const absolute = join(cwd, 'mono', 'db', '001.sql');
    expect(matchesPathPattern(absolute, 'mono/**')).toBe(true);
    expect(matchesPathPattern(absolute, 'mono/db/*.sql')).toBe(true);
    expect(matchesPathPattern(absolute, `${cwd.replace(/\\/g, '/')}/mono/**`)).toBe(true);
    expect(matchesPathPattern(absolute, 'other/**')).toBe(false);
    expect(pathMatchVariants(absolute)).toContain('mono/db/001.sql');
  });

  it('applies overrides to absolute inputs', () => {
    const cwd = process.cwd();
    const policy = policyForFile(
      { failOn: 'high' },
      [{ files: ['mono/**'], failOn: 'never' }],
      join(cwd, 'mono', 'x.sql'),
    );
    expect(policy.failOn).toBe('never');
  });

  it('matches changed files across absolute and relative forms', () => {
    const cwd = process.cwd();
    const absolute = join(cwd, 'db', 'migrate', '001.sql');
    // Changed list absolute, input relative.
    expect(filterChangedByInputs([absolute], ['db'], cwd)).toEqual([absolute]);
    // Changed list relative, input absolute.
    expect(filterChangedByInputs(['db/migrate/001.sql'], [join(cwd, 'db')], cwd)).toEqual([
      'db/migrate/001.sql',
    ]);
    // Globs still apply after normalization.
    expect(filterChangedByInputs(['db/migrate/001.sql'], ['db/migrate/*.sql'], cwd)).toHaveLength(1);
    expect(filterChangedByInputs(['other/001.sql'], ['db'], cwd)).toEqual([]);
  });

  it('normalizes display paths for SARIF and stdin', () => {
    const cwd = process.cwd();
    expect(displayPath(join(cwd, 'db', 'x.sql'), cwd)).toBe('db/x.sql');
    expect(displayPath('./db/x.sql', cwd)).toBe('db/x.sql');
    expect(displayPath('-', cwd)).toBe('stdin.sql');
    const outside = process.platform === 'win32' ? 'C:\\other\\x.sql' : '/other/x.sql';
    expect(displayPath(outside, cwd)).toBe(outside.replace(/\\/g, '/'));
  });

  it('orders strings by code point, not locale', () => {
    expect(compareCodePoints('B', 'a')).toBe(-1);
    expect(['a', 'B', 'c'].sort(compareCodePoints)).toEqual(['B', 'a', 'c']);
  });
});
