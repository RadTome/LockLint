import { describe, expect, it } from 'vitest';
import { analyzeSql, buildInlineFix, buildRewrite } from '@locklint/engine';
import type { AnalyzeOptions, Operation, RulePlugin } from '@locklint/engine';

function ruleIds(sql: string, options: AnalyzeOptions = {}): string[] {
  return analyzeSql(sql, options).findings.map((f) => f.ruleId);
}

describe('rule catalog coverage', () => {
  const positive: Array<{ id: string; sql: string; options?: AnalyzeOptions }> = [
    { id: 'MS001', sql: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;' },
    { id: 'MS002', sql: 'ALTER TABLE sessions ADD COLUMN token uuid DEFAULT gen_random_uuid();' },
    { id: 'MS003', sql: 'ALTER TABLE events ALTER COLUMN id TYPE bigint;' },
    { id: 'MS004', sql: 'ALTER TABLE invoices ALTER COLUMN total SET NOT NULL;' },
    { id: 'MS005', sql: 'CREATE INDEX idx_orders_customer ON orders (customer_id);' },
    { id: 'MS006', sql: 'BEGIN; CREATE INDEX CONCURRENTLY idx_users_email ON users (email); COMMIT;' },
    { id: 'MS007', sql: 'ALTER TABLE orders ADD CONSTRAINT fk FOREIGN KEY (customer_id) REFERENCES customers (id);' },
    { id: 'MS008', sql: 'ALTER TABLE accounts ADD CONSTRAINT chk CHECK (balance >= 0);' },
    { id: 'MS009', sql: 'ALTER TABLE users ADD CONSTRAINT uq UNIQUE (email);' },
    { id: 'MS010', sql: 'DROP INDEX idx_orders_legacy;' },
    { id: 'MS011', sql: 'ALTER TABLE users RENAME COLUMN email TO email_address;' },
    { id: 'MS012', sql: 'ALTER TABLE users DROP COLUMN legacy_flag;' },
    { id: 'MS013', sql: 'DROP TABLE old_events;' },
    { id: 'MS014', sql: 'TRUNCATE audit_log;' },
    { id: 'MS015', sql: 'VACUUM FULL users;' },
    { id: 'MS016', sql: 'UPDATE users SET active = true WHERE active IS NULL;' },
    { id: 'MS017', sql: 'DELETE FROM sessions;' },
    { id: 'MS018', sql: 'REINDEX TABLE orders;' },
    { id: 'MS019', sql: 'CREATE INDEX idx ON orders (customer_id);' },
    { id: 'MS020', sql: 'BEGIN; ALTER TABLE orders ADD COLUMN note text NOT NULL; CREATE INDEX idx ON orders (note); COMMIT;' },
    { id: 'MS021', sql: 'ALTER TABLE items ADD COLUMN total numeric GENERATED ALWAYS AS (price * qty) STORED;' },
    { id: 'MS022', sql: 'ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;' },
    { id: 'MS023', sql: 'ALTER TABLE events SET TABLESPACE fast_ssd;' },
    { id: 'MS024', sql: "ALTER TABLE users ADD COLUMN plan text NOT NULL DEFAULT 'free';" },
    { id: 'MS025', sql: "ALTER TABLE events ATTACH PARTITION events_2026 FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');" },
    { id: 'MS026', sql: 'CREATE EXTENSION pg_stat_statements;' },
    { id: 'MS027', sql: 'CREATE UNIQUE INDEX users_email_key ON users (email);' },
    { id: 'MS028', sql: 'ALTER TABLE orders DROP CONSTRAINT orders_customer_fk;' },
    { id: 'MS029', sql: 'INSERT INTO user_stats SELECT user_id, count(*) FROM events GROUP BY user_id;' },
    { id: 'MS030', sql: 'ALTER TABLE users ADD COLUMN bio text, ALTER COLUMN id TYPE bigint;' },
    { id: 'MS031', sql: 'LOCK TABLE users IN ACCESS EXCLUSIVE MODE;' },
    { id: 'MS032', sql: 'REFRESH MATERIALIZED VIEW daily_stats;' },
    { id: 'MS033', sql: "BEGIN; ALTER TYPE order_status ADD VALUE 'refunded'; COMMIT;", options: { postgresVersion: 11 } },
    { id: 'MS034', sql: 'ALTER TABLE events SET UNLOGGED;' },
    { id: 'MS035', sql: 'ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;' },
    { id: 'MS036', sql: 'CREATE TABLE public.audit_events (event_type text NOT NULL, payload jsonb);' },
    { id: 'MS037', sql: "SET lock_timeout = '0'; ALTER TABLE users ADD COLUMN bio text;" },
  ];

  it.each(positive)('$id triggers on a representative migration', ({ id, sql, options }) => {
    expect(ruleIds(sql, options)).toContain(id);
  });

  it('has exactly 37 unique rules', () => {
    expect(positive).toHaveLength(37);
    expect(new Set(positive.map((p) => p.id)).size).toBe(37);
  });
});

describe('safe patterns do not trigger their rule', () => {
  const cases: Array<{ id: string; sql: string; options?: AnalyzeOptions }> = [
    { id: 'MS001', sql: 'ALTER TABLE t ADD COLUMN x text;' },
    { id: 'MS002', sql: 'ALTER TABLE t ADD COLUMN x timestamptz DEFAULT now();' },
    { id: 'MS004', sql: 'ALTER TABLE t ALTER COLUMN x DROP NOT NULL;' },
    { id: 'MS005', sql: 'CREATE INDEX CONCURRENTLY idx ON t (x);' },
    { id: 'MS006', sql: 'CREATE INDEX CONCURRENTLY idx ON t (x);' },
    { id: 'MS007', sql: 'ALTER TABLE t ADD CONSTRAINT fk FOREIGN KEY (a) REFERENCES b (id) NOT VALID;' },
    { id: 'MS008', sql: 'ALTER TABLE t ADD CONSTRAINT c CHECK (a > 0) NOT VALID;' },
    { id: 'MS009', sql: 'ALTER TABLE t ADD CONSTRAINT uq UNIQUE USING INDEX uq_idx;' },
    { id: 'MS010', sql: 'DROP INDEX CONCURRENTLY idx;' },
    { id: 'MS016', sql: 'UPDATE t SET x = 1 WHERE id < 100 LIMIT 10;' },
    { id: 'MS017', sql: 'DELETE FROM sessions WHERE expired_at < now();' },
    { id: 'MS018', sql: 'REINDEX TABLE CONCURRENTLY t;' },
    { id: 'MS019', sql: "SET lock_timeout = '5s'; CREATE INDEX idx ON t (x);" },
    { id: 'MS021', sql: 'ALTER TABLE t ADD COLUMN x text;' },
    { id: 'MS024', sql: 'ALTER TABLE t ADD COLUMN x text DEFAULT \'free\';' },
    { id: 'MS025', sql: 'ALTER TABLE t DETACH PARTITION p CONCURRENTLY;' },
    {
      id: 'MS035',
      sql: 'ALTER TABLE public.docs ENABLE ROW LEVEL SECURITY; CREATE POLICY p_sel ON public.docs FOR SELECT USING (true);',
    },
    { id: 'MS036', sql: 'CREATE TABLE public.items (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text);' },
    { id: 'MS036', sql: 'CREATE TEMP TABLE scratch (name text);' },
    { id: 'MS036', sql: 'CREATE TABLE events_2026 PARTITION OF events FOR VALUES FROM (1) TO (2);' },
    { id: 'MS037', sql: "SET lock_timeout = '5s'; ALTER TABLE users ADD COLUMN bio text;" },
  ];

  it.each(cases)('$id stays quiet for a safe variant', ({ id, sql, options }) => {
    expect(ruleIds(sql, options)).not.toContain(id);
  });
});

describe('severity and context', () => {
  it('escalates slow operations on large tables', () => {
    const medium = analyzeSql('CREATE INDEX idx ON t (x);');
    const large = analyzeSql('CREATE INDEX idx ON t (x);', { tableSizeHint: 'large' });
    const mediumFinding = medium.findings.find((f) => f.ruleId === 'MS005');
    const largeFinding = large.findings.find((f) => f.ruleId === 'MS005');
    expect(mediumFinding?.severity).toBe('high');
    expect(largeFinding?.severity).toBe('critical');
    expect(largeFinding?.message).toContain('large');
  });

  it('marks pre-11 NOT NULL DEFAULT columns as critical', () => {
    const sql = "ALTER TABLE t ADD COLUMN x int NOT NULL DEFAULT 0;";
    expect(analyzeSql(sql, { postgresVersion: 10 }).findings.find((f) => f.ruleId === 'MS024')?.severity).toBe('critical');
    expect(analyzeSql(sql, { postgresVersion: 15 }).findings.find((f) => f.ruleId === 'MS024')?.severity).toBe('info');
  });

  it('flags CONCURRENTLY inside a transaction for DROP INDEX, REINDEX, and DETACH PARTITION too', () => {
    expect(ruleIds('BEGIN; DROP INDEX CONCURRENTLY idx; COMMIT;')).toContain('MS006');
    expect(ruleIds('BEGIN; REINDEX TABLE CONCURRENTLY orders; COMMIT;')).toContain('MS006');
    expect(ruleIds('BEGIN; ALTER TABLE events DETACH PARTITION events_2025 CONCURRENTLY; COMMIT;')).toContain('MS006');
  });

  it('generates nullable-first expand/contract rewrite for MS002 when NOT NULL is set', () => {
    const report = analyzeSql('ALTER TABLE sessions ADD COLUMN token uuid NOT NULL DEFAULT gen_random_uuid();');
    const ms002 = report.findings.find((f) => f.ruleId === 'MS002');
    expect(ms002?.rewrite).toContain('ALTER TABLE sessions ADD COLUMN token uuid;');
    expect(ms002?.rewrite).not.toContain('ADD COLUMN token uuid NOT NULL;');
    expect(ms002?.rewrite).toContain('VALIDATE CONSTRAINT');

    const withNestedDefault = analyzeSql("ALTER TABLE t ADD COLUMN c text DEFAULT coalesce(random()::text, 'not null');");
    const ms002Nested = withNestedDefault.findings.find((f) => f.ruleId === 'MS002');
    expect(ms002Nested?.rewrite).toContain('ALTER TABLE t ADD COLUMN c text;');
    expect(ms002Nested?.rewrite).not.toContain("ADD COLUMN c text not null'");

    const withExprUnique = analyzeSql('ALTER TABLE users ADD CONSTRAINT uq UNIQUE (lower(email));');
    const ms009 = withExprUnique.findings.find((f) => f.ruleId === 'MS009');
    expect(ms009?.rewrite).toContain('ON users (lower(email));');
  });

  it('generates safe rewrites for MS031 through MS034', () => {
    expect(analyzeSql('LOCK TABLE users IN ACCESS EXCLUSIVE MODE;').findings.find((f) => f.ruleId === 'MS031')?.rewrite).toContain('lock_timeout');
    expect(analyzeSql('REFRESH MATERIALIZED VIEW daily_stats;').findings.find((f) => f.ruleId === 'MS032')?.rewrite).toContain('CONCURRENTLY');
    expect(
      analyzeSql("BEGIN; ALTER TYPE order_status ADD VALUE 'refunded'; COMMIT;", { postgresVersion: 11 }).findings.find((f) => f.ruleId === 'MS033')?.rewrite,
    ).toContain('ALTER TYPE order_status');
    expect(analyzeSql('ALTER TABLE events SET UNLOGGED;').findings.find((f) => f.ruleId === 'MS034')?.rewrite).toContain('CREATE UNLOGGED TABLE');
  });

  it('generates a safe rewrite for the most dangerous findings', () => {
    const report = analyzeSql('ALTER TABLE users ADD COLUMN plan text NOT NULL;');
    const finding = report.findings.find((f) => f.ruleId === 'MS001');
    expect(finding?.rewrite).toContain('ADD COLUMN plan text');
    expect(finding?.rewrite).toContain('VALIDATE CONSTRAINT');
    expect(finding?.lock?.level).toBe('ACCESS EXCLUSIVE');
  });

  it('attaches lock metadata to every lock-related finding', () => {
    const report = analyzeSql('BEGIN; ALTER TABLE t ADD COLUMN x int NOT NULL; CREATE INDEX i ON t (x); COMMIT;');
    const lockFindings = report.findings.filter((f) => ['MS001', 'MS005', 'MS020'].includes(f.ruleId));
    expect(lockFindings.length).toBeGreaterThanOrEqual(3);
    expect(lockFindings.every((f) => Boolean(f.lock?.level))).toBe(true);
  });
});

describe('inline constraints, false positives and context', () => {
  it('does not flag NOT NULL that only appears inside a CHECK body', () => {
    const ids = ruleIds('ALTER TABLE users ADD COLUMN email text CHECK (email IS NOT NULL);');
    expect(ids).not.toContain('MS001');
    expect(ids).not.toContain('MS019');
  });

  it('still flags a real NOT NULL column without a default', () => {
    expect(ruleIds('ALTER TABLE users ADD COLUMN email text NOT NULL;')).toContain('MS001');
  });

  it('flags serial and inline UNIQUE / PRIMARY KEY / REFERENCES', () => {
    expect(ruleIds('ALTER TABLE users ADD COLUMN id serial;')).toContain('MS002');
    expect(ruleIds('ALTER TABLE users ADD COLUMN email text UNIQUE;')).toContain('MS009');
    expect(ruleIds('ALTER TABLE users ADD COLUMN id int PRIMARY KEY;')).toContain('MS009');
    expect(ruleIds('ALTER TABLE orders ADD COLUMN customer_id int REFERENCES customers (id);')).toContain('MS007');
  });

  it('treats ON DELETE SET DEFAULT as a NOT NULL scan, not a default', () => {
    const sql = 'ALTER TABLE t ADD COLUMN c int NOT NULL REFERENCES u(id) ON DELETE SET DEFAULT;';
    const report = analyzeSql(sql);
    const ids = report.findings.map((f) => f.ruleId);
    expect(ids).toContain('MS001');
    expect(ids).not.toContain('MS024');
    expect(report.findings.find((f) => f.ruleId === 'MS007')?.rewrite).toContain('ON DELETE SET DEFAULT');
  });

  it('keeps nextval string literals intact in the MS002 rewrite', () => {
    const report = analyzeSql("ALTER TABLE t ADD COLUMN c text DEFAULT nextval('s');");
    const ms002 = report.findings.find((f) => f.ruleId === 'MS002');
    expect(ms002?.rewrite).toBe(`-- 1. Add the column without its volatile default:
ALTER TABLE t ADD COLUMN c text;

-- 2. Backfill in batches, then re-attach the default for new rows:
UPDATE t SET c = nextval('s') WHERE c IS NULL;
ALTER TABLE t ALTER COLUMN c SET DEFAULT nextval('s');`);
  });

  it('never rewrites EXCLUDE as UNIQUE', () => {
    const report = analyzeSql(
      'ALTER TABLE bookings ADD CONSTRAINT no_overlap EXCLUDE USING gist (room WITH =, during WITH &&);',
    );
    const ms009 = report.findings.find((f) => f.ruleId === 'MS009');
    expect(ms009).toBeDefined();
    expect(ms009?.rewrite).not.toContain('UNIQUE');
    expect(ms009?.rewrite).toContain('EXCLUDE USING gist');
  });

  it('preserves quoted and mixed-case identifiers in rewrites', () => {
    const report = analyzeSql('ALTER TABLE "User Events" ADD COLUMN "Email" text NOT NULL;');
    const ms001 = report.findings.find((f) => f.ruleId === 'MS001');
    expect(ms001?.rewrite).toContain('ALTER TABLE "User Events" ADD COLUMN "Email" text;');
    expect(ms001?.rewrite).toContain('CHECK ("Email" IS NOT NULL)');

    const fk = analyzeSql(
      'ALTER TABLE orders ADD CONSTRAINT "Order FK" FOREIGN KEY (customer_id) REFERENCES customers (id);',
    );
    expect(fk.findings.find((f) => f.ruleId === 'MS007')?.rewrite).toContain('CONSTRAINT "Order FK"');
  });

  it('recognizes LOCK without the TABLE keyword', () => {
    expect(ruleIds('LOCK users IN ACCESS EXCLUSIVE MODE;')).toContain('MS031');
  });

  it('flags VACUUM and REFRESH MATERIALIZED VIEW CONCURRENTLY inside a transaction', () => {
    expect(ruleIds('BEGIN; VACUUM t; COMMIT;')).toContain('MS006');
    expect(ruleIds('BEGIN; REFRESH MATERIALIZED VIEW CONCURRENTLY mv; COMMIT;')).toContain('MS006');
    expect(ruleIds('VACUUM t;')).not.toContain('MS006');
  });
});

describe('rewrites stay executable', () => {
  it('emits exactly one statement terminator per rewrite statement', () => {
    const base: Operation = {
      statementIndex: 0,
      line: 1,
      kind: 'drop_constraint',
      raw: 'DROP CONSTRAINT users_plan_nn;',
      table: 'users',
      constraintName: 'users_plan_nn;',
      inTransaction: false,
      details: {},
    };
    const dropped = buildRewrite('MS028', base);
    expect(dropped).toBe('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_plan_nn;');
    expect(dropped).not.toContain(';;');

    expect(
      buildRewrite('MS007', {
        ...base,
        kind: 'add_constraint',
        column: 'plan',
        raw: 'ADD CONSTRAINT users_plan_fk FOREIGN KEY (plan) REFERENCES plans (id);',
        constraintName: 'users_plan_fk;',
      }),
    ).not.toContain(';;');

    expect(
      buildRewrite('MS030', { ...base, kind: 'add_column', raw: 'ADD COLUMN x int;', constraintName: undefined }),
    ).toBe(`-- Split each action into its own statement so locks are as short as possible:
ALTER TABLE users ADD COLUMN x int;`);
  });

  it('keeps the full ALTER TABLE statement in the MS019 rewrite', () => {
    const report = analyzeSql('ALTER TABLE users ADD COLUMN plan text NOT NULL;');
    const finding = report.findings.find((f) => f.ruleId === 'MS019');
    expect(finding?.rewrite).toContain("SET lock_timeout = '5s';");
    expect(finding?.rewrite).toContain('ALTER TABLE users ADD COLUMN plan text NOT NULL;');
  });
});

describe('custom rule plugins', () => {
  const plugin: RulePlugin = {
    id: 'ACME001',
    slug: 'no-drop-table',
    title: 'ACME forbids DROP TABLE',
    severity: 'critical',
    category: 'data-loss',
    summary: 'Company policy: never drop tables in a migration.',
    evaluate: ({ operations }) =>
      operations
        .filter((op) => op.kind === 'drop_table')
        .map((op) => ({ op, message: `ACME policy: ${op.table ?? 'table'} must not be dropped.` })),
  };

  it('adds plugin findings through scoring and policy', () => {
    const report = analyzeSql('DROP TABLE old_events;', { plugins: [plugin] });
    const finding = report.findings.find((f) => f.ruleId === 'ACME001');
    expect(finding?.severity).toBe('critical');
    expect(finding?.docsSlug).toBe('no-drop-table');
    expect(report.summary.passesPolicy).toBe(false);
  });

  it('survives a broken plugin', () => {
    const broken: RulePlugin = {
      ...plugin,
      evaluate: () => {
        throw new Error('boom');
      },
    };
    const report = analyzeSql('DROP TABLE old_events;', { plugins: [broken] });
    expect(report.findings.map((f) => f.ruleId)).toContain('MS013');
  });
});

describe('v1.1.0 smart analysis features', () => {
  it('suppresses lock warnings on tables created earlier in the same migration', () => {
    const sql = `
      CREATE TABLE public.widgets (id bigint PRIMARY KEY);
      ALTER TABLE public.widgets ADD COLUMN name text NOT NULL;
      CREATE INDEX widgets_name_idx ON public.widgets (name);
    `;
    const ids = ruleIds(sql);
    expect(ids).not.toContain('MS001');
    expect(ids).not.toContain('MS005');
    expect(ids).not.toContain('MS019');

    // FK referencing an existing table still triggers MS007.
    const withExistingFk = `
      CREATE TABLE public.widgets (id bigint PRIMARY KEY, user_id bigint);
      ALTER TABLE public.widgets ADD CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES public.users (id);
    `;
    expect(ruleIds(withExistingFk)).toContain('MS007');

    // CONCURRENTLY inside a transaction still fails in Postgres.
    const concurrentInTx = `
      BEGIN;
      CREATE TABLE widgets (id int PRIMARY KEY);
      CREATE INDEX CONCURRENTLY idx_w ON widgets (id);
      COMMIT;
    `;
    expect(ruleIds(concurrentInTx)).toContain('MS006');
  });

  it('uses per-table stats to escalate hot tables and de-escalate tiny tables', () => {
    const sql = 'CREATE INDEX idx_t ON public.target (col);';
    const tiny = analyzeSql(sql, { tableStats: { target: 40 } }).findings.find((f) => f.ruleId === 'MS005');
    const hot = analyzeSql(sql, { tableStats: { target: 15_000_000 } }).findings.find((f) => f.ruleId === 'MS005');
    expect(tiny?.severity).toBe('medium');
    expect(tiny?.message).toContain('small');
    expect(hot?.severity).toBe('critical');
    expect(hot?.message).toContain('15,000,000');
  });

  it('detects framework-implied transactional CONCURRENTLY violations (MS006)', () => {
    const concurrent = 'CREATE INDEX CONCURRENTLY idx_u ON users (email);';
    expect(ruleIds(concurrent)).not.toContain('MS006');
    const prismaReport = analyzeSql(concurrent, { framework: 'prisma' });
    const ms006 = prismaReport.findings.find((f) => f.ruleId === 'MS006');
    expect(ms006?.message).toContain('prisma-migrate-disable-transaction');

    const disabled = '-- prisma-migrate-disable-transaction\nCREATE INDEX CONCURRENTLY idx_u ON users (email);';
    expect(ruleIds(disabled, { framework: 'prisma' })).not.toContain('MS006');

    expect(ruleIds(concurrent, { framework: 'flyway' })).toContain('MS006');
    expect(ruleIds(concurrent, { framework: 'rails' })).toContain('MS006');
    expect(ruleIds(concurrent, { framework: 'drizzle' })).toContain('MS006');
    expect(ruleIds(concurrent, { framework: 'supabase' })).not.toContain('MS006');
  });

  it('detects excessive lock_timeout values and generates MS035-MS037 rewrites', () => {
    expect(ruleIds("SET lock_timeout = '5min';")).toContain('MS037');
    expect(ruleIds("SET LOCAL lock_timeout = '60s';")).toContain('MS037');
    expect(ruleIds("SET lock_timeout = '10s';")).not.toContain('MS037');

    expect(analyzeSql('ALTER TABLE docs ENABLE ROW LEVEL SECURITY;').findings.find((f) => f.ruleId === 'MS035')?.rewrite).toContain('CREATE POLICY');
    expect(analyzeSql('CREATE TABLE items (name text);').findings.find((f) => f.ruleId === 'MS036')?.rewrite).toContain('PRIMARY KEY');
    expect(analyzeSql("SET lock_timeout = '0';").findings.find((f) => f.ruleId === 'MS037')?.rewrite).toBe("SET lock_timeout = '5s';");
  });

  it('generates zero-placeholder single-line inlineFix suggestions', () => {
    expect(buildInlineFix('MS005', 'CREATE INDEX idx_a ON a (x);')).toBe('CREATE INDEX CONCURRENTLY idx_a ON a (x);');
    expect(buildInlineFix('MS027', 'CREATE UNIQUE INDEX idx_a ON a (x);')).toBe('CREATE UNIQUE INDEX CONCURRENTLY idx_a ON a (x);');
    expect(buildInlineFix('MS010', 'DROP INDEX idx_a;')).toBe('DROP INDEX CONCURRENTLY idx_a;');
    expect(buildInlineFix('MS018', 'REINDEX TABLE orders;')).toBe('REINDEX TABLE CONCURRENTLY orders;');
    expect(buildInlineFix('MS018', 'REINDEX TABLE orders;', { postgresVersion: 11 })).toBeUndefined();
    expect(buildInlineFix('MS037', "SET LOCAL lock_timeout = '0';")).toBe("SET LOCAL lock_timeout = '5s';");
    expect(buildInlineFix('MS001', 'ALTER TABLE users ADD COLUMN plan text NOT NULL;')).toBeUndefined();
    expect(buildInlineFix('MS005', 'CREATE INDEX idx_a\n  ON a (x);')).toBeUndefined();
  });
});
