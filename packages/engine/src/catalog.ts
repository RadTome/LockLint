import type { RuleDoc } from './types.js';

/**
 * The rule catalog is the single source of truth for rule metadata. It powers
 * the analyzer UI, the CLI, and the static SEO guides generated at build time.
 */
export const RULES: RuleDoc[] = [
  {
    id: 'MS001',
    slug: 'add-column-not-null',
    title: 'ADD COLUMN NOT NULL without a default',
    severity: 'critical',
    category: 'rewrite',
    summary: 'Adding a NOT NULL column with no default forces Postgres to scan (and often rewrite) the whole table under an ACCESS EXCLUSIVE lock.',
    why: 'Every existing row must be checked against the new constraint. On a large table the table is unavailable for reads and writes for the entire scan, which can be minutes or hours.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes for the duration of the scan or rewrite.',
    badExample: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;',
    goodExample: `ALTER TABLE users ADD COLUMN plan text;
-- backfill in batches, then:
ALTER TABLE users ADD CONSTRAINT users_plan_nn CHECK (plan IS NOT NULL) NOT VALID;
ALTER TABLE users VALIDATE CONSTRAINT users_plan_nn;
ALTER TABLE users ALTER COLUMN plan SET NOT NULL;
ALTER TABLE users DROP CONSTRAINT users_plan_nn;`,
    seoKeywords: ['postgres add not null column large table', 'alter table add column not null lock', 'postgres add column without default rewrite'],
  },
  {
    id: 'MS002',
    slug: 'volatile-default',
    title: 'ADD COLUMN with a volatile default',
    severity: 'critical',
    category: 'rewrite',
    summary: 'A volatile default (random(), gen_random_uuid(), nextval(), clock_timestamp()) disables the fast-default path and rewrites the entire table.',
    why: 'Postgres 11+ can add a column with a constant default without touching existing rows, but a volatile expression must be evaluated for every row. That is a full table rewrite while holding ACCESS EXCLUSIVE.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes during a full table rewrite.',
    badExample: 'ALTER TABLE sessions ADD COLUMN token uuid DEFAULT gen_random_uuid();',
    goodExample: `ALTER TABLE sessions ADD COLUMN token uuid;
-- backfill in batches with gen_random_uuid(), then:
ALTER TABLE sessions ALTER COLUMN token SET DEFAULT gen_random_uuid();`,
    seoKeywords: ['postgres add column default rewrite', 'gen_random_uuid add column lock', 'postgres volatile default'],
  },
  {
    id: 'MS003',
    slug: 'alter-column-type',
    title: 'Column type change forces a table rewrite',
    severity: 'critical',
    category: 'rewrite',
    summary: 'Changing a column type in a way Postgres cannot do at the metadata level rewrites the table under ACCESS EXCLUSIVE.',
    why: 'int → bigint, text → integer, timestamp → timestamptz and similar casts require every row to be rewritten. The table is fully unavailable until it finishes.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes for the full rewrite.',
    badExample: 'ALTER TABLE events ALTER COLUMN id TYPE bigint;',
    goodExample: `ALTER TABLE events ADD COLUMN id_big bigint;
-- dual-write in the app, backfill in batches, then:
ALTER TABLE events RENAME COLUMN id TO id_old;
ALTER TABLE events RENAME COLUMN id_big TO id;
-- drop id_old after the app no longer reads it`,
    seoKeywords: ['postgres alter column type lock', 'int to bigint rewrite postgres', 'alter table alter column type slow'],
  },
  {
    id: 'MS004',
    slug: 'set-not-null',
    title: 'SET NOT NULL without a validated CHECK',
    severity: 'high',
    category: 'locking',
    summary: 'SET NOT NULL scans the whole table while holding ACCESS EXCLUSIVE unless a validated CHECK constraint proves there are no NULLs.',
    why: 'Postgres must verify every row. Since version 12 it can skip the scan when a validated CHECK (col IS NOT NULL) exists, turning this into a metadata-only change.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes during the scan.',
    badExample: 'ALTER TABLE invoices ALTER COLUMN total SET NOT NULL;',
    goodExample: `ALTER TABLE invoices ADD CONSTRAINT invoices_total_nn CHECK (total IS NOT NULL) NOT VALID;
ALTER TABLE invoices VALIDATE CONSTRAINT invoices_total_nn;
ALTER TABLE invoices ALTER COLUMN total SET NOT NULL;
ALTER TABLE invoices DROP CONSTRAINT invoices_total_nn;`,
    seoKeywords: ['postgres set not null lock', 'postgres set not null large table', 'set not null avoid scan'],
  },
  {
    id: 'MS005',
    slug: 'create-index-non-concurrent',
    title: 'CREATE INDEX without CONCURRENTLY',
    severity: 'high',
    category: 'locking',
    summary: 'A regular CREATE INDEX takes a SHARE lock that blocks writes for the entire index build.',
    why: 'Reads can continue, but every INSERT, UPDATE and DELETE waits. On a busy table the build can take minutes and stall the application.',
    lock: 'SHARE: blocks writes, allows reads, for the whole index build.',
    badExample: 'CREATE INDEX idx_orders_customer ON orders (customer_id);',
    goodExample: `-- Run outside a transaction block:
CREATE INDEX CONCURRENTLY idx_orders_customer ON orders (customer_id);`,
    seoKeywords: ['postgres create index locks table', 'create index concurrently', 'postgres index build blocking writes'],
  },
  {
    id: 'MS006',
    slug: 'concurrently-in-transaction',
    title: 'CONCURRENTLY inside a transaction block',
    severity: 'critical',
    category: 'locking',
    summary: 'CREATE/DROP INDEX CONCURRENTLY cannot run inside a transaction block; the migration will fail after doing partial work.',
    why: 'Concurrent index operations wait for in-flight transactions and use multiple commits internally. Wrapping them in BEGIN/COMMIT is a hard error, and some migration tools run every migration in a transaction by default.',
    lock: 'SHARE UPDATE EXCLUSIVE, but the statement errors out inside a transaction.',
    badExample: `BEGIN;
CREATE INDEX CONCURRENTLY idx_users_email ON users (email);
COMMIT;`,
    goodExample: 'CREATE INDEX CONCURRENTLY idx_users_email ON users (email);',
    seoKeywords: ['create index concurrently transaction', 'cannot run inside a transaction block concurrently', 'postgres concurrent index migration'],
  },
  {
    id: 'MS007',
    slug: 'add-foreign-key',
    title: 'ADD FOREIGN KEY without NOT VALID',
    severity: 'high',
    category: 'locking',
    summary: 'Adding a foreign key validates every row while holding locks on both tables, blocking writes.',
    why: 'The referencing table is scanned to validate existing rows, and the referenced table is locked too. Splitting into NOT VALID + VALIDATE keeps the write block to a metadata change.',
    lock: 'SHARE ROW EXCLUSIVE on the referencing table (ROW SHARE on the referenced one): blocks writes during validation.',
    badExample: 'ALTER TABLE orders ADD CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id);',
    goodExample: `ALTER TABLE orders ADD CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;`,
    seoKeywords: ['postgres add foreign key lock', 'add constraint foreign key not valid', 'postgres foreign key large table'],
  },
  {
    id: 'MS008',
    slug: 'add-check-constraint',
    title: 'ADD CHECK constraint without NOT VALID',
    severity: 'high',
    category: 'locking',
    summary: 'A CHECK constraint added to an existing table scans every row while blocking writes.',
    why: 'Use NOT VALID to add the constraint cheaply, then VALIDATE CONSTRAINT in a separate step. Validation takes a weaker lock and does not block writes.',
    lock: 'SHARE ROW EXCLUSIVE: blocks writes during the validating scan.',
    badExample: 'ALTER TABLE accounts ADD CONSTRAINT positive_balance CHECK (balance >= 0);',
    goodExample: `ALTER TABLE accounts ADD CONSTRAINT positive_balance CHECK (balance >= 0) NOT VALID;
ALTER TABLE accounts VALIDATE CONSTRAINT positive_balance;`,
    seoKeywords: ['postgres add check constraint lock', 'check constraint not valid', 'postgres validate constraint'],
  },
  {
    id: 'MS009',
    slug: 'add-unique-primary-key',
    title: 'ADD UNIQUE or PRIMARY KEY constraint directly',
    severity: 'high',
    category: 'locking',
    summary: 'Adding a UNIQUE or PRIMARY KEY constraint builds an index under a strong lock instead of using a concurrently built index.',
    why: 'The index is built while the ALTER TABLE lock is held. Build it with CREATE UNIQUE INDEX CONCURRENTLY and attach it with USING INDEX, which is a brief metadata operation.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes for the index build.',
    badExample: 'ALTER TABLE users ADD CONSTRAINT users_email_key UNIQUE (email);',
    goodExample: `CREATE UNIQUE INDEX CONCURRENTLY users_email_key ON users (email);
ALTER TABLE users ADD CONSTRAINT users_email_key UNIQUE USING INDEX users_email_key;`,
    seoKeywords: ['postgres add unique constraint lock', 'add primary key using index', 'unique index concurrently constraint'],
  },
  {
    id: 'MS010',
    slug: 'drop-index-non-concurrent',
    title: 'DROP INDEX without CONCURRENTLY',
    severity: 'medium',
    category: 'locking',
    summary: 'A regular DROP INDEX takes ACCESS EXCLUSIVE on the table; DROP INDEX CONCURRENTLY avoids blocking reads and writes.',
    why: 'Dropping an index is fast, but the lock still blocks all queries on the table while it waits for in-flight transactions to finish.',
    lock: 'ACCESS EXCLUSIVE on the table (brief, but can queue behind long queries).',
    badExample: 'DROP INDEX idx_orders_legacy;',
    goodExample: 'DROP INDEX CONCURRENTLY idx_orders_legacy;',
    seoKeywords: ['postgres drop index lock', 'drop index concurrently', 'postgres drop index blocking'],
  },
  {
    id: 'MS011',
    slug: 'rename-column-table',
    title: 'RENAME column or table',
    severity: 'high',
    category: 'compatibility',
    summary: 'Renames are instant in the database but break running application code that still uses the old name.',
    why: 'Old app instances, background jobs, and analytics queries will fail immediately. Use an expand/contract rollout: add the new name, dual-write, backfill, switch reads, then remove the old name.',
    lock: 'ACCESS EXCLUSIVE: brief metadata lock, but a long application-compatibility tail.',
    badExample: 'ALTER TABLE users RENAME COLUMN email TO email_address;',
    goodExample: `ALTER TABLE users ADD COLUMN email_address text;
UPDATE users SET email_address = email WHERE email_address IS NULL; -- batched
-- deploy code that writes both and reads the new column
ALTER TABLE users DROP COLUMN email;`,
    seoKeywords: ['postgres rename column downtime', 'rename table lock', 'postgres rename column migration'],
  },
  {
    id: 'MS012',
    slug: 'drop-column',
    title: 'DROP COLUMN',
    severity: 'medium',
    category: 'data-loss',
    summary: 'Dropping a column is fast and takes a brief lock, but it permanently deletes data and breaks any code still selecting it.',
    why: 'Make sure no deployed code, job, view, or report references the column. Prefer renaming or hiding it first, and take a backup if the data may be needed.',
    lock: 'ACCESS EXCLUSIVE: brief metadata lock.',
    badExample: 'ALTER TABLE users DROP COLUMN legacy_flag;',
    goodExample: `-- after all code stops referencing legacy_flag and a backup exists:
ALTER TABLE users DROP COLUMN IF EXISTS legacy_flag;`,
    seoKeywords: ['postgres drop column lock', 'drop column safe migration', 'postgres drop column if exists'],
  },
  {
    id: 'MS013',
    slug: 'drop-table',
    title: 'DROP TABLE',
    severity: 'critical',
    category: 'data-loss',
    summary: 'DROP TABLE irreversibly destroys the table and its data.',
    why: 'A brief ACCESS EXCLUSIVE lock is the least of the risk. A mistaken or too-early drop is unrecoverable without a backup, and dependent views or code fail immediately.',
    lock: 'ACCESS EXCLUSIVE: brief metadata lock, permanent data loss.',
    badExample: 'DROP TABLE old_events;',
    goodExample: `-- after the data is backed up and nothing references it:
DROP TABLE IF EXISTS old_events;`,
    seoKeywords: ['postgres drop table lock', 'drop table safe migration', 'postgres drop table if exists'],
  },
  {
    id: 'MS014',
    slug: 'truncate',
    title: 'TRUNCATE',
    severity: 'critical',
    category: 'data-loss',
    summary: 'TRUNCATE deletes every row immediately and takes ACCESS EXCLUSIVE.',
    why: 'There is no WHERE clause and no undo. It also resets identity sequences by default and breaks foreign keys unless CASCADE is used.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes while it runs.',
    badExample: 'TRUNCATE audit_log;',
    goodExample: 'DELETE FROM audit_log WHERE created_at < now() - interval \'90 days\'; -- batched',
    seoKeywords: ['postgres truncate lock', 'truncate vs delete', 'postgres truncate migration'],
  },
  {
    id: 'MS015',
    slug: 'vacuum-full-cluster',
    title: 'VACUUM FULL or CLUSTER',
    severity: 'critical',
    category: 'locking',
    summary: 'VACUUM FULL and CLUSTER rewrite the whole table under ACCESS EXCLUSIVE.',
    why: 'These maintenance operations are not online. On a production table they can block all access for a long time. Use pg_repack or schedule a maintenance window.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes during the rewrite.',
    badExample: 'VACUUM FULL users;',
    goodExample: '-- online alternative: pg_repack -t users (outside the migration)',
    seoKeywords: ['vacuum full lock', 'postgres cluster lock', 'vacuum full production'],
  },
  {
    id: 'MS016',
    slug: 'unbatched-backfill',
    title: 'Unbatched backfill UPDATE/DELETE',
    severity: 'high',
    category: 'locking',
    summary: 'A single UPDATE or DELETE over many rows creates long transactions, bloat, and lock contention; batch it.',
    why: 'Even though row-level locks do not block reads, a huge data-modifying statement holds locks on every touched row, bloats the table, and can block DDL and replicas. Batch by primary key with a LIMIT.',
    lock: 'ROW EXCLUSIVE: does not block ordinary reads/writes, but long transactions and row locks cause contention and bloat.',
    badExample: 'UPDATE users SET active = true WHERE active IS NULL;',
    goodExample: `-- repeat until zero rows are updated:
UPDATE users SET active = true
WHERE id IN (SELECT id FROM users WHERE active IS NULL ORDER BY id LIMIT 1000);`,
    seoKeywords: ['postgres backfill large table', 'postgres update batch', 'long running update migration'],
  },
  {
    id: 'MS017',
    slug: 'update-delete-without-where',
    title: 'UPDATE or DELETE without WHERE',
    severity: 'critical',
    category: 'data-loss',
    summary: 'A missing WHERE clause modifies or deletes every row in the table.',
    why: 'This is almost always a bug in a migration or seed script. Even when intentional, it should be an explicit, reviewed decision.',
    lock: 'ROW EXCLUSIVE: locks every row it touches and can run for a very long time.',
    badExample: 'DELETE FROM sessions;',
    goodExample: 'DELETE FROM sessions WHERE expires_at < now();',
    seoKeywords: ['postgres delete without where', 'update without where migration', 'sql missing where clause'],
  },
  {
    id: 'MS018',
    slug: 'reindex-non-concurrent',
    title: 'REINDEX without CONCURRENTLY',
    severity: 'high',
    category: 'locking',
    summary: 'REINDEX takes strong locks; REINDEX CONCURRENTLY (Postgres 12+) avoids blocking writes.',
    why: 'A plain REINDEX locks the index and often the table against writes for the rebuild duration.',
    lock: 'Depends on object; typically SHARE or ACCESS EXCLUSIVE while rebuilding.',
    badExample: 'REINDEX TABLE orders;',
    goodExample: 'REINDEX TABLE CONCURRENTLY orders;',
    seoKeywords: ['postgres reindex lock', 'reindex concurrently', 'postgres reindex table production'],
  },
  {
    id: 'MS019',
    slug: 'missing-lock-timeout',
    title: 'Missing lock_timeout preamble',
    severity: 'medium',
    category: 'hygiene',
    summary: 'A migration with blocking DDL should set lock_timeout so it fails fast instead of queueing behind a long query and blocking everything.',
    why: 'Lock queues are FIFO: once a DDL statement waits for ACCESS EXCLUSIVE, every later query waits behind it too. A short lock_timeout turns a potential outage into a retryable error.',
    lock: 'Applies to any operation that requests a strong table lock.',
    badExample: 'ALTER TABLE users ADD COLUMN plan text;',
    goodExample: `SET lock_timeout = '5s';
SET statement_timeout = '0';
ALTER TABLE users ADD COLUMN plan text;`,
    seoKeywords: ['postgres lock timeout migration', 'lock_timeout best practice', 'postgres ddl lock queue'],
  },
  {
    id: 'MS020',
    slug: 'multiple-blocking-ddl',
    title: 'Multiple blocking DDL statements in one transaction',
    severity: 'medium',
    category: 'locking',
    summary: 'A transaction holding locks across several DDL statements blocks the table for the sum of their durations.',
    why: 'Postgres keeps locks until commit. Even brief ACCESS EXCLUSIVE statements accumulate if the transaction then does a slow backfill or waits on application traffic.',
    lock: 'All locks are held until COMMIT.',
    badExample: `BEGIN;
ALTER TABLE orders ADD COLUMN note text;
CREATE INDEX idx_orders_note ON orders (note);
COMMIT;`,
    goodExample: `ALTER TABLE orders ADD COLUMN note text;
-- separate migration, outside a transaction:
CREATE INDEX CONCURRENTLY idx_orders_note ON orders (note);`,
    seoKeywords: ['postgres migration transaction locks', 'ddl transaction lock', 'postgres lock held until commit'],
  },
  {
    id: 'MS021',
    slug: 'add-generated-column',
    title: 'ADD COLUMN with GENERATED or IDENTITY expression',
    severity: 'high',
    category: 'rewrite',
    summary: 'Adding a generated column or identity to an existing table can rewrite it under ACCESS EXCLUSIVE.',
    why: 'Stored generated columns must be computed for every existing row. Identity adds a sequence-backed default that may still require a rewrite depending on the clause.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes during the rewrite.',
    badExample: 'ALTER TABLE items ADD COLUMN total numeric GENERATED ALWAYS AS (price * qty) STORED;',
    goodExample: `ALTER TABLE items ADD COLUMN total numeric;
-- backfill in batches, maintain with a trigger or application write
ALTER TABLE items ADD COLUMN total numeric GENERATED ALWAYS AS (price * qty) STORED; -- only after backfill`,
    seoKeywords: ['postgres generated column rewrite', 'add identity column lock', 'generated always as stored lock'],
  },
  {
    id: 'MS022',
    slug: 'validate-constraint-large-table',
    title: 'VALIDATE CONSTRAINT on a large table',
    severity: 'medium',
    category: 'locking',
    summary: 'VALIDATE CONSTRAINT scans the table (it does not block writes, but it is long and holds a lock).',
    why: 'It takes SHARE UPDATE EXCLUSIVE, which conflicts with other DDL and maintenance but not with ordinary reads and writes. Plan for the I/O and run it separately from other DDL.',
    lock: 'SHARE UPDATE EXCLUSIVE: does not block normal reads/writes, but conflicts with DDL and VACUUM.',
    badExample: 'ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk; -- on a huge table, in the same transaction as more DDL',
    goodExample: `-- separate migration, monitor duration:
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;`,
    seoKeywords: ['postgres validate constraint lock', 'validate constraint duration', 'postgres validate foreign key large table'],
  },
  {
    id: 'MS023',
    slug: 'set-tablespace',
    title: 'ALTER TABLE SET TABLESPACE',
    severity: 'high',
    category: 'rewrite',
    summary: 'Moving a table to another tablespace physically rewrites it under ACCESS EXCLUSIVE.',
    why: 'Every block is copied to the new location. Use logical replication or partition-by-partition moves for large tables.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes during the copy.',
    badExample: 'ALTER TABLE events SET TABLESPACE fast_ssd;',
    goodExample: '-- online move with logical replication, or accept a maintenance window',
    seoKeywords: ['postgres set tablespace lock', 'alter table set tablespace rewrite', 'move table tablespace online'],
  },
  {
    id: 'MS024',
    slug: 'add-column-not-null-default',
    title: 'ADD COLUMN NOT NULL with a default',
    severity: 'info',
    category: 'locking',
    summary: 'On Postgres 11+ a constant default is fast, but the column is still added under a brief ACCESS EXCLUSIVE lock and the default stays for future rows.',
    why: 'Pre-11 versions rewrite the whole table. On modern versions this is usually safe for small tables, but it still waits for an exclusive lock; use lock_timeout and consider dropping the default after backfill if one-time.',
    lock: 'ACCESS EXCLUSIVE: brief on Postgres 11+ for non-volatile defaults; full rewrite before 11.',
    badExample: 'ALTER TABLE users ADD COLUMN plan text NOT NULL DEFAULT \'free\'; -- before PG 11: rewrite',
    goodExample: `SET lock_timeout = '5s';
ALTER TABLE users ADD COLUMN plan text NOT NULL DEFAULT 'free'; -- PG 11+, metadata-only
-- optional if the default was only for the backfill:
ALTER TABLE users ALTER COLUMN plan DROP DEFAULT;`,
    seoKeywords: ['postgres add column default rewrite version', 'postgres 11 fast default', 'add not null default column'],
  },
  {
    id: 'MS025',
    slug: 'attach-detach-partition',
    title: 'ATTACH or DETACH PARTITION',
    severity: 'high',
    category: 'locking',
    summary: 'Attaching or detaching a partition takes strong locks on the parent and the partition.',
    why: 'ATTACH PARTITION validates the partition bounds and locks both relations. DETACH PARTITION (without CONCURRENTLY) takes ACCESS EXCLUSIVE; DETACH PARTITION CONCURRENTLY reduces the impact.',
    lock: 'ACCESS EXCLUSIVE on the partition, SHARE UPDATE EXCLUSIVE on the parent (varies by operation).',
    badExample: 'ALTER TABLE events ATTACH PARTITION events_2026 PARTITION FOR (2026);',
    goodExample: `-- create a matching CHECK first so ATTACH can skip validation:
ALTER TABLE events_2026 ADD CONSTRAINT events_2026_bounds CHECK (created_at >= '2026-01-01' AND created_at < '2027-01-01');
ALTER TABLE events ATTACH PARTITION events_2026 FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');`,
    seoKeywords: ['postgres attach partition lock', 'detach partition concurrently', 'partition migration lock'],
  },
  {
    id: 'MS026',
    slug: 'create-extension',
    title: 'CREATE EXTENSION',
    severity: 'low',
    category: 'hygiene',
    summary: 'Installing an extension creates objects and can require elevated privileges or a server restart of dependent services.',
    why: 'Most extensions are quick, but some require shared_preload_libraries, take locks, or are not available on managed providers. Verify support before deploying.',
    lock: 'Varies; usually brief locks while creating extension objects.',
    badExample: 'CREATE EXTENSION pg_stat_statements;',
    goodExample: 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements; -- confirm provider support and preload config',
    seoKeywords: ['postgres create extension lock', 'create extension if not exists', 'postgres extension migration'],
  },
  {
    id: 'MS027',
    slug: 'create-unique-index-non-concurrent',
    title: 'CREATE UNIQUE INDEX without CONCURRENTLY',
    severity: 'high',
    category: 'locking',
    summary: 'A non-concurrent unique index blocks writes for the whole build and can fail on duplicate values.',
    why: 'The SHARE lock blocks writes, and the uniqueness check scans the table. Build concurrently, then attach as a constraint if needed.',
    lock: 'SHARE: blocks writes during the build.',
    badExample: 'CREATE UNIQUE INDEX users_email_key ON users (email);',
    goodExample: `-- outside a transaction:
CREATE UNIQUE INDEX CONCURRENTLY users_email_key ON users (email);
ALTER TABLE users ADD CONSTRAINT users_email_key UNIQUE USING INDEX users_email_key;`,
    seoKeywords: ['create unique index concurrently', 'postgres unique index lock', 'unique index migration'],
  },
  {
    id: 'MS028',
    slug: 'drop-constraint',
    title: 'DROP CONSTRAINT',
    severity: 'low',
    category: 'compatibility',
    summary: 'Dropping a constraint is a brief metadata change, but it silently removes integrity guarantees the application may rely on.',
    why: 'Check whether the constraint backs a NOT NULL optimization, a foreign key the app depends on, or a unique index used for lookups. Dropping it does not drop the data problem.',
    lock: 'ACCESS EXCLUSIVE: brief metadata lock.',
    badExample: 'ALTER TABLE orders DROP CONSTRAINT orders_customer_fk;',
    goodExample: 'ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_customer_fk;',
    seoKeywords: ['postgres drop constraint lock', 'drop constraint if exists', 'postgres foreign key drop'],
  },
  {
    id: 'MS029',
    slug: 'long-running-create-table-as',
    title: 'Long-running CREATE TABLE AS or INSERT … SELECT',
    severity: 'medium',
    category: 'hygiene',
    summary: 'A migration that copies or aggregates a large table can run for a long time and hold locks on the target.',
    why: 'The source table is read while the target is written, often in one transaction. That grows WAL, holds snapshots, and blocks DDL on the target.',
    lock: 'Depends on the target: new tables are cheap, but INSERT … SELECT takes ROW EXCLUSIVE and can run long.',
    badExample: 'INSERT INTO user_stats SELECT user_id, count(*) FROM events GROUP BY user_id;',
    goodExample: `-- do it outside the migration, or in batches:
INSERT INTO user_stats (user_id, total)
SELECT user_id, count(*) FROM events WHERE user_id BETWEEN 1 AND 10000 GROUP BY user_id;`,
    seoKeywords: ['postgres insert select long transaction', 'create table as select lock', 'migration data copy locks'],
  },
  {
    id: 'MS030',
    slug: 'multiple-alter-actions',
    title: 'Multiple ALTER TABLE actions hold one lock',
    severity: 'medium',
    category: 'locking',
    summary: 'All actions in a single ALTER TABLE share one lock, held until the entire statement (including slow sub-operations) finishes.',
    why: 'Combining a fast metadata change with a table rewrite means the lock is held for the rewrite. Split actions into separate statements so each lock is as short as possible, and order them deliberately.',
    lock: 'The strongest lock required by any action is held for the whole statement.',
    badExample: 'ALTER TABLE users ADD COLUMN bio text, ALTER COLUMN id TYPE bigint;',
    goodExample: `ALTER TABLE users ADD COLUMN bio text;
-- separate, after planning:
ALTER TABLE users ALTER COLUMN id TYPE bigint;`,
    seoKeywords: ['postgres alter table multiple actions lock', 'alter table lock duration', 'ddl lock one statement'],
  },
  {
    id: 'MS031',
    slug: 'explicit-lock-table',
    title: 'Explicit LOCK TABLE blocks everyone behind it',
    severity: 'high',
    category: 'locking',
    summary: 'LOCK TABLE waits for every conflicting query and then blocks everything queued behind it until the transaction ends.',
    why: 'An explicit lock seems harmless because it only lasts until COMMIT, but the migration transaction may do more work after it. Worse, acquiring the lock means waiting behind long-running queries, and every query that arrives afterwards queues behind the migration: the classic lock-queue incident.',
    lock: 'Depends on the requested mode; ACCESS EXCLUSIVE (the default) blocks reads and writes, SHARE blocks writes, and all modes queue behind existing queries.',
    badExample: 'LOCK TABLE users IN ACCESS EXCLUSIVE MODE;\nUPDATE users SET plan = \'free\';',
    goodExample: `-- Avoid explicit locks in migrations. If you must take one:
SET lock_timeout = '3s';
LOCK TABLE users IN ACCESS EXCLUSIVE MODE;
-- do the work immediately, then COMMIT`,
    seoKeywords: ['postgres lock table migration', 'lock table access exclusive', 'postgres lock queue'],
  },
  {
    id: 'MS032',
    slug: 'refresh-materialized-view',
    title: 'REFRESH MATERIALIZED VIEW blocks the view',
    severity: 'high',
    category: 'locking',
    summary: 'A non-concurrent refresh takes ACCESS EXCLUSIVE on the materialized view; even CONCURRENTLY takes EXCLUSIVE and scans the whole view.',
    why: 'Every reader of the materialized view waits until the refresh finishes. On a large view that is a full query execution, which can be minutes. CONCURRENTLY avoids blocking reads but still holds EXCLUSIVE, scans the view and requires a unique index.',
    lock: 'ACCESS EXCLUSIVE for a plain refresh (blocks reads and writes); EXCLUSIVE with CONCURRENTLY (blocks writes and other refreshes).',
    badExample: 'REFRESH MATERIALIZED VIEW daily_stats;',
    goodExample: `-- Prefer a scheduled job outside the migration, or:
REFRESH MATERIALIZED VIEW CONCURRENTLY daily_stats;
-- requires a unique index on the view`,
    seoKeywords: ['postgres refresh materialized view lock', 'refresh materialized view concurrently blocking', 'materialized view migration lock'],
  },
  {
    id: 'MS033',
    slug: 'alter-type-add-value-transaction',
    title: 'ALTER TYPE ... ADD VALUE inside a transaction (Postgres < 12)',
    severity: 'medium',
    category: 'compatibility',
    summary: 'Before Postgres 12, a new enum value cannot be added inside a transaction block: the migration fails at runtime.',
    why: 'Postgres 12+ allows ALTER TYPE ... ADD VALUE in a transaction (with restrictions on using the value in the same transaction). Older versions reject it outright, so a migration that works in development on a newer server can fail in production on 11 or older.',
    lock: 'Brief ACCESS EXCLUSIVE on the type catalog, but the failure mode is a hard error, not a lock.',
    badExample: 'BEGIN;\nALTER TYPE order_status ADD VALUE \'refunded\';\nCOMMIT;',
    goodExample: `-- Run it outside the migration transaction, or upgrade to Postgres 12+:
ALTER TYPE order_status ADD VALUE IF NOT EXISTS 'refunded';`,
    seoKeywords: ['postgres alter type add value transaction', 'enum add value cannot run inside transaction', 'postgres 11 enum migration'],
  },
  {
    id: 'MS034',
    slug: 'set-logged-unlogged',
    title: 'SET LOGGED/UNLOGGED rewrites the table',
    severity: 'high',
    category: 'rewrite',
    summary: 'Changing a table between LOGGED and UNLOGGED rewrites the table and all of its indexes while holding ACCESS EXCLUSIVE.',
    why: 'The storage change has to be applied to every row and every index entry. On a large table the table is unavailable for the entire rewrite, and an UNLOGGED table is not crash-safe, which is rarely what a production migration wants.',
    lock: 'ACCESS EXCLUSIVE: blocks reads and writes for the full rewrite.',
    badExample: 'ALTER TABLE events SET UNLOGGED;',
    goodExample: `-- Create a new table with the desired persistence and copy in batches:
CREATE UNLOGGED TABLE events_new (LIKE events INCLUDING ALL);
-- backfill in batches, swap names in a maintenance window`,
    seoKeywords: ['postgres set unlogged rewrite', 'alter table set logged lock', 'unlogged table migration'],
  },
  {
    id: 'MS035',
    slug: 'rls-enabled-without-policy',
    title: 'ENABLE ROW LEVEL SECURITY without a policy',
    severity: 'high',
    category: 'compatibility',
    summary: 'Enabling Row Level Security without a matching CREATE POLICY blocks all non-owner reads and writes immediately.',
    why: 'In PostgreSQL (and Supabase), Row Level Security is default-deny. As soon as ENABLE ROW LEVEL SECURITY commits without any policy defined for the table, every query from application roles such as authenticated or anon returns zero rows for reads and fails inserts and updates until a policy exists.',
    lock: 'Brief SHARE UPDATE EXCLUSIVE or ACCESS EXCLUSIVE metadata lock; the real failure is immediate silent denial of traffic.',
    badExample: 'ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;',
    goodExample: `ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY "documents_select_own"
  ON public.documents
  FOR SELECT
  TO authenticated
  USING (auth.uid() = owner_id);`,
    seoKeywords: ['supabase enable row level security no policy', 'postgres rls default deny migration', 'enable rls blocks queries'],
  },
  {
    id: 'MS036',
    slug: 'create-table-without-primary-key',
    title: 'CREATE TABLE without a PRIMARY KEY',
    severity: 'low',
    category: 'hygiene',
    summary: 'Tables without a primary key break logical replication updates/deletes and online rewrite tools like pg_repack.',
    why: 'Logical replication, CDC pipelines (Debezium, Supabase Realtime), and online maintenance tools such as pg_repack need a stable row identity to apply updates and deletes safely. Adding a primary key later on a populated table requires building a unique index and scanning every row.',
    lock: 'CREATE TABLE itself takes no conflicting lock, but fixing a missing primary key later requires an index build and metadata lock.',
    badExample: `CREATE TABLE public.audit_events (
  event_type text NOT NULL,
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);`,
    goodExample: `CREATE TABLE public.audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type text NOT NULL,
  payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);`,
    seoKeywords: ['postgres create table without primary key', 'pg_repack requires primary key', 'logical replication missing primary key'],
  },
  {
    id: 'MS037',
    slug: 'unbounded-lock-timeout',
    title: 'Unbounded or excessive lock_timeout',
    severity: 'medium',
    category: 'locking',
    summary: 'Setting lock_timeout to 0 disables lock-wait protection, and values above 30s still allow long query queues to pile up.',
    why: 'When a DDL migration waits for a strong lock, every incoming query that touches the table queues behind it. Setting lock_timeout = 0 waits forever, and setting it to minutes defeats the safety valve: connection pools saturate and the database appears down long before the migration aborts.',
    lock: 'Does not take a lock itself, but removes the guard that bounds lock-queue outages.',
    badExample: "SET lock_timeout = '0';\nALTER TABLE orders ADD COLUMN status text;",
    goodExample: "SET lock_timeout = '5s';\nALTER TABLE orders ADD COLUMN status text;",
    seoKeywords: ['postgres lock_timeout 0 migration', 'postgres excessive lock_timeout', 'lock queue timeout best practice'],
  },
];

export const RULE_BY_ID: ReadonlyMap<string, RuleDoc> = new Map(RULES.map((rule) => [rule.id, rule]));

export function getRule(id: string): RuleDoc {
  const rule = RULE_BY_ID.get(id);
  if (!rule) throw new Error(`Unknown rule: ${id}`);
  return rule;
}
