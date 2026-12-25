import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { CLI_VERSION, main } from '../src/run.js';
import type { CliIO } from '../src/run.js';
import { normalizePath, parseBaseline } from '../src/baseline.js';
import { RULES, MAX_SQL_BYTES } from '@locklint/engine';

let dir: string;
let migrations: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'locklint-cli-'));
  migrations = join(dir, 'migrations');
  await mkdir(migrations, { recursive: true });
  await writeFile(join(dir, 'safe.sql'), 'ALTER TABLE users ADD COLUMN bio text;\n');
  await writeFile(join(dir, 'danger.sql'), 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
  await writeFile(join(dir, 'info.sql'), "ALTER TABLE users ADD COLUMN plan text NOT NULL DEFAULT 'free';\n");
  await writeFile(join(dir, 'policy.json'), JSON.stringify({ failOn: 'high', rules: { MS001: 'off', MS019: 'off' } }));
  await writeFile(join(migrations, '001_ok.sql'), 'ALTER TABLE users ADD COLUMN bio text;\n');
  await writeFile(join(migrations, '002_bad.sql'), 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function capture(overrides: Partial<CliIO> = {}): { io: CliIO; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { out: (s) => out.push(s), err: (s) => err.push(s), readFile: (p) => readFile(p, 'utf8'), ...overrides },
    out,
    err,
  };
}

async function run(
  args: string[],
  overrides: Partial<CliIO> = {},
): Promise<{ code: number; out: string; err: string }> {
  const c = capture(overrides);
  const code = await main(args, c.io);
  return { code, out: c.out.join('\n'), err: c.err.join('\n') };
}

describe('locklint CLI', () => {
  it('prints help and version', async () => {
    const help = await run([]);
    expect(help.code).toBe(0);
    expect(help.out).toContain('Usage:');
    expect((await run(['--version'])).out).toBe(CLI_VERSION);
  });

  it('lists all rules', async () => {
    const result = await run(['rules']);
    expect(result.code).toBe(0);
    expect(result.out.split('\n')).toHaveLength(RULES.length);
    expect(result.out).toContain('MS001');
    expect(result.out).toContain('MS034');
  });

  it('passes a safe migration', async () => {
    const result = await run(['check', join(dir, 'safe.sql')]);
    expect(result.code).toBe(0);
    expect(result.out).toContain('score 100/100');
    expect(result.out).toContain('Policy: PASS');
  });

  it('fails a dangerous migration with exit code 1', async () => {
    const result = await run(['check', join(dir, 'danger.sql')]);
    expect(result.code).toBe(1);
    expect(result.out).toContain('MS001');
    expect(result.out).toContain('Policy: FAIL');
    expect(result.out).toContain('ACCESS EXCLUSIVE');
  });

  it('honors --fail-on never', async () => {
    expect((await run(['check', join(dir, 'danger.sql'), '--fail-on', 'never'])).code).toBe(0);
  });

  it('honors a policy file', async () => {
    const result = await run(['check', join(dir, 'danger.sql'), '--policy', join(dir, 'policy.json')]);
    expect(result.code).toBe(0);
  });

  it('outputs JSON, Markdown and SARIF', async () => {
    const json = await run(['check', join(dir, 'danger.sql'), '--format', 'json']);
    const report = JSON.parse(json.out) as { findings: Array<{ ruleId: string }>; summary: { passesPolicy: boolean } };
    expect(report.findings.map((f) => f.ruleId)).toContain('MS001');
    expect(report.summary.passesPolicy).toBe(false);

    const md = await run(['check', join(dir, 'danger.sql'), '--format=markdown']);
    expect(md.out).toContain('# LockLint report');

    const sarif = await run(['check', join(dir, 'danger.sql'), '--format', 'sarif']);
    expect((JSON.parse(sarif.out) as { version: string }).version).toBe('2.1.0');
    expect(sarif.out).toContain('danger.sql');
  });

  it('outputs GitHub annotations', async () => {
    const result = await run(['check', join(dir, 'danger.sql'), '--format', 'github']);
    expect(result.code).toBe(1);
    expect(result.out).toContain('::error file=');
    expect(result.out).toContain('title=MS001');
    expect(result.out).toContain('::notice title=LockLint::');
  });

  it('checks multiple files and directories', async () => {
    const multi = await run(['check', join(dir, 'safe.sql'), join(dir, 'danger.sql')]);
    expect(multi.code).toBe(1);
    expect(multi.out).toContain('── ');
    expect(multi.out).toContain('danger.sql');

    const fromDir = await run(['check', migrations, '--format', 'json']);
    expect(fromDir.code).toBe(1);
    const payload = JSON.parse(fromDir.out) as { files: Array<{ file: string; report: { findings: unknown[] } }> };
    expect(payload.files).toHaveLength(2);

    const sarif = JSON.parse((await run(['check', migrations, '--format', 'sarif'])).out) as {
      runs: Array<{
        properties: { files: number };
        results: Array<{ locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }> }>;
      }>;
    };
    expect(sarif.runs).toHaveLength(1);
    expect(sarif.runs[0]?.properties.files).toBe(2);
    const uris = sarif.runs.flatMap((r) => r.results.map((x) => x.locations[0]?.physicalLocation.artifactLocation.uri));
    expect(uris.some((uri) => uri?.endsWith('002_bad.sql'))).toBe(true);

    const quiet = await run(['check', migrations, '--quiet']);
    expect(quiet.out).toMatch(/^FAIL · 2 files · \d+ findings · worst score \d+\/100$/);
  });

  it('writes and applies a baseline', async () => {
    const baselinePath = join(dir, 'baseline.json');
    const written = await run(['check', join(dir, 'danger.sql'), '--write-baseline', baselinePath]);
    expect(written.code).toBe(0);
    expect(written.out).toContain('Baseline written');

    const baseline = parseBaseline(await readFile(baselinePath, 'utf8'));
    const entries = baseline.files[normalizePath(join(dir, 'danger.sql'))] ?? [];
    expect(entries.map((entry) => entry.ruleId)).toContain('MS001');

    const checked = await run(['check', join(dir, 'danger.sql'), '--baseline', baselinePath]);
    expect(checked.code).toBe(0);
  });

  it('discovers .locklint.json and respects --no-config', async () => {
    const readFileOverride = (path: string) =>
      path === '.locklint.json' ? Promise.resolve('{"failOn":"never"}') : readFile(path, 'utf8');

    expect((await run(['check', join(dir, 'danger.sql')], { readFile: readFileOverride })).code).toBe(0);
    expect((await run(['check', join(dir, 'danger.sql'), '--no-config'], { readFile: readFileOverride })).code).toBe(1);
  });

  it('reads an explicit --config file', async () => {
    const configPath = join(dir, 'locklint.json');
    await writeFile(configPath, JSON.stringify({ failOn: 'never' }));
    expect((await run(['check', join(dir, 'danger.sql'), '--config', configPath])).code).toBe(0);
  });

  it('supports inline suppression comments', async () => {
    const file = join(dir, 'suppressed.sql');
    await writeFile(file, '-- locklint:ignore-file all\nALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
    const result = await run(['check', file]);
    expect(result.code).toBe(0);
    expect(result.out).toContain('No findings');
  });

  it('explains a rule', async () => {
    const result = await run(['explain', 'MS005']);
    expect(result.code).toBe(0);
    expect(result.out).toContain('MS005');
    expect(result.out).toContain('Dangerous:');
    expect(result.out).toContain('Safer:');
    expect((await run(['explain', 'MS999'])).code).toBe(2);
    expect((await run(['explain'])).code).toBe(2);
  });

  it('writes a project config with init', async () => {
    const target = join(dir, 'project');
    await mkdir(target, { recursive: true });
    expect((await run(['init', target])).code).toBe(0);
    const config = JSON.parse(await readFile(join(target, '.locklint.json'), 'utf8')) as {
      failOn: string;
      baseline: string;
    };
    expect(config.failOn).toBe('high');
    expect(config.baseline).toBe('.locklint-baseline.json');
    expect((await run(['init', target])).code).toBe(2);
    expect((await run(['init', target, '--force'])).code).toBe(0);
  });

  it('reads a migration from stdin', async () => {
    const result = await run(['check', '-'], {
      readStdin: () => Promise.resolve('ALTER TABLE users ADD COLUMN plan text NOT NULL;'),
    });
    expect(result.code).toBe(1);
    expect(result.out).toContain('MS001');
  });

  it('writes a rewritten migration with --fix-out', async () => {
    const outPath = join(dir, 'fixed.sql');
    const result = await run(['check', join(dir, 'danger.sql'), '--fix-out', outPath]);
    expect(result.code).toBe(0);
    const fixed = await readFile(outPath, 'utf8');
    expect(fixed).toContain('LockLint-safe migration generated from');
    expect(fixed).toContain('VALIDATE CONSTRAINT');
    expect(fixed).not.toContain('ADD COLUMN plan text NOT NULL;');

    const safePath = join(dir, 'fixed-safe.sql');
    await run(['check', join(dir, 'safe.sql'), '--fix-out', safePath]);
    expect(await readFile(safePath, 'utf8')).toContain('ALTER TABLE users ADD COLUMN bio text;');

    expect((await run(['check', migrations, '--fix-out', outPath])).code).toBe(2);
  });

  it('applies rewrites only to the offending statement', async () => {
    const file = join(dir, 'two.sql');
    await writeFile(file, 'ALTER TABLE keep ADD COLUMN fine text;\nALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
    const outPath = join(dir, 'two-fixed.sql');
    await run(['check', file, '--fix-out', outPath]);
    const fixed = await readFile(outPath, 'utf8');
    expect(fixed).toContain('ALTER TABLE keep ADD COLUMN fine text;');
    expect(fixed).toContain('VALIDATE CONSTRAINT');
  });

  it('prints rewrites with --fix', async () => {
    const result = await run(['check', join(dir, 'danger.sql'), '--fix']);
    expect(result.out).toContain('VALIDATE CONSTRAINT');
  });

  it('hides info findings with --no-info', async () => {
    expect((await run(['check', join(dir, 'info.sql')])).out).toContain('MS024');
    expect((await run(['check', join(dir, 'info.sql'), '--no-info'])).out).not.toContain('MS024');
  });

  it('supports quiet mode', async () => {
    const result = await run(['check', join(dir, 'danger.sql'), '--quiet']);
    expect(result.out).toMatch(/^FAIL · score \d+\/100 · \d+ findings$/);
  });

  it('outputs JUnit XML and an HTML report', async () => {
    const junit = await run(['check', join(dir, 'danger.sql'), '--format', 'junit']);
    expect(junit.out).toContain('<testsuites>');
    expect(junit.out).toContain('<failure');
    expect(junit.out).toContain('MS001');

    const html = await run(['check', join(dir, 'danger.sql'), '--format', 'html']);
    expect(html.out).toContain('<!doctype html>');
    expect(html.out).toContain('LockLint report');
    expect(html.out).toContain('MS001');
  });

  it('checks only files changed since a ref', async () => {
    const changed = await run(['check', '--changed-from', 'origin/main'], {
      listChangedSql: async () => [join(dir, 'danger.sql')],
    });
    expect(changed.code).toBe(1);
    expect(changed.out).toContain('MS001');

    const scoped = await run(['check', migrations, '--changed-from', 'origin/main', '--format', 'json'], {
      listChangedSql: async () => [
        join(migrations, '001_ok.sql'),
        join(migrations, '002_bad.sql'),
        join(dir, 'danger.sql'),
      ],
    });
    const scopedPayload = JSON.parse(scoped.out) as { files: Array<{ file: string }> };
    expect(scopedPayload.files).toHaveLength(2);
    expect(scopedPayload.files.map((entry) => entry.file).join(' ')).not.toContain('danger.sql');

    const empty = await run(['check', '--changed-from', 'origin/main'], { listChangedSql: async () => [] });
    expect(empty.code).toBe(0);
    expect(empty.out).toContain('No changed migration files');
  });

  it('rejects malformed configs, baselines and plugins', async () => {
    const badConfig = join(dir, 'bad-config.json');
    await writeFile(badConfig, 'not json');
    expect((await run(['check', join(dir, 'safe.sql'), '--config', badConfig])).code).toBe(2);

    const cycleA = join(dir, 'cycle-a.json');
    const cycleB = join(dir, 'cycle-b.json');
    await writeFile(cycleA, JSON.stringify({ extends: './cycle-b.json' }));
    await writeFile(cycleB, JSON.stringify({ extends: './cycle-a.json' }));
    expect((await run(['check', join(dir, 'safe.sql'), '--config', cycleA])).code).toBe(2);

    const badBaseline = join(dir, 'bad-baseline.json');
    await writeFile(badBaseline, '[]');
    expect((await run(['check', join(dir, 'safe.sql'), '--baseline', badBaseline])).code).toBe(2);

    const badPlugin = join(dir, 'bad-plugin.mjs');
    await writeFile(badPlugin, 'export default { id: "X" };');
    expect((await run(['check', join(dir, 'safe.sql'), '--plugin', badPlugin])).code).toBe(2);
  });

  it('merges extended configs and applies exclude and overrides', async () => {
    const mono = join(dir, 'mono');
    await mkdir(mono, { recursive: true });
    await writeFile(join(mono, 'a.sql'), 'ALTER TABLE users ADD COLUMN bio text;\n');
    await writeFile(join(mono, 'b.sql'), 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
    await writeFile(join(mono, 'c.sql'), 'DROP TABLE old_events;\n');

    const baseConfig = join(dir, 'org-policy.json');
    const childConfig = join(dir, 'child.json');
    await writeFile(baseConfig, JSON.stringify({ failOn: 'never', rules: { MS005: 'error' } }));
    await writeFile(childConfig, JSON.stringify({ extends: './org-policy.json', exclude: ['**/a.sql'] }));

    const filtered = await run(['check', mono, '--config', childConfig, '--format', 'json']);
    const payload = JSON.parse(filtered.out) as { files: Array<{ file: string }> };
    expect(payload.files).toHaveLength(2);
    expect(payload.files.map((entry) => entry.file).join(' ')).not.toContain('a.sql');

    const overrideConfig = join(dir, 'override.json');
    await writeFile(
      overrideConfig,
      JSON.stringify({
        failOn: 'critical',
        overrides: [{ files: ['**/b.sql'], rules: { MS001: 'off' } }],
      }),
    );
    const overridden = await run(['check', mono, '--config', overrideConfig, '--format', 'json']);
    const overriddenPayload = JSON.parse(overridden.out) as {
      files: Array<{ file: string; report: { findings: Array<{ ruleId: string }> } }>;
    };
    const bad = overriddenPayload.files.find((entry) => entry.file.includes('b.sql'));
    expect(bad?.report.findings.map((finding) => finding.ruleId)).not.toContain('MS001');
  });

  it('lists rules as JSON', async () => {
    const result = await run(['rules', '--format', 'json']);
    const rules = JSON.parse(result.out) as Array<{ id: string; slug: string }>;
    expect(rules).toHaveLength(RULES.length);
    expect(rules[0]).toHaveProperty('id');
    expect(rules[0]).toHaveProperty('slug');
  });

  it('loads custom rule plugins', async () => {
    const pluginPath = join(dir, 'acme-plugin.mjs');
    const dropFile = join(dir, 'drop.sql');
    await writeFile(dropFile, 'DROP TABLE old_events;\n');
    await writeFile(
      pluginPath,
      `export default {
  id: 'ACME001',
  slug: 'no-drop-table',
  title: 'ACME forbids DROP TABLE',
  severity: 'critical',
  category: 'data-loss',
  summary: 'Company policy: never drop tables.',
  evaluate: ({ operations }) =>
    operations.filter((op) => op.kind === 'drop_table').map((op) => ({ op, message: 'No DROP TABLE.' })),
};\n`,
    );
    const result = await run(['check', dropFile, '--plugin', pluginPath, '--format', 'json']);
    const report = JSON.parse(result.out) as { findings: Array<{ ruleId: string }> };
    expect(report.findings.map((finding) => finding.ruleId)).toContain('ACME001');
    expect(result.code).toBe(1);
  });

  it('diagnoses the local setup with doctor', async () => {
    const healthy = await run(['doctor', migrations]);
    expect(healthy.code).toBe(0);
    expect(healthy.out).toContain('LockLint doctor');
    expect(healthy.out).toContain(`Node ${process.version}`);
    expect(healthy.out).toContain('Git repository');
    expect(healthy.out).toContain('migration files found');

    const badConfig = join(dir, 'bad-doctor.json');
    await writeFile(badConfig, 'nope');
    const broken = await run(['doctor', '--config', badConfig]);
    expect(broken.code).toBe(1);
    expect(broken.out).toContain('✗');
  });

  it('returns 2 for usage and IO errors', async () => {
    expect((await run(['check'])).code).toBe(2);
    expect((await run(['check', join(dir, 'missing.sql')])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--pg', '99'])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--format', 'xml'])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--nope'])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--baseline', join(dir, 'missing-baseline.json')])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--plugin', join(dir, 'missing-plugin.mjs')])).code).toBe(2);
    expect((await run(['unknown'])).code).toBe(2);
    expect((await run(['rules', '--format'])).code).toBe(2);
    expect((await run(['doctor', '--config'])).code).toBe(2);
    expect((await run(['doctor', '--bogus'])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--format'])).code).toBe(2);
  });

  it('expands glob patterns directly and supports -- end-of-options', async () => {
    const globbed = await run(['check', join(migrations, '*.sql'), '--format', 'json']);
    expect(globbed.code).toBe(1);
    const payload = JSON.parse(globbed.out) as { files: Array<{ file: string }> };
    expect(payload.files).toHaveLength(2);

    const dashFile = join(dir, '-leading-dash.sql');
    await writeFile(dashFile, 'ALTER TABLE users ADD COLUMN bio text;\n');
    expect((await run(['check', '--', dashFile])).code).toBe(0);
  });

  it('validates config policy fields so typos never silently disable checks', async () => {
    for (const bad of [
      { failOn: 'urgent' },
      { postgresVersion: 99 },
      { tableSizeHint: 'massive' },
      { rules: { MS001: 'ignore' } },
      { overrides: [{ files: ['*.sql'], failOn: 'typo' }] },
    ]) {
      const cfg = join(dir, `invalid-${Math.random().toString(36).slice(2)}.json`);
      await writeFile(cfg, JSON.stringify(bad));
      expect((await run(['check', join(dir, 'safe.sql'), '--config', cfg])).code).toBe(2);
    }
  });

  it('emits structured empty output for --changed-from with 0 changed files', async () => {
    const sarif = await run(['check', '--changed-from', 'origin/main', '--format', 'sarif'], {
      listChangedSql: async () => [],
    });
    expect(sarif.code).toBe(0);
    const parsed = JSON.parse(sarif.out) as { version: string; runs: Array<{ results: unknown[] }> };
    expect(parsed.version).toBe('2.1.0');
    expect(parsed.runs).toHaveLength(1);
    expect(parsed.runs[0]?.results).toEqual([]);

    const json = await run(['check', '--changed-from', 'origin/main', '--format', 'json'], {
      listChangedSql: async () => [],
    });
    expect(JSON.parse(json.out)).toEqual({ schemaVersion: 1, files: [] });

    const junit = await run(['check', '--changed-from', 'origin/main', '--format', 'junit'], {
      listChangedSql: async () => [],
    });
    expect(junit.out).toContain('<testsuites>');

    const html = await run(['check', '--changed-from', 'origin/main', '--format', 'html'], {
      listChangedSql: async () => [],
    });
    expect(html.out).toContain('<!doctype html>');
  });

  it('filters --changed-from with ./ prefixes and globs, and supports rules --format=json', async () => {
    const res = await run(['check', './db/migrate/*.sql', '--changed-from', 'origin/main', '--no-config', '--format', 'json'], {
      listChangedSql: async () => ['db/migrate/001.sql', 'other/002.sql'],
      readFile: async () => 'ALTER TABLE users ADD COLUMN bio text;\n',
    });
    expect(res.code).toBe(0);
    const parsed = JSON.parse(res.out) as { summary: { passesPolicy: boolean } };
    expect(parsed.summary.passesPolicy).toBe(true);

    const rulesEq = await run(['rules', '--format=json']);
    expect(rulesEq.code).toBe(0);
    expect(JSON.parse(rulesEq.out)).toHaveLength(RULES.length);

    const help = await run(['--help']);
    expect(help.out).toContain('locklint help');
    expect(help.out.toLowerCase()).not.toContain('migrasafe');
  });

  it('handles --fix-out when two offending statements share one line', async () => {
    const oneLine = join(dir, 'same-line.sql');
    const outPath = join(dir, 'same-line-fixed.sql');
    await writeFile(oneLine, 'CREATE INDEX i1 ON a (x); CREATE INDEX i2 ON b (y);\n');
    const res = await run(['check', oneLine, '--fix-out', outPath]);
    expect(res.code).toBe(0);
    const fixed = await readFile(outPath, 'utf8');
    expect(fixed).toContain('CREATE INDEX CONCURRENTLY i1 ON a (x);');
    expect(fixed).toContain('CREATE INDEX CONCURRENTLY i2 ON b (y);');
  });

  it('formats multi-file Markdown with an overall summary and nested headings', async () => {
    const res = await run(['check', migrations, '--format', 'markdown']);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/^# LockLint report\n\n\*\*2 files\*\*/);
    expect(res.out).toContain('## `');
    expect(res.out).toContain('### 1. [CRITICAL] MS001');
  });

  it('preserves an untouched statement sharing a line with a rewritten one', async () => {
    const file = join(dir, 'same-line-keep.sql');
    const outPath = join(dir, 'same-line-keep-fixed.sql');
    await writeFile(
      file,
      'ALTER TABLE keep ADD COLUMN fine text; ALTER TABLE users ADD COLUMN plan text NOT NULL;\n',
    );
    const res = await run(['check', file, '--fix-out', outPath]);
    expect(res.code).toBe(0);
    const fixed = await readFile(outPath, 'utf8');
    expect(fixed).toContain('ALTER TABLE keep ADD COLUMN fine text;');
    expect(fixed).toContain('VALIDATE CONSTRAINT');
  });

  it('keeps CRLF line endings in --fix-out output', async () => {
    const file = join(dir, 'crlf.sql');
    const outPath = join(dir, 'crlf-fixed.sql');
    await writeFile(
      file,
      'ALTER TABLE keep ADD COLUMN fine text;\r\nALTER TABLE users ADD COLUMN plan text NOT NULL;\r\n',
    );
    await run(['check', file, '--fix-out', outPath]);
    const fixed = await readFile(outPath, 'utf8');
    expect(fixed).toContain('ALTER TABLE keep ADD COLUMN fine text;\r\n');
    expect(fixed.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('matches baseline entries whether invoked with absolute or relative paths', async () => {
    const file = join(dir, 'danger.sql');
    const relativeFile = relative(process.cwd(), file);
    expect(relativeFile).not.toBe(file);

    const absoluteBaseline = join(dir, 'absolute-baseline.json');
    expect((await run(['check', file, '--write-baseline', absoluteBaseline])).code).toBe(0);
    expect((await run(['check', relativeFile, '--baseline', absoluteBaseline])).code).toBe(0);

    const relativeBaseline = join(dir, 'relative-baseline.json');
    expect((await run(['check', relativeFile, '--write-baseline', relativeBaseline])).code).toBe(0);
    expect((await run(['check', file, '--baseline', relativeBaseline])).code).toBe(0);
  });

  it('rejects invalid plugin findings with exit 2 instead of crashing', async () => {
    const dangerFile = join(dir, 'danger.sql');
    const badSeverity = join(dir, 'plugin-bad-severity.mjs');
    await writeFile(
      badSeverity,
      `export default {
  id: 'BADSEV', slug: 'bad-sev', title: 'Bad severity', severity: 'high', category: 'hygiene', summary: 'x',
  evaluate: () => [{ op: { statementIndex: 0, line: 1, kind: 'other', raw: 'x', inTransaction: false, details: {} }, message: 'bad', severity: 'urgent' }],
};
`,
    );
    const severity = await run(['check', dangerFile, '--plugin', badSeverity]);
    expect(severity.code).toBe(2);
    expect(severity.err).toContain('BADSEV');
    expect(severity.err).toContain('urgent');

    const noOp = join(dir, 'plugin-no-op.mjs');
    await writeFile(
      noOp,
      `export default {
  id: 'NOOP', slug: 'no-op', title: 'No op', severity: 'high', category: 'hygiene', summary: 'x',
  evaluate: () => [{ message: 'missing op' }],
};
`,
    );
    const missing = await run(['check', dangerFile, '--plugin', noOp]);
    expect(missing.code).toBe(2);
    expect(missing.err).toContain('NOOP');
    expect(missing.err).toContain('op');
  });

  it('matches --changed-from files for absolute and relative inputs', async () => {
    const absoluteDir = migrations;
    const relativeDir = relative(process.cwd(), absoluteDir);
    const absoluteChanged = [join(migrations, '001_ok.sql'), join(migrations, '002_bad.sql')];

    const absoluteInput = await run(['check', absoluteDir, '--changed-from', 'origin/main', '--format', 'json'], {
      listChangedSql: async () => absoluteChanged,
    });
    expect((JSON.parse(absoluteInput.out) as { files: unknown[] }).files).toHaveLength(2);

    const relativeInput = await run(['check', relativeDir, '--changed-from', 'origin/main', '--format', 'json'], {
      listChangedSql: async () => absoluteChanged.map((file) => relative(process.cwd(), file)),
    });
    expect((JSON.parse(relativeInput.out) as { files: unknown[] }).files).toHaveLength(2);

    const crossInput = await run(['check', relativeDir, '--changed-from', 'origin/main', '--format', 'json'], {
      listChangedSql: async () => absoluteChanged,
    });
    expect((JSON.parse(crossInput.out) as { files: unknown[] }).files).toHaveLength(2);
  });

  it('warns on stderr when --changed-from matches no files', async () => {
    const res = await run(['check', 'nothing/**/*.sql', '--changed-from', 'origin/main'], {
      listChangedSql: async () => ['db/migrate/001.sql'],
    });
    expect(res.code).toBe(0);
    expect(res.err).toContain('No changed migration files');
    expect(res.out).toContain('No changed migration files');
  });

  it('applies exclude and overrides to absolute inputs', async () => {
    const root = await mkdtemp(join(process.cwd(), 'locklint-absolute-'));
    try {
      await mkdir(join(root, 'mono'), { recursive: true });
      await writeFile(join(root, 'mono', 'a.sql'), 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
      await writeFile(join(root, 'mono', 'b.sql'), 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
      const configPath = join(root, 'config.json');
      await writeFile(
        configPath,
        JSON.stringify({
          exclude: [`${basename(root)}/mono/a.sql`],
          overrides: [{ files: [`${basename(root)}/mono/b.sql`], failOn: 'never' }],
        }),
      );
      const res = await run(['check', join(root, 'mono', 'a.sql'), '--config', configPath]);
      expect(res.code).toBe(0);
      expect(res.err).toContain('No .sql migration files found');

      const override = await run(['check', join(root, 'mono', 'b.sql'), '--config', configPath, '--format', 'json']);
      expect(override.code).toBe(0);
      const report = JSON.parse(override.out) as { summary: { passesPolicy: boolean } };
      expect(report.summary.passesPolicy).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('emits repo-relative POSIX SARIF URIs and a synthetic name for stdin', async () => {
    const root = await mkdtemp(join(process.cwd(), 'locklint-sarif-'));
    try {
      const file = join(root, 'm.sql');
      await writeFile(file, 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
      const res = await run(['check', file, '--format', 'sarif']);
      const sarif = JSON.parse(res.out) as {
        runs: Array<{ results: Array<{ locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }> }> }>;
      };
      const uri = sarif.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri;
      expect(uri).toBe(`${basename(root)}/m.sql`);
      expect(uri).not.toContain('\\');
      expect(uri).not.toMatch(/^[A-Za-z]:/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }

    const stdin = await run(['check', '-', '--format', 'sarif'], {
      readStdin: () => Promise.resolve('ALTER TABLE users ADD COLUMN plan text NOT NULL;'),
    });
    const stdinSarif = JSON.parse(stdin.out) as {
      runs: Array<{ results: Array<{ locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }> }> }>;
    };
    expect(stdinSarif.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri).toBe('stdin.sql');
  });

  it('rejects UTF-16 input instead of silently passing', async () => {
    const file = join(dir, 'utf16.sql');
    await writeFile(file, Buffer.from('\uFEFFALTER TABLE users ADD COLUMN plan text NOT NULL;\r\n', 'utf16le'));
    const res = await run(['check', file]);
    expect(res.code).toBe(2);
    expect(res.err).toMatch(/UTF-16|UTF-8/);
  });

  it('confines symlink traversal to the input root, stays loop-safe, and accepts .SQL case-insensitively on win32/darwin', async () => {
    const root = await mkdtemp(join(tmpdir(), 'locklint-scan-'));
    const outside = await mkdtemp(join(tmpdir(), 'locklint-outside-'));
    try {
      await mkdir(join(root, 'sub'), { recursive: true });
      await mkdir(join(root, 'inside'), { recursive: true });
      await writeFile(join(root, 'a.sql'), 'ALTER TABLE users ADD COLUMN bio text;\n');
      await writeFile(join(root, 'sub', 'b.SQL'), 'ALTER TABLE users ADD COLUMN bio text;\n');
      await writeFile(join(root, 'inside', 'inside.sql'), 'ALTER TABLE users ADD COLUMN bio text;\n');
      await writeFile(join(outside, 'secret.sql'), 'ALTER TABLE secrets ADD COLUMN token text;\n');

      let linked = true;
      try {
        const type = process.platform === 'win32' ? 'junction' : 'dir';
        await symlink(root, join(root, 'loop'), type);
        await symlink(root, join(root, 'inside-alias'), type);
        await symlink(outside, join(root, 'external'), type);
      } catch {
        linked = false;
      }

      const res = await run(['check', root, '--format', 'json']);
      const payload = JSON.parse(res.out) as { files: Array<{ file: string }> };
      const names = payload.files.map((entry) => entry.file);
      // The loop must terminate and the same file must not be listed twice.
      expect(names.length).toBeLessThan(10);
      if (process.platform === 'win32' || process.platform === 'darwin') {
        expect(names.some((name) => name.endsWith('b.SQL'))).toBe(true);
      }
      if (linked) {
        // Symlinks inside the root are followed; junctions escaping it are not scanned.
        expect(names.some((name) => name.endsWith('inside.sql'))).toBe(true);
        expect(names.some((name) => name.endsWith('secret.sql'))).toBe(false);
        expect(res.out).not.toContain('secrets');
      }
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('treats empty and fully excluded scans as a clean pass', async () => {
    const emptyDir = join(dir, 'empty-dir');
    await mkdir(emptyDir, { recursive: true });
    const empty = await run(['check', emptyDir]);
    expect(empty.code).toBe(0);
    expect(empty.err).toContain('No .sql migration files found');

    const excludeAll = join(dir, 'exclude-all.json');
    await writeFile(excludeAll, JSON.stringify({ exclude: ['**/*.sql'] }));
    const excluded = await run(['check', migrations, '--config', excludeAll]);
    expect(excluded.code).toBe(0);
  });

  it('rejects files and stdin above the engine SQL byte limit', async () => {
    const file = join(dir, 'oversized.sql');
    const oversized = `-- ${'x'.repeat(MAX_SQL_BYTES)}\nALTER TABLE users ADD COLUMN bio text;\n`;
    await writeFile(file, oversized);

    const fromFile = await run(['check', file]);
    expect(fromFile.code).toBe(2);
    expect(fromFile.err).toContain('oversized.sql');
    expect(fromFile.err).toContain(String(MAX_SQL_BYTES));

    const fromStdin = await run(['check', '-'], { readStdin: () => Promise.resolve(oversized) });
    expect(fromStdin.code).toBe(2);
    expect(fromStdin.err).toContain('stdin');
    expect(fromStdin.err).toContain(String(MAX_SQL_BYTES));

    // A normal migration is unaffected.
    expect((await run(['check', join(dir, 'safe.sql')])).code).toBe(0);
  });

  it('supports --table-stats and --framework flags and validates invalid inputs', async () => {
    const idxFile = join(dir, 'tiny-idx.sql');
    await writeFile(idxFile, 'CREATE INDEX idx_flags ON feature_flags (key);\n');
    const statsFile = join(dir, 'table-stats.json');
    await writeFile(statsFile, JSON.stringify({ feature_flags: 25, users: 12_000_000 }));

    const tiny = await run(['check', idxFile, '--table-stats', statsFile, '--format', 'json']);
    expect(tiny.code).toBe(0);
    const tinyReport = JSON.parse(tiny.out) as { findings: Array<{ ruleId: string; severity: string }> };
    expect(tinyReport.findings.find((f) => f.ruleId === 'MS005')?.severity).toBe('medium');

    const badStats = join(dir, 'bad-stats.json');
    await writeFile(badStats, JSON.stringify({ users: -5 }));
    expect((await run(['check', idxFile, '--table-stats', badStats])).code).toBe(2);
    expect((await run(['check', idxFile, '--table-stats', join(dir, 'missing-stats.json')])).code).toBe(2);

    const concurrentFile = join(dir, 'concurrent-prisma.sql');
    await writeFile(concurrentFile, 'CREATE INDEX CONCURRENTLY idx_u ON users (email);\n');
    const prisma = await run(['check', concurrentFile, '--framework', 'prisma', '--format', 'json']);
    expect(prisma.code).toBe(1);
    const prismaReport = JSON.parse(prisma.out) as { findings: Array<{ ruleId: string }> };
    expect(prismaReport.findings.map((f) => f.ruleId)).toContain('MS006');

    expect((await run(['check', concurrentFile, '--framework', 'unknown'])).code).toBe(2);
  });
});
