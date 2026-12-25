import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_SQL_BYTES } from '@locklint/engine';
import {
  collapseRewritesInMarkdown,
  COMMENT_FOOTER,
  COMMENT_MARKER,
  detectDefaultMigrationPaths,
  detectFramework,
  encodePlaygroundLink,
  formatGithubOutputs,
  getInput,
  parseAddedDiffLines,
  parseBoolInput,
  parseCommentMode,
  runAction,
  truncateMarkdown,
} from '../src/action.js';
import type { ActionIO } from '../src/action.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

let workspace: string;
let dbMigrate: string;
let spacedDir: string;
let backendDir: string;

beforeAll(async () => {
  workspace = await mkdtemp(join(tmpdir(), 'locklint-action-'));
  dbMigrate = join(workspace, 'db', 'migrate');
  spacedDir = join(workspace, 'my migrations');
  backendDir = join(workspace, 'backend');

  await mkdir(dbMigrate, { recursive: true });
  await mkdir(spacedDir, { recursive: true });
  await mkdir(join(backendDir, 'db', 'migrate'), { recursive: true });

  await writeFile(join(dbMigrate, '001_safe.sql'), 'ALTER TABLE users ADD COLUMN bio text;\n');
  await writeFile(join(dbMigrate, '002_danger.sql'), 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
  await writeFile(join(dbMigrate, '003_info.sql'), "ALTER TABLE users ADD COLUMN tier text NOT NULL DEFAULT 'free';\n");
  await writeFile(join(spacedDir, '01 space test.sql'), 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
  await writeFile(
    join(backendDir, 'db', 'migrate', '001_backend.sql'),
    'ALTER TABLE orders ADD COLUMN total int NOT NULL;\n',
  );
  await writeFile(
    join(backendDir, '.locklint.json'),
    JSON.stringify({ failOn: 'critical', tableSizeHint: 'large', rules: { MS001: 'warn' } }),
  );
  await writeFile(
    join(workspace, 'acme-plugin.mjs'),
    `export default {
  id: 'ACME001',
  slug: 'no-drop',
  title: 'No DROP TABLE',
  severity: 'critical',
  category: 'data-loss',
  summary: 'Never drop tables.',
  evaluate: ({ operations }) =>
    operations.filter((op) => op.kind === 'drop_table').map((op) => ({ op, message: 'No DROP TABLE.' })),
};\n`,
  );
  await writeFile(join(dbMigrate, '004_drop.sql'), 'DROP TABLE legacy_audit;\n');
});

afterAll(async () => {
  await rm(workspace, { recursive: true, force: true });
});

async function runWithEnv(
  envOverrides: Record<string, string>,
  ioOverrides: Partial<ActionIO> = {},
): Promise<{
  exitCode: number;
  outputs: Record<string, string>;
  logs: string;
  githubOutput: string;
  stepSummary: string;
}> {
  const scratch = await mkdtemp(join(tmpdir(), 'locklint-action-run-'));
  const outputFile = join(scratch, 'github-output.txt');
  const summaryFile = join(scratch, 'step-summary.md');
  await writeFile(outputFile, '');
  await writeFile(summaryFile, '');
  const logs: string[] = [];

  try {
    const result = await runAction({
      cwd: workspace,
      env: {
        GITHUB_WORKSPACE: workspace,
        GITHUB_OUTPUT: outputFile,
        GITHUB_STEP_SUMMARY: summaryFile,
        ...envOverrides,
      },
      out: (line) => logs.push(line),
      ...ioOverrides,
    });
    const githubOutput = await readFile(outputFile, 'utf8');
    const stepSummary = await readFile(summaryFile, 'utf8');
    return {
      exitCode: result.exitCode,
      outputs: result.outputs,
      logs: logs.join('\n'),
      githubOutput,
      stepSummary,
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

describe('GitHub Action helpers', () => {
  it('reads both hyphenated and underscored INPUT_ env vars', () => {
    expect(getInput({ 'INPUT_FAIL-ON': ' critical ' }, 'fail-on')).toBe('critical');
    expect(getInput({ INPUT_FAIL_ON: 'low' }, 'fail-on')).toBe('low');
    expect(parseBoolInput({ 'INPUT_NO-INFO': 'true' }, 'no-info', false)).toBe(true);
    expect(parseBoolInput({ 'INPUT_NO-INFO': 'false' }, 'no-info', true)).toBe(false);
    expect(parseBoolInput({}, 'no-info', true)).toBe(true);
    expect(() => parseBoolInput({ 'INPUT_NO-INFO': 'maybe' }, 'no-info', false)).toThrow(/Invalid boolean/);
  });

  it('truncates Markdown cleanly and closes unclosed code fences', () => {
    const body = '# Header\n\n```sql\n' + 'ALTER TABLE t ADD COLUMN c text;\n'.repeat(20) + '```\n';
    const truncated = truncateMarkdown(body, 140);
    expect(truncated.length).toBeLessThanOrEqual(140);
    expect(truncated).toContain('_Report truncated._');
    const fenceCount = truncated.split('\n').filter((line) => line.startsWith('```')).length;
    expect(fenceCount % 2).toBe(0);
  });

  it('formats single-line and multiline GITHUB_OUTPUT entries safely', () => {
    const text = formatGithubOutputs({ 'exit-code': '0', multi: 'line1\nline2' });
    expect(text).toContain('exit-code=0');
    expect(text).toMatch(/multi<<LOCKLINT_EOF_[a-f0-9]+\nline1\nline2\nLOCKLINT_EOF_[a-f0-9]+/);
  });
});

describe('GitHub Action runner', () => {
  it('passes a safe migration, writes outputs and job summary', async () => {
    const res = await runWithEnv({
      INPUT_PATH: 'db/migrate/001_safe.sql',
    });
    expect(res.exitCode).toBe(0);
    expect(res.outputs).toMatchObject({
      'exit-code': '0',
      passed: 'true',
      score: '100',
      findings: '0',
      'files-checked': '1',
      report: '',
    });
    expect(res.githubOutput).toContain('exit-code=0');
    expect(res.githubOutput).toContain('passed=true');
    expect(res.stepSummary).toContain('# LockLint report');
    expect(res.stepSummary).toContain('No findings');
  });

  it('fails dangerous migration, emits inline annotations and posts PR comment EVEN ON FAILURE', async () => {
    const eventPath = join(workspace, 'pr-event.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 42, base: { sha: 'abc123', ref: 'main' } } }));

    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
      if (method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ id: 99 }), { status: 201, headers: { 'content-type': 'application/json' } });
    };

    const res = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/002_danger.sql',
        INPUT_COMMENT: 'true',
        'INPUT_GITHUB-TOKEN': 'ghs_test',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'RadToMe/LockLint',
      },
      { fetch: mockFetch },
    );

    expect(res.exitCode).toBe(1);
    expect(res.outputs['exit-code']).toBe('1');
    expect(res.outputs.passed).toBe('false');
    expect(res.logs).toContain('::error file=db/migrate/002_danger.sql,line=1,title=MS001');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.method).toBe('POST');
    expect(calls[1]?.url).toContain('/repos/RadToMe/LockLint/issues/42/comments');
    const posted = JSON.parse(calls[1]!.body!) as { body: string };
    expect(posted.body).toContain(COMMENT_MARKER);
    expect(posted.body).toContain('MS001');
    expect(posted.body).toContain(COMMENT_FOOTER);
  });

  it('updates existing sticky PR comment across pagination and supports pull_request_target', async () => {
    const eventPath = join(workspace, 'pr-target-event.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 7 } }));

    const calls: Array<{ url: string; method: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });
      if (method === 'GET' && !url.includes('page=2')) {
        return new Response(JSON.stringify([{ id: 1, body: 'unrelated' }]), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            link: '<https://ghe.example/api/v3/repos/o/r/issues/7/comments?per_page=100&page=2>; rel="next"',
          },
        });
      }
      if (method === 'GET') {
        return new Response(JSON.stringify([{ id: 555, body: `${COMMENT_MARKER}\nold report` }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ id: 555 }), { status: 200 });
    };

    const res = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/001_safe.sql',
        INPUT_COMMENT: 'true',
        'INPUT_GITHUB-TOKEN': 'ghs_test',
        GITHUB_API_URL: 'https://ghe.example/api/v3',
        GITHUB_EVENT_NAME: 'pull_request_target',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'o/r',
      },
      { fetch: mockFetch },
    );

    expect(res.exitCode).toBe(0);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://ghe.example/api/v3/repos/o/r/issues/7/comments?per_page=100',
      'GET https://ghe.example/api/v3/repos/o/r/issues/7/comments?per_page=100&page=2',
      'PATCH https://ghe.example/api/v3/repos/o/r/issues/comments/555',
    ]);
  });

  it('warns gracefully on HTTP 403 PR comment (fork PR) without failing a passing check', async () => {
    const eventPath = join(workspace, 'pr-403.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 9 } }));

    const mockFetch: typeof fetch = async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify([]), { status: 200 });
      return new Response('Resource not accessible by integration', { status: 403 });
    };

    const res = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/001_safe.sql',
        INPUT_COMMENT: 'true',
        'INPUT_GITHUB-TOKEN': 'ghs_readonly',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'o/r',
      },
      { fetch: mockFetch },
    );

    expect(res.exitCode).toBe(0);
    expect(res.logs).toContain('::warning title=LockLint::Could not post PR comment (HTTP 403)');
  });

  it('preserves .locklint.json settings instead of overwriting them with defaults, and supports working-directory', async () => {
    // backend/.locklint.json sets rules.MS001 = "warn" and failOn = "critical".
    // Without explicit fail-on input, MS001 becomes warn so exit code MUST be 0!
    const res = await runWithEnv({
      'INPUT_WORKING-DIRECTORY': 'backend',
      INPUT_PATH: 'db/migrate/*.sql',
      INPUT_FORMAT: 'sarif',
      INPUT_OUTPUT: 'reports/backend.sarif',
    });

    expect(res.exitCode).toBe(0);
    expect(res.outputs.report).toBe(join(workspace, 'reports', 'backend.sarif'));
    const sarif = JSON.parse(await readFile(join(workspace, 'reports', 'backend.sarif'), 'utf8')) as {
      runs: Array<{
        results: Array<{
          ruleId: string;
          level: string;
          locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }>;
        }>;
      }>;
    };
    expect(sarif.runs).toHaveLength(1);
    const ms001 = sarif.runs[0]!.results.find((r) => r.ruleId === 'MS001');
    expect(ms001?.level).toBe('warning');
    // Repo-relative URI includes working-directory prefix so GitHub Code Scanning resolves it!
    expect(ms001?.locations[0]?.physicalLocation.artifactLocation.uri).toBe('backend/db/migrate/001_backend.sql');
  });

  it('handles paths with spaces, multiple paths, plugins, no-info, and fix', async () => {
    const res = await runWithEnv({
      INPUT_PATH: 'my migrations/01 space test.sql\ndb/migrate/004_drop.sql',
      INPUT_PLUGINS: 'acme-plugin.mjs',
      'INPUT_FAIL-ON': 'never',
      'INPUT_NO-INFO': 'true',
      INPUT_FIX: 'true',
      INPUT_ANNOTATIONS: 'false',
      INPUT_SUMMARY: 'false',
    });
    expect(res.exitCode).toBe(0);
    expect(res.outputs['files-checked']).toBe('2');
    expect(res.logs).toContain('ACME001');
    expect(res.logs).toContain('VALIDATE CONSTRAINT');
    expect(res.logs).not.toContain('::error file=');
    expect(res.stepSummary).toBe('');
  });

  it('writes valid empty SARIF and updates stale PR comment when 0 files match', async () => {
    const eventPath = join(workspace, 'pr-empty.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 12 } }));

    let patched = false;
    const mockFetch: typeof fetch = async (_input, init) => {
      if ((init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify([{ id: 88, body: `${COMMENT_MARKER}\nold fail` }]), { status: 200 });
      }
      patched = true;
      return new Response(JSON.stringify({ id: 88 }), { status: 200 });
    };

    const res = await runWithEnv(
      {
        INPUT_PATH: 'nonexistent/**/*.sql',
        INPUT_FORMAT: 'sarif',
        INPUT_OUTPUT: 'nested/empty.sarif',
        INPUT_COMMENT: 'true',
        'INPUT_GITHUB-TOKEN': 'ghs_test',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'o/r',
      },
      { fetch: mockFetch },
    );

    expect(res.exitCode).toBe(0);
    expect(res.outputs['exit-code']).toBe('0');
    expect(res.outputs['files-checked']).toBe('0');
    expect(res.outputs.report).toBe(join(workspace, 'nested', 'empty.sarif'));
    expect(patched).toBe(true);

    const sarif = JSON.parse(await readFile(join(workspace, 'nested', 'empty.sarif'), 'utf8')) as {
      version: string;
      runs: Array<{ results: unknown[] }>;
    };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs).toHaveLength(1);
    expect(sarif.runs[0]?.results).toEqual([]);

    const failEmpty = await runWithEnv({
      INPUT_PATH: 'nonexistent/**/*.sql',
      'INPUT_FAIL-ON-EMPTY': 'true',
      INPUT_ANNOTATIONS: 'false',
    });
    expect(failEmpty.exitCode).toBe(1);
    expect(failEmpty.outputs['exit-code']).toBe('1');
    expect(failEmpty.outputs.passed).toBe('false');
    expect(failEmpty.outputs.score).toBe('0');
    expect(failEmpty.logs).toContain('::error title=LockLint::');
    expect(failEmpty.logs).not.toContain('::warning');
  });

  it('supports absolute glob paths with working-directory set', async () => {
    const absGlob = join(dbMigrate, '*.sql');
    const res = await runWithEnv({
      'INPUT_WORKING-DIRECTORY': 'backend',
      INPUT_PATH: absGlob,
      'INPUT_FAIL-ON': 'never',
      INPUT_ANNOTATIONS: 'false',
    });
    expect(res.exitCode).toBe(0);
    expect(res.outputs['files-checked']).toBe('4');
  });

  it('resolves changed-from=auto from PR base sha with origin/ref fallback', async () => {
    const eventPath = join(workspace, 'pr-changed.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 3, base: { sha: 'deadbeef', ref: 'main' } } }));

    const seenRefs: string[] = [];
    const res = await runWithEnv(
      {
        'INPUT_CHANGED-FROM': 'auto',
        INPUT_PATH: 'db/migrate/*.sql',
        GITHUB_EVENT_PATH: eventPath,
      },
      {
        listChangedSql: async (ref) => {
          seenRefs.push(ref);
          if (ref === 'deadbeef') throw new Error('unknown revision');
          return ['db/migrate/001_safe.sql', 'other/ignored.sql'];
        },
      },
    );

    expect(seenRefs).toEqual(['deadbeef', 'origin/main']);
    expect(res.exitCode).toBe(0);
    expect(res.outputs['files-checked']).toBe('1');
  });

  it('rejects invalid Action inputs with exit code 2 and writes outputs', async () => {
    const badFormat = await runWithEnv({ INPUT_FORMAT: 'yaml' });
    expect(badFormat.exitCode).toBe(2);
    expect(badFormat.outputs['exit-code']).toBe('2');
    expect(badFormat.logs).toContain('::error title=LockLint::Invalid format');

    const badFailOn = await runWithEnv({ 'INPUT_FAIL-ON': 'urgent' });
    expect(badFailOn.exitCode).toBe(2);

    const badPg = await runWithEnv({ 'INPUT_POSTGRES-VERSION': '42' });
    expect(badPg.exitCode).toBe(2);

    const badSize = await runWithEnv({ 'INPUT_TABLE-SIZE': 'gigantic' });
    expect(badSize.exitCode).toBe(2);

    const badDir = await runWithEnv({ 'INPUT_WORKING-DIRECTORY': 'does-not-exist' });
    expect(badDir.exitCode).toBe(2);
  });

  it('executes the bundled action/index.mjs end-to-end as a Node subprocess', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'locklint-bundle-e2e-'));
    const ghOut = join(scratch, 'out.txt');
    const ghSum = join(scratch, 'sum.md');
    await writeFile(ghOut, '');
    await writeFile(ghSum, '');

    try {
      const stdout = execFileSync(process.execPath, [join(ROOT, 'action', 'index.mjs')], {
        cwd: workspace,
        encoding: 'utf8',
        env: {
          ...process.env,
          GITHUB_WORKSPACE: workspace,
          GITHUB_OUTPUT: ghOut,
          GITHUB_STEP_SUMMARY: ghSum,
          INPUT_PATH: 'db/migrate/001_safe.sql',
        },
      });
      expect(stdout).toContain('Policy: PASS');
      expect(await readFile(ghOut, 'utf8')).toContain('passed=true');
      expect(await readFile(ghSum, 'utf8')).toContain('# LockLint report');
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it('handles policy overlay, baseline suppression, exclude/overrides, comma-separated paths, and no-config', async () => {
    const policyPath = join(workspace, 'overlay-policy.json');
    await writeFile(policyPath, JSON.stringify({ failOn: 'never', exclude: ['**/004_drop.sql'] }));

    const baselinePath = join(workspace, 'action-baseline.json');
    await writeFile(
      baselinePath,
      JSON.stringify({
        version: 1,
        files: {
          'db/migrate/002_danger.sql': [
            { ruleId: 'MS001', line: 1 },
            { ruleId: 'MS019', line: 1 },
          ],
        },
      }),
    );

    const commaRes = await runWithEnv({
      INPUT_PATH: 'db/migrate/001_safe.sql, db/migrate/002_danger.sql, db/migrate/004_drop.sql',
      INPUT_POLICY: 'overlay-policy.json',
      INPUT_BASELINE: 'action-baseline.json',
      'INPUT_POSTGRES-VERSION': '15',
      'INPUT_TABLE-SIZE': 'medium',
      INPUT_FORMAT: 'github',
    });
    expect(commaRes.exitCode).toBe(0);
    expect(commaRes.outputs['files-checked']).toBe('2');
    expect(commaRes.outputs.findings).toBe('0');

    // no-config ignores backend/.locklint.json (which made MS001 warn) -> fails with exit 1.
    const noCfg = await runWithEnv({
      'INPUT_WORKING-DIRECTORY': 'backend',
      'INPUT_NO-CONFIG': 'true',
      INPUT_PATH: 'db/migrate/001_backend.sql',
      INPUT_FORMAT: 'markdown',
    });
    expect(noCfg.exitCode).toBe(1);
    expect(noCfg.logs).toContain('# LockLint report');

    // Explicit config override + overrides matching repo-relative path.
    const overrideCfg = join(workspace, 'override-cfg.json');
    await writeFile(
      overrideCfg,
      JSON.stringify({
        failOn: 'high',
        overrides: [{ files: ['backend/db/**'], failOn: 'never' }],
      }),
    );
    const overRes = await runWithEnv({
      'INPUT_WORKING-DIRECTORY': 'backend',
      INPUT_CONFIG: overrideCfg,
      INPUT_PATH: 'db/migrate/001_backend.sql',
    });
    expect(overRes.exitCode).toBe(0);
  });

  it('handles changed-from=auto on push events, GITHUB_BASE_REF, and error cases', async () => {
    const pushEvent = join(workspace, 'push-event.json');
    await writeFile(pushEvent, JSON.stringify({ before: '1111111111111111111111111111111111111111' }));
    const pushRes = await runWithEnv(
      { 'INPUT_CHANGED-FROM': 'auto', GITHUB_EVENT_PATH: pushEvent },
      { listChangedSql: async () => ['db/migrate/001_safe.sql'] },
    );
    expect(pushRes.exitCode).toBe(0);
    expect(pushRes.outputs['files-checked']).toBe('1');

    const zeroEvent = join(workspace, 'zero-event.json');
    await writeFile(zeroEvent, JSON.stringify({ before: '0000000000000000000000000000000000000000' }));
    const zeroRes = await runWithEnv({
      'INPUT_CHANGED-FROM': 'auto',
      INPUT_PATH: 'db/migrate/001_safe.sql',
      GITHUB_EVENT_PATH: zeroEvent,
    });
    expect(zeroRes.exitCode).toBe(0);
    expect(zeroRes.logs).toContain('found no base commit');

    const baseRefRes = await runWithEnv(
      { 'INPUT_CHANGED-FROM': 'auto', GITHUB_BASE_REF: 'main' },
      { listChangedSql: async (ref) => (ref === 'origin/main' ? ['db/migrate/001_safe.sql'] : []) },
    );
    expect(baseRefRes.exitCode).toBe(0);

    const diffErr = await runWithEnv(
      { 'INPUT_CHANGED-FROM': 'origin/main' },
      {
        listChangedSql: async () => {
          throw new Error('git failed');
        },
      },
    );
    expect(diffErr.exitCode).toBe(2);
    expect(diffErr.logs).toContain('Could not list changed files');
  });

  it('handles PR comment error modes (non-PR event, empty token, list 403/500, post 500, network throw)', async () => {
    const nonPr = await runWithEnv({ INPUT_PATH: 'db/migrate/001_safe.sql', INPUT_COMMENT: 'true' });
    expect(nonPr.exitCode).toBe(0);
    expect(nonPr.logs).toContain('Skipping PR comment');

    const eventPath = join(workspace, 'pr-err.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 15 } }));

    const noToken = await runWithEnv({
      INPUT_PATH: 'db/migrate/001_safe.sql',
      INPUT_COMMENT: 'true',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_REPOSITORY: 'o/r',
    });
    expect(noToken.exitCode).toBe(0);
    expect(noToken.logs).toContain('github-token is empty');

    const list403 = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/001_safe.sql',
        INPUT_COMMENT: 'true',
        'INPUT_GITHUB-TOKEN': 'tok',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'o/r',
      },
      { fetch: async () => new Response('denied', { status: 403 }) },
    );
    expect(list403.exitCode).toBe(0);
    expect(list403.logs).toContain('Could not list PR comments (HTTP 403)');

    const list500 = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/001_safe.sql',
        INPUT_COMMENT: 'true',
        'INPUT_GITHUB-TOKEN': 'tok',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'o/r',
      },
      { fetch: async () => new Response('err', { status: 500 }) },
    );
    expect(list500.exitCode).toBe(0);
    expect(list500.logs).toContain('Could not list PR comments (HTTP 500)');

    const post500 = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/001_safe.sql',
        INPUT_COMMENT: 'true',
        'INPUT_GITHUB-TOKEN': 'tok',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'o/r',
      },
      {
        fetch: async (_u, init) =>
          (init?.method ?? 'GET') === 'GET'
            ? new Response(JSON.stringify([]), { status: 200 })
            : new Response('boom', { status: 500 }),
      },
    );
    expect(post500.exitCode).toBe(0);
    expect(post500.logs).toContain('Could not post PR comment (HTTP 500)');

    const netErr = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/001_safe.sql',
        INPUT_COMMENT: 'true',
        'INPUT_GITHUB-TOKEN': 'tok',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'o/r',
      },
      {
        fetch: async () => {
          throw new Error('network down');
        },
      },
    );
    expect(netErr.exitCode).toBe(0);
    expect(netErr.logs).toContain('Could not post PR comment: network down');
  });

  it('reports config, policy, baseline, plugin, and missing-path errors with exit code 2', async () => {
    expect((await runWithEnv({ INPUT_CONFIG: 'nope.json' })).exitCode).toBe(2);
    expect((await runWithEnv({ INPUT_POLICY: 'nope.json' })).exitCode).toBe(2);
    expect((await runWithEnv({ INPUT_PATH: 'db/migrate/001_safe.sql', INPUT_BASELINE: 'nope.json' })).exitCode).toBe(2);
    expect((await runWithEnv({ INPUT_PATH: 'db/migrate/001_safe.sql', INPUT_PLUGINS: 'nope.mjs' })).exitCode).toBe(2);
    expect((await runWithEnv({ INPUT_PATH: 'db/migrate/missing-literal.sql' })).exitCode).toBe(2);
    expect((await runWithEnv({ INPUT_COMMENT: 'not-a-bool' })).exitCode).toBe(2);

    const badBaseline = join(workspace, 'bad-action-baseline.json');
    await writeFile(badBaseline, '{"version": 99}');
    expect((await runWithEnv({ INPUT_PATH: 'db/migrate/001_safe.sql', INPUT_BASELINE: 'bad-action-baseline.json' })).exitCode).toBe(2);

    const badPolicy = join(workspace, 'bad-action-policy.json');
    await writeFile(badPolicy, '{"failOn": "bogus"}');
    expect((await runWithEnv({ INPUT_PATH: 'db/migrate/001_safe.sql', INPUT_POLICY: 'bad-action-policy.json' })).exitCode).toBe(2);
  });

  it('rejects UTF-16 migration files with exit 2', async () => {
    const utf16 = join(workspace, 'utf16.sql');
    await writeFile(utf16, Buffer.from('\uFEFFALTER TABLE users ADD COLUMN plan text NOT NULL;', 'utf16le'));
    const res = await runWithEnv({ INPUT_PATH: 'utf16.sql' });
    expect(res.exitCode).toBe(2);
    expect(res.logs).toMatch(/UTF-16|UTF-8/);
  });

  it('rejects migration files above the engine SQL byte limit with exit 2', async () => {
    const oversized = join(workspace, 'oversized.sql');
    await writeFile(oversized, `-- ${'x'.repeat(MAX_SQL_BYTES)}\nALTER TABLE users ADD COLUMN bio text;\n`);
    const res = await runWithEnv({ INPUT_PATH: 'oversized.sql' });
    expect(res.exitCode).toBe(2);
    expect(res.outputs['exit-code']).toBe('2');
    expect(res.logs).toContain('oversized.sql');
    expect(res.logs).toContain(String(MAX_SQL_BYTES));

    // A normal migration still passes.
    expect((await runWithEnv({ INPUT_PATH: 'db/migrate/001_safe.sql' })).exitCode).toBe(0);
  });

  it('rejects invalid plugin findings with exit 2', async () => {
    const plugin = join(workspace, 'bad-finding-plugin.mjs');
    await writeFile(
      plugin,
      `export default {
  id: 'BADFIND', slug: 'bad-find', title: 'Bad finding', severity: 'high', category: 'hygiene', summary: 'x',
  evaluate: () => [{ op: { statementIndex: 0, line: 1, kind: 'other', raw: 'x', inTransaction: false, details: {} }, message: 'bad', severity: 'urgent' }],
};
`,
    );
    const res = await runWithEnv({
      INPUT_PATH: 'db/migrate/001_safe.sql',
      INPUT_PLUGINS: 'bad-finding-plugin.mjs',
    });
    expect(res.exitCode).toBe(2);
    expect(res.logs).toContain('BADFIND');
  });

  it('returns exit 2 instead of throwing when report, summary or output writes fail', async () => {
    const failingWrite = async () => {
      throw new Error('disk full');
    };

    const reportFail = await runWithEnv(
      { INPUT_PATH: 'db/migrate/001_safe.sql', INPUT_FORMAT: 'sarif', INPUT_OUTPUT: 'reports/x.sarif' },
      { writeFile: failingWrite },
    );
    expect(reportFail.exitCode).toBe(2);

    const summaryFail = await runWithEnv({ INPUT_PATH: 'db/migrate/001_safe.sql' }, { appendFile: failingWrite });
    expect(summaryFail.exitCode).toBe(2);

    const outputsFail = await runWithEnv(
      { INPUT_PATH: 'db/migrate/001_safe.sql', INPUT_SUMMARY: 'false' },
      { appendFile: failingWrite },
    );
    expect(outputsFail.exitCode).toBe(2);
  });

  it('supports comment: on-findings (silent when clean, updates existing comment to All clear)', async () => {
    const eventPath = join(workspace, 'pr-on-findings.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 51 } }));

    // Clean PR with no existing comment -> no POST.
    const cleanCalls: Array<{ method: string }> = [];
    const cleanRes = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/001_safe.sql',
        INPUT_COMMENT: 'on-findings',
        'INPUT_GITHUB-TOKEN': 'ghs_test',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'RadToMe/LockLint',
      },
      {
        fetch: async (_url, init) => {
          const method = init?.method ?? 'GET';
          cleanCalls.push({ method });
          return new Response(JSON.stringify([]), { status: 200 });
        },
      },
    );
    expect(cleanRes.exitCode).toBe(0);
    expect(cleanCalls.map((c) => c.method)).toEqual(['GET']);

    // Clean PR with existing sticky comment -> PATCH to All clear.
    let patchedBody = '';
    const resolvedRes = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/001_safe.sql',
        INPUT_COMMENT: 'on-findings',
        'INPUT_GITHUB-TOKEN': 'ghs_test',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'RadToMe/LockLint',
      },
      {
        fetch: async (_url, init) => {
          const method = init?.method ?? 'GET';
          if (method === 'GET') {
            return new Response(JSON.stringify([{ id: 77, body: `${COMMENT_MARKER}\nold` }]), { status: 200 });
          }
          patchedBody = String((JSON.parse(String(init?.body)) as { body: string }).body);
          return new Response(JSON.stringify({ id: 77 }), { status: 200 });
        },
      },
    );
    expect(resolvedRes.exitCode).toBe(0);
    expect(patchedBody).toContain('All clear');
    expect(patchedBody).toContain(COMMENT_FOOTER);
  });

  it('collapses rewrites in PR comments and includes opt-in playground links', async () => {
    const eventPath = join(workspace, 'pr-ux.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 52 } }));

    let postedBody = '';
    const res = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/002_danger.sql',
        INPUT_COMMENT: 'on-findings',
        'INPUT_PLAYGROUND-LINKS': 'true',
        'INPUT_COLLAPSIBLE-REWRITES': 'true',
        'INPUT_GITHUB-TOKEN': 'ghs_test',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'RadToMe/LockLint',
      },
      {
        fetch: async (_url, init) => {
          if ((init?.method ?? 'GET') === 'GET') return new Response(JSON.stringify([]), { status: 200 });
          postedBody = String((JSON.parse(String(init?.body)) as { body: string }).body);
          return new Response(JSON.stringify({ id: 88 }), { status: 201 });
        },
      },
    );

    expect(res.exitCode).toBe(1);
    expect(postedBody).toContain('<details>');
    expect(postedBody).toContain('<summary>Safer approach (generated SQL rewrite)</summary>');
    expect(postedBody).toContain('https://radtome.github.io/LockLint/analyzer#s=');

    const token = postedBody.split('#s=')[1]!.split(')')[0]!;
    const decoded = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as { v: number; sql: string };
    expect(decoded.v).toBe(1);
    expect(decoded.sql).toContain('ALTER TABLE users ADD COLUMN plan text NOT NULL;');
    expect(encodePlaygroundLink('x'.repeat(9000), { pg: 15, size: 'medium', failOn: 'high', includeInfo: true })).toBeNull();
  });

  it('posts deduplicated 1-click PR review suggestion blocks for safe single-line fixes', async () => {
    const idxFile = join(workspace, 'db', 'migrate', '005_idx.sql');
    await writeFile(idxFile, 'CREATE INDEX idx_orders_user ON orders (user_id);\n');
    const eventPath = join(workspace, 'pr-suggest.json');
    await writeFile(eventPath, JSON.stringify({ pull_request: { number: 53 } }));

    let reviewBody: { event: string; comments: Array<{ path: string; line: number; body: string }> } | undefined;
    const res = await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/005_idx.sql',
        'INPUT_SUGGEST-FIXES': 'true',
        'INPUT_GITHUB-TOKEN': 'ghs_test',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'RadToMe/LockLint',
      },
      {
        fetch: async (url, init) => {
          const u = String(url);
          const method = init?.method ?? 'GET';
          if (method === 'GET' && u.includes('/files')) {
            return new Response(
              JSON.stringify([
                {
                  filename: 'db/migrate/005_idx.sql',
                  patch: '@@ -0,0 +1,1 @@\n+CREATE INDEX idx_orders_user ON orders (user_id);',
                },
              ]),
              { status: 200 },
            );
          }
          if (method === 'GET' && u.includes('/comments')) {
            return new Response(JSON.stringify([]), { status: 200 });
          }
          reviewBody = JSON.parse(String(init?.body)) as typeof reviewBody;
          return new Response(JSON.stringify({ id: 1 }), { status: 200 });
        },
      },
    );

    expect(res.exitCode).toBe(1);
    expect(reviewBody?.event).toBe('COMMENT');
    expect(reviewBody?.comments).toHaveLength(1);
    expect(reviewBody?.comments[0]?.body).toContain('```suggestion\nCREATE INDEX CONCURRENTLY idx_orders_user ON orders (user_id);\n```');

    // Second run deduplicates existing suggestion marker and skips POST.
    let secondPost = false;
    await runWithEnv(
      {
        INPUT_PATH: 'db/migrate/005_idx.sql',
        'INPUT_SUGGEST-FIXES': 'true',
        'INPUT_GITHUB-TOKEN': 'ghs_test',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: 'RadToMe/LockLint',
      },
      {
        fetch: async (url, init) => {
          const u = String(url);
          const method = init?.method ?? 'GET';
          if (method === 'GET' && u.includes('/files')) {
            return new Response(
              JSON.stringify([
                {
                  filename: 'db/migrate/005_idx.sql',
                  patch: '@@ -0,0 +1,1 @@\n+CREATE INDEX idx_orders_user ON orders (user_id);',
                },
              ]),
              { status: 200 },
            );
          }
          if (method === 'GET' && u.includes('/comments')) {
            return new Response(
              JSON.stringify([
                { path: 'db/migrate/005_idx.sql', body: '<!-- locklint-suggestion:MS005:1 -->' },
              ]),
              { status: 200 },
            );
          }
          secondPost = true;
          return new Response('{}', { status: 200 });
        },
      },
    );
    expect(secondPost).toBe(false);
  });

  it('auto-detects frameworks, default migration dirs, comment modes, diff lines, and table-stats', async () => {
    expect(parseCommentMode({})).toBe('off');
    expect(parseCommentMode({ INPUT_COMMENT: 'true' })).toBe('always');
    expect(parseCommentMode({ INPUT_COMMENT: 'on-findings' })).toBe('on-findings');
    expect(() => parseCommentMode({ INPUT_COMMENT: 'bogus' })).toThrow(/Invalid comment mode/);

    expect(collapseRewritesInMarkdown('**Safer approach:**\n\n```sql\nSELECT 1;\n```')).toContain('<details>');
    expect([...parseAddedDiffLines('@@ -1,2 +10,3 @@\n ctx\n-old\n+new\n+new2')]).toEqual([10, 11, 12]);

    const prismaExists = async (p: string) => p.endsWith('prisma/schema.prisma') || p.endsWith('prisma\\schema.prisma');
    expect(await detectFramework('/repo', prismaExists)).toBe('prisma');
    const supabaseExists = async (p: string) => p.endsWith('supabase/config.toml') || p.endsWith('supabase\\config.toml');
    expect(await detectFramework('/repo', supabaseExists)).toBe('supabase');

    const drizzleIsDir = async (p: string) => p.endsWith('drizzle');
    expect(await detectDefaultMigrationPaths('/repo', 'drizzle', drizzleIsDir)).toEqual(['drizzle/**/*.sql']);
    expect(await detectDefaultMigrationPaths('/repo', undefined, async () => false)).toEqual(['db/migrate/**/*.sql']);

    const statsPath = join(workspace, 'action-table-stats.json');
    await writeFile(statsPath, JSON.stringify({ orders: 10 }));
    const res = await runWithEnv({
      INPUT_PATH: 'db/migrate/005_idx.sql',
      'INPUT_TABLE-STATS': 'action-table-stats.json',
      'INPUT_FAIL-ON': 'high',
    });
    expect(res.exitCode).toBe(0);
  });
});
