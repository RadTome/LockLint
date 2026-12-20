import { describe, expect, it } from 'vitest';
import { analyzeSql, formatMarkdown, formatSarif, formatSarifBatch } from '@locklint/engine';

const SQL = `BEGIN;
ALTER TABLE users ADD COLUMN plan text NOT NULL;
CREATE INDEX idx_users_plan ON users (plan);
ALTER TABLE orders ADD CONSTRAINT orders_user_fk FOREIGN KEY (user_id) REFERENCES users (id);
COMMIT;`;

describe('report formatters', () => {
  const report = analyzeSql(SQL);

  it('renders a useful Markdown report', () => {
    const md = formatMarkdown(report);
    expect(md).toContain('# LockLint report');
    expect(md).toContain(`Score: ${report.summary.score}/100`);
    expect(md).toContain('MS001');
    expect(md).toContain('ACCESS EXCLUSIVE');
    expect(md).toContain('```sql');
    expect(md).toContain('Policy: FAIL');
  });

  it('renders valid SARIF 2.1.0', () => {
    const sarif = JSON.parse(formatSarif(report, 'db\\migrate\\042_add_plan.sql')) as {
      version: string;
      runs: Array<{
        tool: { driver: { name: string; rules: unknown[] } };
        results: Array<{
          ruleId: string;
          locations: Array<{ physicalLocation: { artifactLocation: { uri: string } } }>;
        }>;
      }>;
    };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]?.tool.driver.name).toBe('LockLint');
    expect(sarif.runs[0]?.results.length).toBe(report.findings.length);
    expect(sarif.runs[0]?.results.map((r) => r.ruleId)).toContain('MS001');
    expect(sarif.runs[0]?.tool.driver.rules.length).toBeGreaterThan(0);
    expect(sarif.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation.uri).toBe(
      'db/migrate/042_add_plan.sql',
    );
  });

  it('keeps the public output contract stable', () => {
    expect({ ...report, engineVersion: 'x' }).toMatchSnapshot();
    expect(JSON.parse(formatSarif({ ...report, engineVersion: 'x' }, 'db/migrate/001.sql'))).toMatchSnapshot();
    expect(formatMarkdown(report)).toMatchSnapshot();
  });

  it('handles a clean report', () => {
    const clean = analyzeSql('ALTER TABLE users ADD COLUMN bio text;');
    expect(formatMarkdown(clean)).toContain('No findings');
    const sarif = JSON.parse(formatSarif(clean)) as { runs: Array<{ results: unknown[] }> };
    expect(sarif.runs[0]?.results).toEqual([]);
  });

  it('merges multiple files into a single SARIF run and includes custom plugin rules', () => {
    const plugin = {
      id: 'ACME001',
      slug: 'no-drop',
      title: 'No DROP TABLE',
      severity: 'critical' as const,
      category: 'data-loss' as const,
      summary: 'Never drop tables.',
      evaluate: ({ operations }: { operations: Array<{ kind: string }> }) =>
        operations.filter((op) => op.kind === 'drop_table').map((op) => ({ op, message: 'No DROP TABLE.' })),
    };
    const r1 = analyzeSql('DROP TABLE legacy;', { plugins: [plugin as never], policy: { rules: { MS013: 'warn' } } });
    const r2 = analyzeSql('ALTER TABLE users ADD COLUMN plan text NOT NULL;');
    const batch = JSON.parse(
      formatSarifBatch([
        { file: 'db/001.sql', report: r1 },
        { file: 'db/002.sql', report: r2 },
      ]),
    ) as {
      runs: Array<{
        tool: { driver: { rules: Array<{ id: string }> } };
        results: Array<{ ruleId: string; level: string }>;
        properties: { files: number };
      }>;
    };
    expect(batch.runs).toHaveLength(1);
    expect(batch.runs[0]?.properties.files).toBe(2);
    expect(batch.runs[0]?.tool.driver.rules.map((r) => r.id)).toContain('ACME001');
    expect(batch.runs[0]?.results.find((r) => r.ruleId === 'MS013')?.level).toBe('warning');

    const empty = JSON.parse(formatSarifBatch([])) as { runs: Array<{ results: unknown[] }> };
    expect(empty.runs).toHaveLength(1);
    expect(empty.runs[0]?.results).toEqual([]);
  });
});
