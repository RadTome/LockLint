import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../src/run.js';
import type { CliIO } from '../src/run.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'migrasafe-cli-'));
  await writeFile(join(dir, 'safe.sql'), 'ALTER TABLE users ADD COLUMN bio text;\n');
  await writeFile(join(dir, 'danger.sql'), 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\n');
  await writeFile(join(dir, 'info.sql'), "ALTER TABLE users ADD COLUMN plan text NOT NULL DEFAULT 'free';\n");
  await writeFile(join(dir, 'policy.json'), JSON.stringify({ failOn: 'high', rules: { MS001: 'off', MS019: 'off' } }));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function capture(): { io: CliIO; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { out: (s) => out.push(s), err: (s) => err.push(s), readFile: (p) => readFile(p, 'utf8') },
    out,
    err,
  };
}

async function run(args: string[]): Promise<{ code: number; out: string; err: string }> {
  const c = capture();
  const code = await main(args, c.io);
  return { code, out: c.out.join('\n'), err: c.err.join('\n') };
}

describe('migrasafe CLI', () => {
  it('prints help and version', async () => {
    const help = await run([]);
    expect(help.code).toBe(0);
    expect(help.out).toContain('Usage:');
    expect((await run(['--version'])).out).toBe('0.1.0');
  });

  it('lists all rules', async () => {
    const result = await run(['rules']);
    expect(result.code).toBe(0);
    expect(result.out.split('\n')).toHaveLength(30);
    expect(result.out).toContain('MS001');
    expect(result.out).toContain('MS030');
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
    expect(md.out).toContain('# MigraSafe report');

    const sarif = await run(['check', join(dir, 'danger.sql'), '--format', 'sarif']);
    expect((JSON.parse(sarif.out) as { version: string }).version).toBe('2.1.0');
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

  it('returns 2 for usage and IO errors', async () => {
    expect((await run(['check'])).code).toBe(2);
    expect((await run(['check', join(dir, 'missing.sql')])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--pg', '99'])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--format', 'xml'])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), '--nope'])).code).toBe(2);
    expect((await run(['check', join(dir, 'safe.sql'), join(dir, 'danger.sql')])).code).toBe(2);
    expect((await run(['unknown'])).code).toBe(2);
  });
});
