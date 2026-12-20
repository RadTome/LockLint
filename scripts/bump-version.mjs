/**
 * Synchronize or verify the LockLint version across all manifests, lockfiles,
 * and `ENGINE_VERSION` in `packages/engine/src/analyze.ts`.
 *
 * Usage:
 *   node scripts/bump-version.mjs <version>   # update version and rebuild action/index.mjs
 *   node scripts/bump-version.mjs --check     # fail if any tracked version is out of sync
 */
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const PACKAGE_FILES = [
  'package.json',
  'packages/engine/package.json',
  'packages/cli/package.json',
  'packages/lsp/package.json',
  'apps/web/package.json',
  'editors/vscode/package.json',
];

const LOCK_FILES = [
  {
    path: 'package-lock.json',
    packages: ['', 'apps/web', 'packages/cli', 'packages/engine', 'packages/lsp'],
  },
  {
    path: 'editors/vscode/package-lock.json',
    packages: [''],
  },
];

const ANALYZE_FILE = 'packages/engine/src/analyze.ts';
const ENGINE_VERSION_RE = /export const ENGINE_VERSION = '([^']+)';/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

async function readJson(relPath) {
  return JSON.parse(await readFile(join(ROOT, relPath), 'utf8'));
}

async function writeJson(relPath, data) {
  const fullPath = join(ROOT, relPath);
  const raw = await readFile(fullPath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const text = JSON.stringify(data, null, 2) + '\n';
  await writeFile(fullPath, text.replace(/\n/g, eol), 'utf8');
}

async function checkVersions() {
  const analyzeSrc = await readFile(join(ROOT, ANALYZE_FILE), 'utf8');
  const match = analyzeSrc.match(ENGINE_VERSION_RE);
  if (!match) {
    console.error(`Could not find ENGINE_VERSION in ${ANALYZE_FILE}`);
    process.exit(1);
  }
  const expected = match[1];
  const mismatches = [];

  for (const relPath of PACKAGE_FILES) {
    const pkg = await readJson(relPath);
    if (pkg.version !== expected) {
      mismatches.push(`${relPath}: ${pkg.version} (expected ${expected})`);
    }
  }

  for (const lock of LOCK_FILES) {
    const data = await readJson(lock.path);
    if (data.version !== expected) {
      mismatches.push(`${lock.path} (root): ${data.version} (expected ${expected})`);
    }
    for (const key of lock.packages) {
      const entry = data.packages?.[key];
      if (!entry || entry.version !== expected) {
        mismatches.push(`${lock.path} packages["${key}"]: ${entry?.version} (expected ${expected})`);
      }
    }
  }

  if (mismatches.length > 0) {
    console.error('Version mismatch detected:');
    for (const line of mismatches) console.error(`  - ${line}`);
    console.error(`Run: npm run version:bump -- ${expected}`);
    process.exit(1);
  }

  console.log(`✓ All package versions and lockfiles match ENGINE_VERSION (${expected})`);
}

async function bumpVersion(nextVersion) {
  if (!SEMVER_RE.test(nextVersion)) {
    console.error(`Invalid semver version: "${nextVersion}"`);
    process.exit(1);
  }

  for (const relPath of PACKAGE_FILES) {
    const pkg = await readJson(relPath);
    pkg.version = nextVersion;
    await writeJson(relPath, pkg);
  }

  for (const lock of LOCK_FILES) {
    const data = await readJson(lock.path);
    data.version = nextVersion;
    for (const key of lock.packages) {
      if (data.packages?.[key]) {
        data.packages[key].version = nextVersion;
      }
    }
    await writeJson(lock.path, data);
  }

  const analyzePath = join(ROOT, ANALYZE_FILE);
  const analyzeSrc = await readFile(analyzePath, 'utf8');
  if (!ENGINE_VERSION_RE.test(analyzeSrc)) {
    console.error(`Could not find ENGINE_VERSION in ${ANALYZE_FILE}`);
    process.exit(1);
  }
  const updated = analyzeSrc.replace(ENGINE_VERSION_RE, `export const ENGINE_VERSION = '${nextVersion}';`);
  await writeFile(analyzePath, updated, 'utf8');

  console.log(`Updated manifests, lockfiles, and ENGINE_VERSION to ${nextVersion}`);

  const res = spawnSync(process.execPath, [join(ROOT, 'scripts', 'build-action.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

const args = process.argv.slice(2);
if (args.includes('--check')) {
  await checkVersions();
} else if (args.length === 1 && !args[0].startsWith('-')) {
  await bumpVersion(args[0]);
} else {
  console.error('Usage: node scripts/bump-version.mjs <version|--check>');
  process.exit(1);
}
