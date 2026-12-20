import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../src/analyze.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

const PACKAGE_FILES = [
  'package.json',
  'packages/engine/package.json',
  'packages/cli/package.json',
  'packages/lsp/package.json',
  'apps/web/package.json',
  'editors/vscode/package.json',
];

describe('version consistency', () => {
  it('matches ENGINE_VERSION across all package.json files', () => {
    for (const relPath of PACKAGE_FILES) {
      const pkg = JSON.parse(readFileSync(join(ROOT, relPath), 'utf8')) as { version: string };
      expect(pkg.version, relPath).toBe(ENGINE_VERSION);
    }
  });
});
