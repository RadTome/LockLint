import { describe, expect, it } from 'vitest';
import { analyzeSql, formatMarkdown, formatSarif } from '@locklint/engine';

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
    expect(JSON.parse(formatSarif(report, 'db/migrate/001.sql'))).toMatchSnapshot();
    expect(formatMarkdown(report)).toMatchSnapshot();
  });

  it('handles a clean report', () => {
    const clean = analyzeSql('ALTER TABLE users ADD COLUMN bio text;');
    expect(formatMarkdown(clean)).toContain('No findings');
    const sarif = JSON.parse(formatSarif(clean)) as { runs: Array<{ results: unknown[] }> };
    expect(sarif.runs[0]?.results).toEqual([]);
  });
});
