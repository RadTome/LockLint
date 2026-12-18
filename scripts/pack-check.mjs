/**
 * Verify the npm tarballs before publishing: the dist entry points must be
 * included and tests must never leak into a published package.
 */
import { execSync } from 'node:child_process';

const packages = [
  { name: '@locklint/engine', required: ['dist/index.js', 'dist/index.d.ts', 'README.md'] },
  { name: '@locklint/lsp', required: ['dist/server.js', 'dist/index.js', 'README.md'] },
  { name: 'locklint', required: ['dist/cli.js', 'dist/index.js', 'README.md'] },
];

let failed = false;
for (const pkg of packages) {
  const output = execSync(`npm pack --dry-run --json -w ${pkg.name}`, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const [data] = JSON.parse(output);
  const files = new Set(data.files.map((file) => file.path));
  const problems = [];
  for (const required of pkg.required) {
    if (!files.has(required)) problems.push(`missing ${required}`);
  }
  if ([...files].some((file) => file.startsWith('test/') || file.includes('.test.'))) {
    problems.push('test files included');
  }
  if (problems.length > 0) {
    failed = true;
    console.error(`✗ ${pkg.name}: ${problems.join(', ')}`);
  } else {
    console.log(`✓ ${pkg.name}: ${files.size} files, ${(data.unpackedSize / 1024).toFixed(1)} KB unpacked`);
  }
}

if (failed) process.exit(1);
