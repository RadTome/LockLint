import { describe, expect, it } from 'vitest';
import { globBaseDir, hasGlobChars, matchPattern } from '../src/glob.js';

describe('config glob matcher', () => {
  it('matches directory trees with **', () => {
    expect(matchPattern('db/legacy/001.sql', 'db/legacy/**')).toBe(true);
    expect(matchPattern('db/legacy/nested/001.sql', 'db/legacy/**')).toBe(true);
    expect(matchPattern('db/modern/001.sql', 'db/legacy/**')).toBe(false);
  });

  it('treats **/ as zero or more directories', () => {
    expect(matchPattern('db/001.sql', 'db/**/*.sql')).toBe(true);
    expect(matchPattern('db/a/b/001.sql', 'db/**/*.sql')).toBe(true);
    expect(matchPattern('other/001.sql', 'db/**/*.sql')).toBe(false);
  });

  it('matches slashless patterns at any depth', () => {
    expect(matchPattern('vendor/001.sql', 'vendor')).toBe(true);
    expect(matchPattern('services/api/vendor/x.sql', 'vendor')).toBe(true);
    expect(matchPattern('db/001.sql', '*.sql')).toBe(true);
    expect(matchPattern('db/001.txt', '*.sql')).toBe(false);
  });

  it('normalizes Windows separators and leading ./', () => {
    expect(matchPattern('db\\migrate\\001.sql', './db/migrate/*.sql')).toBe(true);
    expect(matchPattern('./db/legacy/001.sql', 'db/legacy/**')).toBe(true);
  });

  it('matches single segments with * and ?', () => {
    expect(matchPattern('db/a/001.sql', 'db/*/001.sql')).toBe(true);
    expect(matchPattern('db/a/b/001.sql', 'db/*/001.sql')).toBe(false);
    expect(matchPattern('db/a1.sql', 'db/a?.sql')).toBe(true);
  });

  it('does not treat dots as wildcards', () => {
    expect(matchPattern('db/axsql', 'db/a.sql')).toBe(false);
  });

  it('extracts static base directories for glob patterns', () => {
    expect(hasGlobChars('db/migrate/*.sql')).toBe(true);
    expect(hasGlobChars('db/migrate/001.sql')).toBe(false);
    expect(globBaseDir('db/migrate/**/*.sql')).toBe('db/migrate');
    expect(globBaseDir('./db/migrate/*.sql')).toBe('db/migrate');
    expect(globBaseDir('*.sql')).toBe('.');
    expect(globBaseDir('/var/migrations/*.sql')).toBe('/var/migrations');
    expect(globBaseDir('/*.sql')).toBe('/');
    expect(globBaseDir('C:/work/db/*.sql')).toBe('C:/work/db');
  });
});
