/**
 * Hand-written search-intent pages for the static SEO generator.
 * Rule pages are generated separately from the engine catalog.
 */
export const EXTRA_PAGES = [
  {
    slug: 'prisma-migration-lock-timeout',
    title: 'Prisma migrations and Postgres lock timeouts',
    description: 'Why a Prisma migration can lock a Postgres table, how to read the generated SQL, and how to ship it safely.',
    intro:
      'Prisma Migrate generates plain SQL migrations. That is good news: you can review exactly what Postgres will run. It is also the risk. A generated file can contain an ACCESS EXCLUSIVE ALTER and a write-blocking index build in the same transaction, and Prisma has no idea what your table size is.',
    ruleIds: ['MS001', 'MS005', 'MS006', 'MS019', 'MS020'],
    badSql: `-- prisma/migrations/20261214_add_plan/migration.sql
ALTER TABLE "User" ADD COLUMN "plan" TEXT NOT NULL;
CREATE INDEX "User_plan_idx" ON "User"("plan");`,
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE "User" ADD COLUMN "plan" TEXT;
-- backfill in batches from a script or a separate migration
ALTER TABLE "User" ADD CONSTRAINT "User_plan_nn"
  CHECK ("plan" IS NOT NULL) NOT VALID;
ALTER TABLE "User" VALIDATE CONSTRAINT "User_plan_nn";
ALTER TABLE "User" ALTER COLUMN "plan" SET NOT NULL;
ALTER TABLE "User" DROP CONSTRAINT "User_plan_nn";

-- separate migration, outside a transaction:
CREATE INDEX CONCURRENTLY "User_plan_idx" ON "User"("plan");`,
    whatHappens:
      'The NOT NULL column is checked against every existing row while the table is exclusively locked. The index build then takes a SHARE lock that blocks writes until it finishes. On Postgres, Prisma applies each migration in a transaction by default, so a concurrent index in the same file would fail outright.',
    checklist: [
      'Review the generated migration.sql before deploying; edit or split it when needed.',
      'Put CREATE/DROP INDEX CONCURRENTLY in its own migration that runs outside a transaction.',
      'Add lock_timeout at the top of risky migrations.',
      'Backfill large data changes in batches, not in the DDL transaction.',
    ],
    faqs: [
      {
        q: 'Does Prisma run migrations in a transaction?',
        a: 'On PostgreSQL each migration is applied in a transaction by default. Concurrent index operations cannot run inside one, so split them into a separate non-transactional step.',
      },
      {
        q: 'Can LockLint analyze Prisma schema files?',
        a: 'No. It analyzes the SQL migrations Prisma generates. Paste migration.sql into the analyzer or run it through the CLI.',
      },
      {
        q: 'Is adding a nullable column safe?',
        a: 'Usually yes: it is a metadata-only change with a brief lock. Adding the constraint, index or NOT NULL afterwards is the part that needs care.',
      },
    ],
  },
  {
    slug: 'django-migration-lock-postgres',
    title: 'Django migrations that lock Postgres (and how to avoid it)',
    description: 'Django wraps migrations in transactions. See which operations lock Postgres, and how to use AddIndexConcurrently, atomic=False and batched backfills.',
    intro:
      'Django migrations are Python, but Postgres only sees the SQL they emit. On PostgreSQL, each migration is atomic by default, which is great for rollbacks and bad for CREATE INDEX CONCURRENTLY. The ORM also generates NOT NULL columns and index builds that can block a production table.',
    ruleIds: ['MS001', 'MS004', 'MS005', 'MS006', 'MS016'],
    badSql: `-- 0007_add_plan.py
ALTER TABLE "app_user" ADD COLUMN "plan" varchar(32) NOT NULL;
CREATE INDEX "app_user_plan_idx" ON "app_user" ("plan");`,
    goodSql: `-- 0007_add_plan.py: atomic = False only if you must, and review the SQL
SET lock_timeout = '5s';
ALTER TABLE "app_user" ADD COLUMN "plan" varchar(32);

-- then a separate data migration backfills in batches

-- 0008_add_plan_constraint.py
ALTER TABLE "app_user" ADD CONSTRAINT "app_user_plan_nn"
  CHECK ("plan" IS NOT NULL) NOT VALID;
ALTER TABLE "app_user" VALIDATE CONSTRAINT "app_user_plan_nn";
ALTER TABLE "app_user" ALTER COLUMN "plan" SET NOT NULL;`,
    whatHappens:
      'A NOT NULL column with no default scans every row under ACCESS EXCLUSIVE. A normal CreateIndex blocks writes for the build. Because the migration is atomic, all those locks are held until the whole file commits.',
    checklist: [
      'Use django.contrib.postgres.operations.AddIndexConcurrently for index creation.',
      'Set atomic = False on the migration that must run concurrently.',
      'Use RunPython with a queryset batch size for backfills instead of one huge update.',
      'Run RunSQL("SET lock_timeout = ...") at the start of risky migrations.',
    ],
    faqs: [
      {
        q: 'Why does CREATE INDEX CONCURRENTLY fail in Django?',
        a: 'Django runs the migration inside a transaction on PostgreSQL, and CONCURRENTLY cannot run inside a transaction block. Use AddIndexConcurrently with atomic = False.',
      },
      {
        q: 'Is a data migration safer than raw SQL?',
        a: 'It is easier to test, but a single queryset update over millions of rows is still a long transaction. Batch it by primary key and commit between batches.',
      },
      {
        q: 'How do I check a Django migration before merging?',
        a: 'Run sqlmigrate to print the SQL, then paste it into the LockLint analyzer. It reports locks, rewrites and safe rewrites.',
      },
    ],
  },
  {
    slug: 'rails-strong-migrations-alternative',
    title: 'strong_migrations alternative for Postgres teams',
    description: 'strong_migrations is Rails-specific. Compare it with LockLint: browser analysis, safe rewrites, SARIF and a CI-ready CLI for any language.',
    intro:
      'strong_migrations is a well-known Rails gem that catches dangerous ActiveRecord migrations. If your stack is Rails, it is a good safety net. If you have Rails plus Go services, raw SQL, Prisma, Django or a data team, you need a checker that sees every migration file, not only ActiveRecord.',
    ruleIds: ['MS001', 'MS005', 'MS007', 'MS019'],
    badSql: `ALTER TABLE "users" ADD COLUMN "plan" character varying NOT NULL;
CREATE INDEX "index_users_on_plan" ON "users" ("plan");`,
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE "users" ADD COLUMN "plan" character varying;
-- backfill in batches
ALTER TABLE "users" ADD CONSTRAINT "users_plan_nn"
  CHECK ("plan" IS NOT NULL) NOT VALID;
ALTER TABLE "users" VALIDATE CONSTRAINT "users_plan_nn";
ALTER TABLE "users" ALTER COLUMN "plan" SET NOT NULL;

-- separate, non-transactional migration:
CREATE INDEX CONCURRENTLY "index_users_on_plan" ON "users" ("plan");`,
    whatHappens:
      'Both tools flag the same class of danger because the database behaves the same way. LockLint adds a language-agnostic CLI, explainable lock metadata, generated multi-step rewrites and SARIF output for GitHub code scanning.',
    checklist: [
      'Keep strong_migrations if you are a Rails shop; add a gate for non-Rails migrations.',
      'Run one checker over every .sql file in the repository, not just ORM output.',
      'Upload SARIF so findings appear inline in the pull request.',
      'Fail the build on high or critical, not on style.',
    ],
    faqs: [
      {
        q: 'Is LockLint a drop-in replacement for strong_migrations?',
        a: 'Not exactly. strong_migrations hooks into ActiveRecord. LockLint analyzes SQL text from any source, via browser or CLI.',
      },
      {
        q: 'Can I use both?',
        a: 'Yes. They operate at different layers: strong_migrations at Rails migration time, LockLint on the SQL artifact in CI.',
      },
      {
        q: 'Does LockLint connect to my database?',
        a: 'No. It is static analysis only: no connection string, no schema upload, no SQL execution.',
      },
    ],
  },
  {
    slug: 'flyway-postgres-lock',
    title: 'Flyway migrations that lock Postgres: what to review',
    description: 'Flyway versioned migrations can hold Postgres locks for a long time. Learn which statements to split, how to use lock_timeout, and how to gate them in CI.',
    intro:
      'Flyway is deliberately boring: it runs versioned SQL files in order and records what happened. The database is where the excitement lives. If a versioned migration adds a NOT NULL column, builds an index, or changes a type, Flyway will run it exactly as written, often inside a transaction.',
    ruleIds: ['MS001', 'MS003', 'MS005', 'MS006', 'MS019'],
    badSql: `-- V42__add_order_total.sql
ALTER TABLE orders ADD COLUMN total numeric NOT NULL;
CREATE INDEX idx_orders_total ON orders (total);`,
    goodSql: `-- V42__add_order_total.sql
SET lock_timeout = '5s';
ALTER TABLE orders ADD COLUMN total numeric;

-- V43__backfill_order_total.sql (batched data migration)

-- V44__index_orders_total.sql (configure this one to run outside a transaction)
CREATE INDEX CONCURRENTLY idx_orders_total ON orders (total);`,
    whatHappens:
      'Postgres takes ACCESS EXCLUSIVE for the NOT NULL column, then SHARE for the index build. Flyway keeps the transaction open until the file finishes, so the lock spans both statements and any backfill you put between them.',
    checklist: [
      'One risky operation per migration file; do not mix DDL and a huge backfill.',
      'Set lock_timeout/statement_timeout explicitly.',
      'Run concurrent index operations in a migration configured outside a transaction.',
      'Test the migration on a production-sized copy and watch pg_locks.',
    ],
    faqs: [
      {
        q: 'Does Flyway run each migration in a transaction?',
        a: 'On PostgreSQL it typically does because DDL is transactional. Concurrent index operations need to be excluded from that transaction, so check your Flyway configuration and split them out.',
      },
      {
        q: 'What is a repeatable migration good for?',
        a: 'Views, functions and grants. Keep table DDL in versioned migrations where ordering is explicit.',
      },
      {
        q: 'How do I add LockLint to a Flyway pipeline?',
        a: 'Run the CLI over each migration file before flyway migrate and fail the job when the policy gate exits non-zero.',
      },
    ],
  },
  {
    slug: 'liquibase-postgres-migration-safety',
    title: 'Liquibase + Postgres: avoiding accidental table locks',
    description: 'Liquibase changesets run in transactions on Postgres. See how to use runInTransaction, split concurrent index creation, and catch dangerous changes in CI.',
    intro:
      'Liquibase describes changes in XML, YAML, JSON or SQL. Whatever the format, it ultimately sends SQL to Postgres. Changesets are transactional by default, which means one careless changeSet can hold an ACCESS EXCLUSIVE lock across several statements.',
    ruleIds: ['MS001', 'MS005', 'MS006', 'MS020', 'MS019'],
    badSql: `-- changeset billing:42
ALTER TABLE invoices ADD COLUMN total numeric NOT NULL;
CREATE INDEX idx_invoices_total ON invoices (total);`,
    goodSql: `-- changeset billing:42
SET lock_timeout = '5s';
ALTER TABLE invoices ADD COLUMN total numeric;

-- changeset billing:43 runInTransaction:false
CREATE INDEX CONCURRENTLY idx_invoices_total ON invoices (total);`,
    whatHappens:
      'The NOT NULL column scans the table under an exclusive lock. The index build then blocks writes. Because both changes share a transaction, the lock is held until the changeset (and possibly the whole changelog run) commits.',
    checklist: [
      'Set runInTransaction:false for CREATE/DROP INDEX CONCURRENTLY changesets.',
      'Keep each changeset to one risky DDL operation.',
      'Use rollback blocks that are actually safe to run in production.',
      'Analyze the rendered SQL, not just the changelog.',
    ],
    faqs: [
      {
        q: 'Why does CREATE INDEX CONCURRENTLY fail in Liquibase?',
        a: 'The changeset runs inside a transaction unless runInTransaction is false. Concurrent index creation cannot run in a transaction block.',
      },
      {
        q: 'Can LockLint analyze Liquibase XML?',
        a: 'Not directly. Use Liquibase update-sql to render the SQL, then analyze that output.',
      },
      {
        q: 'Should migrations and rollbacks be in the same PR?',
        a: 'A rollback block is good practice, but some rollbacks (dropping a column) lose data. Review both directions.',
      },
    ],
  },
  {
    slug: 'alembic-postgres-lock-timeout',
    title: 'Alembic migrations and Postgres locks',
    description: 'Alembic runs migrations in transactions. Learn autocommit_block, concurrent index creation, batched backfills and lock timeouts for Postgres.',
    intro:
      'Alembic is SQLAlchemy’s migration tool. Its op.* calls are convenient, but they generate real DDL. On Postgres, the default transaction wrapping makes concurrent index operations fail, and a single op.add_column(nullable=False) can lock a large table.',
    ruleIds: ['MS001', 'MS005', 'MS006', 'MS016', 'MS019'],
    badSql: `-- alembic revision
ALTER TABLE users ADD COLUMN plan varchar(32) NOT NULL;
CREATE INDEX ix_users_plan ON users (plan);`,
    goodSql: `-- In the migration, run concurrent index creation outside a transaction:
with op.get_context().autocommit_block():
    op.create_index(
        "ix_users_plan", "users", ["plan"], postgresql_concurrently=True
    )

-- Add lock hygiene at the top of risky migrations:
op.execute("SET lock_timeout = '5s'")

-- Backfill in batches with op.get_bind().execute(...) and a LIMIT loop.`,
    whatHappens:
      'The NOT NULL column takes an exclusive lock for a full scan. The index build blocks writes. Inside a transaction, a concurrent index would error instead of running, so the migration fails after doing partial work.',
    checklist: [
      'Use autocommit_block() for concurrent index operations.',
      'Use postgresql_concurrently=True with op.create_index.',
      'Batch data backfills and commit between batches.',
      'Add SET lock_timeout in the migration or in the connection setup.',
    ],
    faqs: [
      {
        q: 'Why does Alembic fail with “CREATE INDEX CONCURRENTLY cannot run inside a transaction block”?',
        a: 'The migration is wrapped in a transaction. Wrap the operation in op.get_context().autocommit_block() or configure the environment for non-transactional migrations.',
      },
      {
        q: 'Is op.alter_column(type_=...) a rewrite?',
        a: 'Often yes. Postgres rewrites the table for many type changes. Use an expand/contract migration for large tables.',
      },
      {
        q: 'How do I preview the SQL?',
        a: 'Run alembic upgrade head --sql to print the statements without executing them, then analyze the output.',
      },
    ],
  },
  {
    slug: 'sequelize-postgres-migration-lock',
    title: 'Sequelize migrations: avoiding Postgres table locks',
    description: 'Review Sequelize-generated migration SQL for Postgres locks, concurrent indexes and unsafe column changes, and gate it in CI.',
    intro:
      'Sequelize migrations use the queryInterface, which emits familiar Postgres DDL. The danger is the same as raw SQL, but hidden one abstraction away: addColumn with allowNull:false, addIndex, changeColumn and bulkUpdate can all become long locks or rewrites.',
    ruleIds: ['MS001', 'MS003', 'MS005', 'MS016', 'MS019'],
    badSql: `ALTER TABLE "Users" ADD COLUMN "plan" VARCHAR(255) NOT NULL;
CREATE INDEX "users_plan" ON "Users" ("plan");
UPDATE "Users" SET "active" = true;`,
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE "Users" ADD COLUMN "plan" VARCHAR(255);
-- backfill in batches
CREATE INDEX CONCURRENTLY "users_plan" ON "Users" ("plan");`,
    whatHappens:
      'allowNull:false without a default scans the table under ACCESS EXCLUSIVE. addIndex blocks writes. A bulk update without a WHERE or LIMIT locks every row and bloats the table.',
    checklist: [
      'Prefer raw SQL inside a migration for concurrent index creation.',
      'Never use a model-level bulk update for a backfill; batch by primary key.',
      'Check changeColumn: many type changes rewrite the table.',
      'Set lock_timeout in the migration or the connection.',
    ],
    faqs: [
      {
        q: 'Does Sequelize run migrations in a transaction?',
        a: 'The CLI does not wrap every migration automatically, but your project may. Check before relying on concurrent index creation.',
      },
      {
        q: 'Is addColumn with allowNull:false always a rewrite?',
        a: 'Without a default, Postgres scans every row. With a constant default on Postgres 11+, it is metadata-only but still takes a brief exclusive lock.',
      },
      {
        q: 'Can LockLint check queryInterface JavaScript?',
        a: 'No. It analyzes the SQL. Log or render the migration SQL and analyze that.',
      },
    ],
  },
  {
    slug: 'typeorm-postgres-migration-lock',
    title: 'TypeORM migrations and Postgres lock safety',
    description: 'TypeORM runs migrations in transactions by default. Learn when to disable that, how to create indexes concurrently, and how to batch backfills.',
    intro:
      'TypeORM generates migrations from entity diffs and runs them in a transaction by default. That protects you from half-applied changes, but it also means a concurrent index cannot run inside the migration, and all locks last until the transaction ends.',
    ruleIds: ['MS001', 'MS005', 'MS006', 'MS020', 'MS019'],
    badSql: `ALTER TABLE "user" ADD "plan" character varying NOT NULL;
CREATE INDEX "IDX_user_plan" ON "user" ("plan");
ALTER TABLE "order" ADD CONSTRAINT "FK_order_user" FOREIGN KEY ("userId") REFERENCES "user"("id");`,
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE "user" ADD "plan" character varying;
-- backfill in batches
CREATE INDEX CONCURRENTLY "IDX_user_plan" ON "user" ("plan"); -- non-transactional migration
ALTER TABLE "order" ADD CONSTRAINT "FK_order_user"
  FOREIGN KEY ("userId") REFERENCES "user"("id") NOT VALID;
ALTER TABLE "order" VALIDATE CONSTRAINT "FK_order_user";`,
    whatHappens:
      'The NOT NULL column scans the table, the index blocks writes, and the foreign key validation locks both tables. Inside one transaction, every lock is held until the end.',
    checklist: [
      'Set transaction = false (or the datasource equivalent) for concurrent index migrations.',
      'Add foreign keys with NOT VALID, then validate separately.',
      'Split a giant generated migration into focused files.',
      'Set lock_timeout before risky DDL.',
    ],
    faqs: [
      {
        q: 'Can TypeORM run a migration without a transaction?',
        a: 'Yes. Configure it per migration or in the datasource options depending on your TypeORM version. That is required for concurrent indexes.',
      },
      {
        q: 'Why is synchronize dangerous in production?',
        a: 'It diffs entities and can drop or rewrite columns automatically. Migrations should be explicit and reviewed.',
      },
      {
        q: 'How do I get the SQL TypeORM will run?',
        a: 'Use the migration:show or query logging options, or run against a staging copy and inspect the log.',
      },
    ],
  },
  {
    slug: 'knex-postgres-migration-lock',
    title: 'Knex migrations: Postgres locks you should catch',
    description: 'Knex wraps migrations in transactions by default. See how to disable that for concurrent indexes and how to avoid lock-heavy schema builders.',
    intro:
      'Knex’s schema builder is pleasant: table.string("plan").notNullable(), table.index(...), table.foreign(...). Postgres still executes the same locking DDL. The default transaction wrapper is the detail that decides whether a concurrent index works at all.',
    ruleIds: ['MS001', 'MS005', 'MS006', 'MS007', 'MS019'],
    badSql: `ALTER TABLE "users" ADD COLUMN "plan" varchar(255) NOT NULL;
CREATE INDEX "users_plan_index" ON "users" ("plan");
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_foreign" FOREIGN KEY ("user_id") REFERENCES "users" ("id");`,
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE "users" ADD COLUMN "plan" varchar(255);
-- backfill
CREATE INDEX CONCURRENTLY "users_plan_index" ON "users" ("plan"); -- config.transaction = false
ALTER TABLE "orders" ADD CONSTRAINT "orders_user_id_foreign"
  FOREIGN KEY ("user_id") REFERENCES "users" ("id") NOT VALID;
ALTER TABLE "orders" VALIDATE CONSTRAINT "orders_user_id_foreign";`,
    whatHappens:
      'The column addition scans, the index blocks writes, and the foreign key validates under a write-blocking lock. Knex’s transaction holds all three locks until commit.',
    checklist: [
      'Set exports.config = { transaction: false } on migrations that need concurrent indexes.',
      'Use raw SQL for NOT VALID + VALIDATE constraints.',
      'Avoid one mega-migration; split DDL and backfills.',
      'Run the analyzer on the SQL Knex emits, not just the JS.',
    ],
    faqs: [
      {
        q: 'Does Knex wrap migrations in a transaction?',
        a: 'Yes, by default. You can disable it per migration with exports.config = { transaction: false }.',
      },
      {
        q: 'How do I batch a backfill in Knex?',
        a: 'Loop with .whereIn("id", subquery limited to a batch) and await between batches, or use raw SQL with a LIMIT.',
      },
      {
        q: 'Can I preview Knex SQL?',
        a: 'knex.migrate.latest({ ... }) has no dry run for all dialects, but you can call toSQL() on the builder or log the queries against a staging database.',
      },
    ],
  },
  {
    slug: 'postgres-create-index-lock',
    title: 'Does CREATE INDEX lock a Postgres table?',
    description: 'CREATE INDEX takes a SHARE lock: reads continue, writes wait. Learn when to use CONCURRENTLY, why it can still fail, and how to verify it.',
    intro:
      'A regular CREATE INDEX allows SELECTs but blocks INSERT, UPDATE and DELETE for the whole build. On a busy table that is minutes of stalled writes. CREATE INDEX CONCURRENTLY is the online alternative, with its own failure modes.',
    ruleIds: ['MS005', 'MS006', 'MS027'],
    badSql: 'CREATE INDEX idx_orders_customer ON orders (customer_id);',
    goodSql: 'CREATE INDEX CONCURRENTLY idx_orders_customer ON orders (customer_id);',
    whatHappens:
      'The non-concurrent build holds SHARE, which conflicts with ROW EXCLUSIVE (writes). Concurrent builds take SHARE UPDATE EXCLUSIVE, perform two table scans and wait for transactions, so they do not block ordinary reads or writes. They also cannot run inside a transaction and can leave an INVALID index behind if they fail.',
    checklist: [
      'Use CONCURRENTLY for any index on a live table.',
      'Run it outside a transaction block.',
      'Check for INVALID indexes after a failed concurrent build and drop/recreate them.',
      'On partitioned tables, remember CONCURRENTLY is not supported; index each partition and attach.',
    ],
    faqs: [
      {
        q: 'Does CREATE INDEX block reads?',
        a: 'No, SHARE is compatible with ACCESS SHARE (plain reads). It blocks writes.',
      },
      {
        q: 'Is CONCURRENTLY always safe?',
        a: 'It is much safer for availability, but it takes longer, cannot run in a transaction, and can fail leaving an invalid index. Monitor it.',
      },
      {
        q: 'What about DROP INDEX?',
        a: 'A plain DROP INDEX takes ACCESS EXCLUSIVE on the table. DROP INDEX CONCURRENTLY avoids that, and also cannot run in a transaction.',
      },
    ],
  },
  {
    slug: 'postgres-add-column-default-rewrite',
    title: 'Postgres ADD COLUMN with DEFAULT: when does it rewrite the table?',
    description: 'Since Postgres 11 a constant default is metadata-only. Volatile defaults still rewrite. Learn the difference and the safe pattern.',
    intro:
      'Adding a column with a DEFAULT used to rewrite every row. Postgres 11 introduced fast defaults for non-volatile expressions, which changed the risk profile: now the type of default matters, not the presence of one.',
    ruleIds: ['MS002', 'MS024', 'MS001'],
    badSql: `ALTER TABLE sessions ADD COLUMN token uuid DEFAULT gen_random_uuid();
ALTER TABLE users ADD COLUMN plan text NOT NULL;`,
    goodSql: `-- constant default: fast on PG 11+
ALTER TABLE users ADD COLUMN plan text NOT NULL DEFAULT 'free';

-- volatile default: add nullable, backfill in batches, then set the default
ALTER TABLE sessions ADD COLUMN token uuid;
UPDATE sessions SET token = gen_random_uuid() WHERE token IS NULL;
ALTER TABLE sessions ALTER COLUMN token SET DEFAULT gen_random_uuid();`,
    whatHappens:
      'A volatile expression (random, gen_random_uuid, nextval, clock_timestamp) must be evaluated per row, so Postgres rewrites the table under ACCESS EXCLUSIVE. A constant default is stored in the catalog and existing rows return it virtually. NOT NULL without any default still requires a full check.',
    checklist: [
      'Classify the default: constant versus volatile.',
      'On Postgres 11+, constant defaults are metadata-only but still lock briefly; set lock_timeout.',
      'For volatile defaults, add nullable, backfill in batches, then attach the default.',
      'Avoid NOT NULL without a default on large tables.',
    ],
    faqs: [
      {
        q: 'Is now() volatile?',
        a: 'No. now() and current_timestamp are stable, so they qualify for the fast-default path. clock_timestamp() is volatile.',
      },
      {
        q: 'Does a fast default rewrite when I drop the default?',
        a: 'Dropping the default is metadata-only. Rows added while the default existed keep their values.',
      },
      {
        q: 'What about adding a generated column?',
        a: 'A stored generated column must compute values for existing rows, so it rewrites the table. Use a trigger or application maintenance if you need it online.',
      },
    ],
  },
  {
    slug: 'postgres-lock-timeout-migration',
    title: 'Set lock_timeout in Postgres migrations (before it is too late)',
    description: 'A lock_timeout turns a potential outage into a retryable error. Learn the FIFO lock queue, recommended values and how to add it to any migration.',
    intro:
      'The scariest migration failure is not a slow statement. It is a fast statement that waits. Once a DDL statement queues for ACCESS EXCLUSIVE, every later query queues behind it, and the application goes down while the migration appears to be doing nothing.',
    ruleIds: ['MS019', 'MS020'],
    badSql: 'ALTER TABLE users ADD COLUMN plan text;',
    goodSql: `SET lock_timeout = '5s';
SET statement_timeout = '0';
ALTER TABLE users ADD COLUMN plan text;`,
    whatHappens:
      'Postgres lock queues are FIFO. A DDL statement waiting behind a long SELECT blocks new queries that conflict with the requested lock, including ordinary reads once ACCESS EXCLUSIVE is requested. lock_timeout makes the DDL give up; then you can retry in a quieter window instead of taking the site down.',
    checklist: [
      'Set lock_timeout in every migration that touches a live table.',
      'Keep statement_timeout generous enough for the real work, or zero while you monitor.',
      'Retry the migration if it times out; do not extend the timeout blindly.',
      'Consider a maintenance window for rewrites.',
    ],
    faqs: [
      {
        q: 'What is a good lock_timeout?',
        a: 'A few seconds (3–10s) is common. It should be longer than normal transaction latency and much shorter than an outage. Tune it to your workload.',
      },
      {
        q: 'Does lock_timeout cancel the whole migration?',
        a: 'It raises an error for the statement. In a transaction, the migration aborts and rolls back unless you catch it.',
      },
      {
        q: 'Can I set it globally?',
        a: 'You can set it per role or database, but migration-specific control is safer and more explicit.',
      },
    ],
  },
  {
    slug: 'postgres-concurrent-index-transaction',
    title: 'CREATE INDEX CONCURRENTLY cannot run inside a transaction',
    description: 'Why concurrent index builds fail in migrations that wrap everything in BEGIN/COMMIT, and how to split them in Prisma, Rails, Django, Flyway and Alembic.',
    intro:
      'You moved the index to CONCURRENTLY, but the migration still failed with “cannot run inside a transaction block”. Many migration tools wrap each file in a transaction by default. The index operation itself is special: it uses multiple commits internally and waits between them.',
    ruleIds: ['MS006'],
    badSql: `BEGIN;
CREATE INDEX CONCURRENTLY idx_users_email ON users (email);
COMMIT;`,
    goodSql: `-- No BEGIN/COMMIT around this statement.
CREATE INDEX CONCURRENTLY idx_users_email ON users (email);`,
    whatHappens:
      'Postgres needs to commit between phases of a concurrent build. Inside an explicit transaction it cannot, so it errors out. Depending on the tool, earlier statements in the same file may already have been applied or may roll back with the transaction.',
    checklist: [
      'Put concurrent index operations in their own migration.',
      'Disable the transaction wrapper for that migration in your tool.',
      'Remove manual BEGIN/COMMIT from migration files.',
      'Check for INVALID indexes left by a failed attempt.',
    ],
    faqs: [
      {
        q: 'Which tools wrap migrations in transactions?',
        a: 'Prisma, Django, Rails (ActiveRecord), Flyway, Liquibase and Knex commonly do on Postgres. Each has a way to opt out; see the docs for your tool.',
      },
      {
        q: 'Can I create the index manually outside the migration?',
        a: 'Yes, but then the migration history does not reflect reality. Prefer a non-transactional migration that the tool tracks.',
      },
      {
        q: 'Does DROP INDEX CONCURRENTLY have the same restriction?',
        a: 'Yes. It also cannot run inside a transaction block.',
      },
    ],
  },
  {
    slug: 'postgres-add-foreign-key-large-table',
    title: 'Add a foreign key to a large Postgres table without blocking writes',
    description: 'A direct ADD FOREIGN KEY validates every row under a write-blocking lock. Use NOT VALID + VALIDATE CONSTRAINT instead.',
    intro:
      'Foreign keys are correctness features, not performance features. Adding one to an existing large table is dangerous because Postgres validates every existing row, and it locks both the referencing and referenced tables while doing it.',
    ruleIds: ['MS007', 'MS022'],
    badSql: 'ALTER TABLE orders ADD CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id);',
    goodSql: `ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id) NOT VALID;
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;`,
    whatHappens:
      'The direct form takes a strong lock on both tables and scans the referencing table. The NOT VALID form checks only new rows and returns quickly; VALIDATE then scans under SHARE UPDATE EXCLUSIVE, which does not block ordinary reads or writes.',
    checklist: [
      'Add the FK with NOT VALID first.',
      'Validate in a separate step, monitoring duration.',
      'Ensure the referenced column is indexed/unique, or deletes will be slow.',
      'Index the referencing column if you delete parents.',
    ],
    faqs: [
      {
        q: 'Does VALIDATE CONSTRAINT block writes?',
        a: 'No, it takes SHARE UPDATE EXCLUSIVE, which does not conflict with ordinary reads/writes, but it does conflict with other DDL and can be slow.',
      },
      {
        q: 'What if validation fails?',
        a: 'You have orphan rows. Fix or delete them, then validate again. The constraint stays NOT VALID until then.',
      },
      {
        q: 'Is the FK enforced for new rows while NOT VALID?',
        a: 'Yes. New inserts and updates are checked; only existing rows are exempt until validation.',
      },
    ],
  },
  {
    slug: 'postgres-set-not-null-large-table',
    title: 'SET NOT NULL on a large Postgres table without a full scan',
    description: 'Postgres 12+ can skip the scan if a validated CHECK proves no NULLs exist. Here is the exact sequence.',
    intro:
      'ALTER COLUMN ... SET NOT NULL looks like a small catalog change. Unless Postgres can prove there are no NULLs, it scans the entire table under ACCESS EXCLUSIVE. Since version 12, a validated CHECK constraint is proof enough, which gives us an online path.',
    ruleIds: ['MS004'],
    badSql: 'ALTER TABLE invoices ALTER COLUMN total SET NOT NULL;',
    goodSql: `ALTER TABLE invoices ADD CONSTRAINT invoices_total_nn
  CHECK (total IS NOT NULL) NOT VALID;
ALTER TABLE invoices VALIDATE CONSTRAINT invoices_total_nn;
ALTER TABLE invoices ALTER COLUMN total SET NOT NULL;
ALTER TABLE invoices DROP CONSTRAINT invoices_total_nn;`,
    whatHappens:
      'Without a proof, Postgres reads every row while holding ACCESS EXCLUSIVE. With a validated CHECK, it trusts the constraint and changes only the catalog. The validation itself scans but does not block writes.',
    checklist: [
      'Backfill NULLs first.',
      'Add CHECK ... NOT VALID, then validate.',
      'Set NOT NULL, then drop the temporary CHECK.',
      'Set lock_timeout around the final SET NOT NULL.',
    ],
    faqs: [
      {
        q: 'Does this work before Postgres 12?',
        a: 'No. Older versions scan even with a CHECK constraint. Use a maintenance window or a different data model.',
      },
      {
        q: 'Is the temporary CHECK constraint expensive?',
        a: 'Validation reads the table once under a weak lock. It is usually much cheaper than the exclusive scan.',
      },
      {
        q: 'Can I keep the CHECK constraint?',
        a: 'You can, but it duplicates the NOT NULL guarantee and adds write overhead. Dropping it is typical.',
      },
    ],
  },
  {
    slug: 'postgres-alter-column-type-rewrite',
    title: 'Which ALTER COLUMN TYPE changes rewrite a Postgres table?',
    description: 'int to bigint, text to integer, timestamp to timestamptz: many type changes rewrite the table under ACCESS EXCLUSIVE. Learn the safe cases and expand/contract.',
    intro:
      'Type changes are deceptively expensive. Some are binary-coercible and metadata-only (varchar to text, increasing varchar length), while others require Postgres to copy every row and rebuild every index while holding ACCESS EXCLUSIVE.',
    ruleIds: ['MS003'],
    badSql: 'ALTER TABLE events ALTER COLUMN id TYPE bigint;',
    goodSql: `ALTER TABLE events ADD COLUMN id_big bigint;
-- dual-write from the app, backfill in batches
ALTER TABLE events RENAME COLUMN id TO id_old;
ALTER TABLE events RENAME COLUMN id_big TO id;
-- drop id_old after the app no longer reads it`,
    whatHappens:
      'Postgres rewrites the heap and dependent indexes for non-binary-coercible casts. On a large table this can take hours and doubles disk usage. The ACCESS EXCLUSIVE lock means no reads or writes meanwhile.',
    checklist: [
      'Test the exact type pair on a staging copy and time it.',
      'Use USING only when you understand the conversion and failures.',
      'Prefer expand/contract for large tables.',
      'Drop dependent indexes/constraints deliberately and recreate concurrently.',
    ],
    faqs: [
      {
        q: 'Is varchar(50) to varchar(100) a rewrite?',
        a: 'Increasing the length limit is typically metadata-only. Narrowing it requires a scan/rewrite.',
      },
      {
        q: 'Is int to bigint always a rewrite?',
        a: 'Yes on standard Postgres. It changes the storage width, so every row and index is rebuilt.',
      },
      {
        q: 'Can ALTER TYPE be done online another way?',
        a: 'Use a new column, dual writes, batched backfill, then rename. It is more code but avoids a long exclusive lock.',
      },
    ],
  },
  {
    slug: 'postgres-rename-column-downtime',
    title: 'Rename a Postgres column without downtime',
    description: 'Renames are instant in the database but break deployed code. Use expand/contract with dual writes and a view for a safe rollout.',
    intro:
      'Renaming a column is fast for Postgres and slow for humans: old application instances, background jobs, dashboards and analytics queries keep using the old name. A migration that renames in place is an outage waiting for the next deploy.',
    ruleIds: ['MS011'],
    badSql: 'ALTER TABLE users RENAME COLUMN email TO email_address;',
    goodSql: `-- 1. add the new column and dual-write
ALTER TABLE users ADD COLUMN email_address text;

-- 2. backfill in batches
UPDATE users SET email_address = email WHERE email_address IS NULL;

-- 3. deploy code that reads the new column and writes both

-- 4. after all old code is gone
ALTER TABLE users DROP COLUMN email;`,
    whatHappens:
      'The lock is brief, but every client using the old name fails immediately. Views, functions and prepared statements can also depend on it. There is no rollback that restores the old application behavior automatically.',
    checklist: [
      'Add, dual-write, backfill, switch reads, then remove.',
      'Search the whole repo for the old name, including SQL, dashboards and jobs.',
      'Consider a compatibility view during the transition.',
      'Never rename on a Friday deploy with a single-step migration.',
    ],
    faqs: [
      {
        q: 'Can I rename and keep a view with the old name?',
        a: 'Yes. Rename the column, then create a view exposing the old name. Update consumers, then drop the view.',
      },
      {
        q: 'Does the rename lock the table?',
        a: 'It takes a brief ACCESS EXCLUSIVE lock for the catalog change. The application compatibility tail is the real risk.',
      },
      {
        q: 'What about renaming tables?',
        a: 'Same idea: create a view or use a transition period. Code, permissions, and foreign keys all reference names.',
      },
    ],
  },
  {
    slug: 'postgres-backfill-large-table',
    title: 'Backfill a large Postgres table without locking it up',
    description: 'A single UPDATE over millions of rows bloats the table and holds row locks for ages. Batch by primary key and commit between batches.',
    intro:
      'Backfills feel harmless because they do not take a table lock. But one huge UPDATE creates a long transaction, holds row locks, generates WAL and bloat, and can block replicas and DDL. The fix is boring: small batches, ordered by primary key, committed between each.',
    ruleIds: ['MS016', 'MS017'],
    badSql: 'UPDATE users SET active = true;',
    goodSql: `-- repeat until 0 rows:
UPDATE users SET active = true
WHERE id IN (
  SELECT id FROM users WHERE active IS NULL ORDER BY id LIMIT 1000
);`,
    whatHappens:
      'Every touched row is locked until commit, old versions accumulate (bloat), and vacuum has to clean up afterwards. A missing WHERE makes it worse: it touches every row.',
    checklist: [
      'Batch by primary key with a LIMIT.',
      'Commit between batches; sleep briefly if replicas lag.',
      'Throttle by time or rows, and monitor lag.',
      'Run VACUUM (or autovacuum) after large backfills.',
    ],
    faqs: [
      {
        q: 'Does UPDATE block reads?',
        a: 'No, ordinary reads continue. It takes ROW EXCLUSIVE and locks individual rows, which can block writes to those rows and DDL.',
      },
      {
        q: 'Is a CTE batch better?',
        a: 'It can be, because it selects and updates in one statement. Test the plan; keep the batch small either way.',
      },
      {
        q: 'How do I know the batch size?',
        a: 'Start with 1,000–10,000 rows and measure. Smaller batches mean more overhead but less lock and lag pressure.',
      },
    ],
  },
  {
    slug: 'postgres-drop-column-lock',
    title: 'DROP COLUMN in Postgres: is it safe?',
    description: 'Dropping a column is a fast metadata change with a brief lock, but it permanently deletes data and breaks dependent code.',
    intro:
      'DROP COLUMN is not usually a performance problem: Postgres marks the attribute dropped and the lock is brief. The risk is correctness and data loss. Deployed code, views, indexes and reports may still reference it.',
    ruleIds: ['MS012'],
    badSql: 'ALTER TABLE users DROP COLUMN legacy_flag;',
    goodSql: `-- after every consumer stops referencing legacy_flag and a backup exists:
ALTER TABLE users DROP COLUMN IF EXISTS legacy_flag;`,
    whatHappens:
      'The column disappears for new queries immediately. Old application instances selecting it error out. The data is gone unless you backed it up; the physical space is reclaimed later.',
    checklist: [
      'Search code, views, functions, dashboards and jobs for the column.',
      'Stop writing/reading it and deploy that first.',
      'Back up the data if it might be needed.',
      'Use IF EXISTS to make the migration retryable.',
    ],
    faqs: [
      {
        q: 'Does DROP COLUMN rewrite the table?',
        a: 'No, it is metadata-only. It takes a brief ACCESS EXCLUSIVE lock.',
      },
      {
        q: 'Can I undo it?',
        a: 'Only from a backup. There is no rollback that restores the data automatically.',
      },
      {
        q: 'Should I rename it first?',
        a: 'A common pattern is to stop using it, deploy, then drop it in a later migration. Renaming first can surface hidden references.',
      },
    ],
  },
  {
    slug: 'postgres-migration-lock-queue',
    title: 'The Postgres lock queue: why one migration takes down the site',
    description: 'A DDL statement waiting for a lock blocks everything behind it. Understand the FIFO queue and use lock_timeout to fail fast.',
    intro:
      'This is the most counterintuitive production failure in Postgres. A migration requests ACCESS EXCLUSIVE and waits behind a 30-second analytics query. New SELECTs pile up behind the migration, even though the migration itself has not done anything yet. The site goes down while pg_stat_activity shows one innocent ALTER.',
    ruleIds: ['MS019', 'MS020'],
    badSql: `-- no lock_timeout: this can queue forever
ALTER TABLE users ADD COLUMN plan text;`,
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE users ADD COLUMN plan text;`,
    whatHappens:
      'Lock requests are queued in order and a request does not jump ahead. Once ACCESS EXCLUSIVE is queued, subsequent ACCESS SHARE (plain SELECT) requests wait behind it. The queue cascades and connection pools exhaust.',
    checklist: [
      'Always set lock_timeout for DDL on live tables.',
      'Monitor pg_locks and pg_stat_activity during deploys.',
      'Avoid long transactions before DDL.',
      'Retry the migration during a quiet period if it times out.',
    ],
    faqs: [
      {
        q: 'Why do plain SELECTs block behind an ALTER?',
        a: 'SELECT takes ACCESS SHARE, which conflicts with the queued ACCESS EXCLUSIVE. The queue is fair, so they wait behind it.',
      },
      {
        q: 'Does lock_timeout cancel waiting queries?',
        a: 'No, it applies to the statement (or session) that set it. The migration fails instead of blocking everything.',
      },
      {
        q: 'Can I kill the blocking query instead?',
        a: 'You can, with pg_terminate_backend, but it is disruptive. Preventing the queue with lock_timeout is better.',
      },
    ],
  },
  {
    slug: 'postgres-validate-constraint-duration',
    title: 'How long does VALIDATE CONSTRAINT take in Postgres?',
    description: 'VALIDATE CONSTRAINT scans the table under SHARE UPDATE EXCLUSIVE. It does not block ordinary writes, but it can be long and conflicts with DDL.',
    intro:
      'VALIDATE CONSTRAINT is the good half of the NOT VALID pattern. It does not block normal reads or writes, but it still reads the whole table (or index) and holds a lock that conflicts with DDL and maintenance. On a huge table, plan it as a real job.',
    ruleIds: ['MS022', 'MS007', 'MS008'],
    badSql: `ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id);`,
    goodSql: `ALTER TABLE orders ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id) NOT VALID;
-- separate migration, monitor duration:
ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;`,
    whatHappens:
      'The scan verifies every row (for FKs, using the index if possible). It takes SHARE UPDATE EXCLUSIVE, which conflicts with other ALTER TABLE/VACUUM but not with DML. It can run for minutes or hours.',
    checklist: [
      'Add the constraint NOT VALID in one migration.',
      'Validate separately, during low load if possible.',
      'Watch pg_stat_progress_* and I/O during validation.',
      'Avoid mixing validation with other DDL in one transaction.',
    ],
    faqs: [
      {
        q: 'Can I cancel validation?',
        a: 'Yes, it rolls back to NOT VALID. New rows are still checked while it is not validated.',
      },
      {
        q: 'Does it block writes to the table?',
        a: 'No ordinary inserts/updates/deletes. It can block other DDL waiting on the table.',
      },
      {
        q: 'Why is my FK validation slow?',
        a: 'The referenced side may be missing an index, or the table may be large and cold. Check the query plan and I/O.',
      },
    ],
  },
  {
    slug: 'postgres-attach-partition-lock',
    title: 'ATTACH PARTITION locks: how to attach a partition safely',
    description: 'ATTACH PARTITION validates bounds and locks parent and child. Add a matching CHECK first to skip the scan, and use DETACH CONCURRENTLY where available.',
    intro:
      'Partitioning is often adopted to make maintenance easier, but attaching a partition is itself a migration operation. Without a matching CHECK constraint, Postgres validates the new partition against the parent bounds while holding locks.',
    ruleIds: ['MS025'],
    badSql: `ALTER TABLE events ATTACH PARTITION events_2026
  FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');`,
    goodSql: `ALTER TABLE events_2026 ADD CONSTRAINT events_2026_bounds
  CHECK (created_at >= '2026-01-01' AND created_at < '2027-01-01');
ALTER TABLE events ATTACH PARTITION events_2026
  FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');`,
    whatHappens:
      'ATTACH takes SHARE UPDATE EXCLUSIVE on the parent and ACCESS EXCLUSIVE on the partition, and scans the partition unless a matching CHECK proves the bounds. DETACH without CONCURRENTLY takes ACCESS EXCLUSIVE on the parent too.',
    checklist: [
      'Add a matching CHECK on the partition first.',
      'Attach during low traffic; the parent lock conflicts with DDL.',
      'Use DETACH PARTITION CONCURRENTLY on Postgres 14+ where possible.',
      'Remember indexes on partitioned parents need matching child indexes.',
    ],
    faqs: [
      {
        q: 'Does ATTACH PARTITION block queries on the parent?',
        a: 'It takes SHARE UPDATE EXCLUSIVE, which does not block ordinary SELECT/INSERT/UPDATE/DELETE but conflicts with DDL and some maintenance.',
      },
      {
        q: 'Can I create an index concurrently on a partitioned table?',
        a: 'Not directly on the partitioned parent in many versions. Index each partition concurrently and attach the index.',
      },
      {
        q: 'Is DETACH CONCURRENTLY always possible?',
        a: 'It is available on Postgres 14+ for partitions, with restrictions when the partition is a default partition or has dependents.',
      },
    ],
  },
  {
    slug: 'postgres-vacuum-full-production',
    title: 'Why VACUUM FULL is dangerous in production',
    description: 'VACUUM FULL and CLUSTER rewrite the table under ACCESS EXCLUSIVE. Use pg_repack or a maintenance window instead.',
    intro:
      'VACUUM FULL is not a bigger VACUUM. It rewrites the table into a new file, taking ACCESS EXCLUSIVE for the whole copy. On a production table that is an outage, often a long one, and it needs free disk equal to the table plus indexes.',
    ruleIds: ['MS015'],
    badSql: 'VACUUM FULL users;',
    goodSql: `-- outside the migration, online rewrite:
-- pg_repack -t users

-- or a plain vacuum (does not reclaim to OS but does not lock):
VACUUM users;`,
    whatHappens:
      'All reads and writes are blocked while the table is copied and indexes are rebuilt. If the disk fills or the process is interrupted, you can be left with extra space usage and a long rollback.',
    checklist: [
      'Do not put VACUUM FULL in a schema migration.',
      'Use pg_repack for online bloat removal, or a scheduled window.',
      'Check free disk before any rewrite.',
      'Investigate why bloat happened: long transactions, replication slots, autovacuum settings.',
    ],
    faqs: [
      {
        q: 'Does VACUUM FULL block reads?',
        a: 'Yes, it takes ACCESS EXCLUSIVE.',
      },
      {
        q: 'Is pg_repack completely safe?',
        a: 'It is much more online, but it needs triggers, disk space, and an exclusive lock at the final swap. Understand its constraints.',
      },
      {
        q: 'Will a normal VACUUM reclaim disk?',
        a: 'It marks space reusable inside the table but usually does not return it to the OS. That is often enough.',
      },
    ],
  },
  {
    slug: 'postgres-reindex-concurrently',
    title: 'REINDEX CONCURRENTLY: rebuild a Postgres index online',
    description: 'Plain REINDEX takes strong locks. Postgres 12+ supports REINDEX CONCURRENTLY, with caveats for system catalogs and large indexes.',
    intro:
      'Index bloat or corruption often leads to REINDEX. The plain form takes locks that can block writes for the whole rebuild; REINDEX CONCURRENTLY (Postgres 12+) builds a new index alongside the old one and swaps it with a brief lock.',
    ruleIds: ['MS018'],
    badSql: 'REINDEX TABLE orders;',
    goodSql: 'REINDEX TABLE CONCURRENTLY orders;',
    whatHappens:
      'Non-concurrent REINDEX locks the index and often the table against writes. Concurrent REINDEX does more work and takes longer, but keeps ordinary traffic going. It cannot run inside a transaction and may fail on unique indexes with duplicate-like issues during the swap.',
    checklist: [
      'Use Postgres 12+ for concurrent reindex.',
      'Run it outside a transaction.',
      'Monitor disk usage: it builds a second index.',
      'Reindex a specific index if you know the bloated one.',
    ],
    faqs: [
      {
        q: 'Can REINDEX CONCURRENTLY run in a transaction?',
        a: 'No. It also takes a SHARE UPDATE EXCLUSIVE lock on the table.',
      },
      {
        q: 'What about TOAST tables?',
        a: 'Version support and behavior differ; check the docs for your version before automating.',
      },
      {
        q: 'Is REINDEX the same as rebuilding via CREATE INDEX?',
        a: 'Conceptually similar. Concurrent reindex handles the swap for you; a manual concurrent duplicate index gives you control over the name and timing.',
      },
    ],
  },
  {
    slug: 'squawk-alternative',
    title: 'Squawk alternative: browser-first Postgres migration analysis',
    description: 'Compare Squawk, the Rust Postgres migration linter, with LockLint: interactive browser workbench, generated rewrites, SARIF and a CI-ready CLI.',
    intro:
      'Squawk is a respected Rust linter for Postgres migrations. It is fast, scriptable and CI-friendly. LockLint targets a different workflow: an interactive browser workbench that explains locks and generates safe multi-step SQL, plus a CLI with SARIF output for CI.',
    ruleIds: ['MS001', 'MS005', 'MS006', 'MS007'],
    badSql: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;',
    goodSql: `ALTER TABLE users ADD COLUMN plan text;
-- backfill
ALTER TABLE users ADD CONSTRAINT users_plan_nn CHECK (plan IS NOT NULL) NOT VALID;
ALTER TABLE users VALIDATE CONSTRAINT users_plan_nn;
ALTER TABLE users ALTER COLUMN plan SET NOT NULL;`,
    whatHappens:
      'Both tools flag dangerous DDL. The practical difference is where the check runs and what you get back: a JSON/SARIF artifact for automation versus an interactive report with rewrites and shareable state.',
    checklist: [
      'Pick the linter that fits your team’s workflow, not the benchmark.',
      'Run it on every migration file, including raw SQL.',
      'Make the failure threshold explicit.',
      'Upload results to the PR so reviewers see them.',
    ],
    faqs: [
      {
        q: 'Is LockLint better than Squawk?',
        a: 'They overlap. Squawk is a mature CLI linter; LockLint adds a browser workbench, generated rewrites, scoring and CI integration. Use whichever removes friction from your process.',
      },
      {
        q: 'Can I migrate my Squawk rules?',
        a: 'The concepts map (lock risk, rewrites, constraints), but rule IDs differ. Start with failOn high and tune.',
      },
      {
        q: 'Do I need a database for either?',
        a: 'No. Both are static analyzers over migration text.',
      },
    ],
  },
  {
    slug: 'strong-migrations-for-postgres',
    title: 'strong_migrations for Postgres teams beyond Rails',
    description: 'strong_migrations is Rails-first. Learn how to get equivalent protections for raw SQL, Prisma, Django, Go and CI pipelines.',
    intro:
      'strong_migrations earned its reputation by making ActiveRecord migrations safe by default. The underlying lessons are database lessons, not Ruby lessons: avoid exclusive locks on big tables, build indexes concurrently, validate constraints separately, and set timeouts.',
    ruleIds: ['MS001', 'MS004', 'MS005', 'MS019'],
    badSql: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;',
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE users ADD COLUMN plan text;
-- backfill in batches, then:
ALTER TABLE users ADD CONSTRAINT users_plan_nn CHECK (plan IS NOT NULL) NOT VALID;
ALTER TABLE users VALIDATE CONSTRAINT users_plan_nn;
ALTER TABLE users ALTER COLUMN plan SET NOT NULL;`,
    whatHappens:
      'If any part of your stack writes SQL outside ActiveRecord, the Rails gem cannot see it. A language-agnostic gate closes that gap without asking every service to adopt Ruby.',
    checklist: [
      'Keep strong_migrations if it is already working for Rails.',
      'Add a shared SQL-level gate in CI for everything else.',
      'Trace generated SQL from every ORM you use.',
      'Agree on a team policy for fail thresholds.',
    ],
    faqs: [
      {
        q: 'Does LockLint replace strong_migrations?',
        a: 'No. It complements it at the SQL artifact level. strong_migrations can block at development time; LockLint can gate any migration in CI.',
      },
      {
        q: 'Is strong_migrations only for Rails?',
        a: 'It is built around ActiveRecord in Rails. Other ecosystems need other tools.',
      },
      {
        q: 'What is the minimum viable policy?',
        a: 'Fail on high and critical, warn on medium, and require a lock_timeout in any migration that requests exclusive locks.',
      },
    ],
  },
  {
    slug: 'postgres-migration-linter',
    title: 'Postgres migration linter: what it should catch',
    description: 'A good Postgres migration linter catches exclusive locks, table rewrites, index builds, foreign key validation, data loss and long backfills. See the checklist.',
    intro:
      'There is no shortage of SQL formatters. A migration linter is different: it reasons about operational risk. The useful ones explain the lock, the affected object, and what to do instead, with stable rule IDs you can discuss in review.',
    ruleIds: ['MS001', 'MS003', 'MS005', 'MS007', 'MS016', 'MS019'],
    badSql: `ALTER TABLE events ALTER COLUMN id TYPE bigint;
CREATE INDEX idx_events_user ON events (user_id);
ALTER TABLE events ADD CONSTRAINT events_user_fk FOREIGN KEY (user_id) REFERENCES users (id);`,
    goodSql: `SET lock_timeout = '5s';
-- expand/contract the type change, backfill, rename later
CREATE INDEX CONCURRENTLY idx_events_user ON events (user_id);
ALTER TABLE events ADD CONSTRAINT events_user_fk
  FOREIGN KEY (user_id) REFERENCES users (id) NOT VALID;
ALTER TABLE events VALIDATE CONSTRAINT events_user_fk;`,
    whatHappens:
      'Each statement can block or rewrite independently. Together they can hold multiple locks in one transaction. A good linter aggregates the report into a score and tells you the riskiest lock.',
    checklist: [
      'Explain every finding, not just “bad SQL”.',
      'Give a concrete rewrite when possible.',
      'Support severity and per-rule policy.',
      'Emit machine-readable JSON/SARIF.',
      'Never connect to production to do it.',
    ],
    faqs: [
      {
        q: 'Can a linter know my table size?',
        a: 'Not from SQL alone. LockLint takes a size hint and escalates severity; it never claims exact durations.',
      },
      {
        q: 'Should linting run pre-commit or CI?',
        a: 'Both can help. CI is the reliable gate; editor feedback is faster.',
      },
      {
        q: 'What should the default failure threshold be?',
        a: 'High is a sane default: it catches lockouts and rewrites while letting informational findings through.',
      },
    ],
  },
  {
    slug: 'github-action-postgres-migration',
    title: 'GitHub Action for Postgres migration safety',
    description: 'A complete GitHub Actions recipe using RadToMe/LockLint@v1 to lint changed Postgres migrations, post PR comments with safe rewrites, and upload SARIF.',
    intro:
      'A pull request is the right place to catch a dangerous migration: cheap to fix, before the lock is real. The zero-dependency RadToMe/LockLint@v1 GitHub Action runs directly on node24, checks only changed SQL migrations, posts a sticky PR comment with safe rewrites, and uploads SARIF to GitHub Code Scanning.',
    ruleIds: ['MS001', 'MS005', 'MS006', 'MS019'],
    badSql: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;',
    goodSql: `ALTER TABLE users ADD COLUMN plan text;
ALTER TABLE users ADD CONSTRAINT users_plan_nn CHECK (plan IS NOT NULL) NOT VALID;
ALTER TABLE users VALIDATE CONSTRAINT users_plan_nn;
ALTER TABLE users ALTER COLUMN plan SET NOT NULL;`,
    whatHappens:
      'Without a PR gate, the migration merges and runs later, often in a deploy window with no reviewer looking at locks. With RadToMe/LockLint@v1, findings appear inline as PR annotations, in a sticky PR comment with the generated safe rewrite, and in GitHub Code Scanning via SARIF.',
    checklist: [
      'Add uses: RadToMe/LockLint@v1 with changed-from: auto and comment: true.',
      'Start non-blocking with fail-on: never for two weeks, then switch to fail-on: high.',
      'Set path: to your framework glob (for example prisma/migrations/**/*.sql, drizzle/**/*.sql, or supabase/migrations/**/*.sql).',
      'Upload the SARIF file with if: always() so findings still land when policy fails.',
      'Require the check in branch protection once the team is calibrated.',
    ],
    faqs: [
      {
        q: 'Do I need an API key for the Action?',
        a: 'No. The Action runs the LockLint engine directly on GitHub’s node24 runtime with zero external dependencies and no hosted service.',
      },
      {
        q: 'Can I roll out LockLint without breaking PRs right away?',
        a: 'Yes. Set fail-on: never with comment: true so engineers see lock warnings and safe rewrites on pull requests before you enforce the gate.',
      },
      {
        q: 'Can I check only changed migrations in each pull request?',
        a: 'Yes. Set changed-from: auto (with fetch-depth: 0 on actions/checkout) and LockLint diffs against the PR base automatically.',
      },
    ],
  },
  {
    slug: 'drizzle-postgres-migration-lock',
    title: 'Drizzle Kit migrations that lock Postgres (and how to catch them in CI)',
    description: 'Review Drizzle Kit SQL migrations for ACCESS EXCLUSIVE locks, non-concurrent index builds, and table rewrites before they deploy to Postgres.',
    intro:
      'Drizzle Kit generates plain SQL files inside drizzle/**/*.sql. Because those files are ordinary SQL, you can lint every generated migration in pull requests with LockLint before Drizzle pushes it to production.',
    ruleIds: ['MS001', 'MS005', 'MS006', 'MS019', 'MS020'],
    badSql: `-- drizzle/0004_add_plan.sql
ALTER TABLE "users" ADD COLUMN "plan" text NOT NULL;
CREATE INDEX "users_plan_idx" ON "users" ("plan");`,
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE "users" ADD COLUMN "plan" text;
-- backfill existing rows in batches
ALTER TABLE "users" ADD CONSTRAINT "users_plan_nn"
  CHECK ("plan" IS NOT NULL) NOT VALID;
ALTER TABLE "users" VALIDATE CONSTRAINT "users_plan_nn";
ALTER TABLE "users" ALTER COLUMN "plan" SET NOT NULL;
ALTER TABLE "users" DROP CONSTRAINT "users_plan_nn";

-- separate non-transactional migration:
CREATE INDEX CONCURRENTLY "users_plan_idx" ON "users" ("plan");`,
    whatHappens:
      'Adding a NOT NULL column without a default verifies every row under ACCESS EXCLUSIVE, blocking reads and writes. A regular CREATE INDEX holds a SHARE lock that blocks writes for the entire build. Adding a lock_timeout and splitting concurrent indexes avoids cascading queue timeouts.',
    checklist: [
      'Commit generated drizzle/**/*.sql files and review them like application code.',
      'Add RadToMe/LockLint@v1 with path: drizzle/**/*.sql and changed-from: auto.',
      'Split CREATE INDEX CONCURRENTLY into a migration that runs outside a transaction block.',
      'Use SET lock_timeout before ALTER TABLE statements on high-traffic tables.',
    ],
    faqs: [
      {
        q: 'Which path glob should I use for Drizzle in GitHub Actions?',
        a: 'Use path: drizzle/**/*.sql (or your custom drizzle.config out directory) with changed-from: auto to check only new migrations on each PR.',
      },
      {
        q: 'Does LockLint work with drizzle-kit push?',
        a: 'No. LockLint analyzes generated SQL migration files. Prefer drizzle-kit generate so you can inspect and gate SQL changes before production.',
      },
      {
        q: 'Can I preview a Drizzle migration locally before pushing?',
        a: 'Yes. Run npx locklint check drizzle/ or paste the generated SQL directly into the LockLint browser playground.',
      },
    ],
  },
  {
    slug: 'supabase-postgres-migration-lock',
    title: 'Supabase Postgres migrations: catching locking DDL before deploy',
    description: 'Catch ACCESS EXCLUSIVE locks, blocking index builds, and unsafe constraints in supabase/migrations/**/*.sql with LockLint and GitHub Actions.',
    intro:
      'Supabase CLI stores timestamped SQL migrations under supabase/migrations/**/*.sql. Running LockLint on those files in CI catches locking DDL, missing lock timeouts, and blocking foreign keys before a Supabase deploy hits your production database.',
    ruleIds: ['MS001', 'MS005', 'MS007', 'MS019', 'MS020'],
    badSql: `-- supabase/migrations/20261225090000_add_org_fk.sql
ALTER TABLE "public"."projects" ADD COLUMN "org_id" uuid NOT NULL;
ALTER TABLE "public"."projects"
  ADD CONSTRAINT "projects_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "public"."orgs" ("id");
CREATE INDEX "projects_org_id_idx" ON "public"."projects" ("org_id");`,
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE "public"."projects" ADD COLUMN "org_id" uuid;
-- backfill org_id in batches
ALTER TABLE "public"."projects"
  ADD CONSTRAINT "projects_org_id_fkey"
  FOREIGN KEY ("org_id") REFERENCES "public"."orgs" ("id") NOT VALID;
ALTER TABLE "public"."projects" VALIDATE CONSTRAINT "projects_org_id_fkey";

-- separate non-transactional migration:
CREATE INDEX CONCURRENTLY "projects_org_id_idx" ON "public"."projects" ("org_id");`,
    whatHappens:
      'An immediate foreign key takes a lock on both the referencing and referenced tables while checking every row. Combined with a NOT NULL column and a non-concurrent index build, Supabase API traffic can stall behind the migration lock queue.',
    checklist: [
      'Add RadToMe/LockLint@v1 with path: supabase/migrations/**/*.sql and changed-from: auto.',
      'Add foreign keys with NOT VALID first, then run VALIDATE CONSTRAINT.',
      'Keep CREATE INDEX CONCURRENTLY outside a transaction block.',
      'Set lock_timeout so a blocked migration aborts cleanly instead of piling up API requests.',
    ],
    faqs: [
      {
        q: 'Which path glob should I use for Supabase migrations?',
        a: 'Use path: supabase/migrations/**/*.sql with changed-from: auto in GitHub Actions, or run npx locklint check supabase/migrations locally.',
      },
      {
        q: 'Does LockLint connect to my Supabase project?',
        a: 'Never. LockLint is pure static analysis over your SQL files; it does not need your database URL, anon key, or service role key.',
      },
      {
        q: 'Will LockLint catch locking DDL inside supabase db diff output?',
        a: 'Yes. Save the diff into supabase/migrations/*.sql and LockLint analyzes every statement with lock modes and safe multi-step rewrites.',
      },
    ],
  },
  {
    slug: 'safe-postgres-migration-checklist',
    title: 'The safe Postgres migration checklist',
    description: 'A practical pre-merge checklist for Postgres migrations: locks, rewrites, indexes, constraints, backfills, timeouts, rollback and monitoring.',
    intro:
      'Most migration incidents come from a short list of mistakes. Run this checklist before merging DDL on a table that serves traffic. It is deliberately boring and takes two minutes.',
    ruleIds: ['MS001', 'MS004', 'MS005', 'MS007', 'MS019', 'MS020'],
    badSql: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;',
    goodSql: `SET lock_timeout = '5s';
ALTER TABLE users ADD COLUMN plan text;
-- backfill
ALTER TABLE users ADD CONSTRAINT users_plan_nn CHECK (plan IS NOT NULL) NOT VALID;
ALTER TABLE users VALIDATE CONSTRAINT users_plan_nn;
ALTER TABLE users ALTER COLUMN plan SET NOT NULL;`,
    whatHappens:
      'Each item removes one class of outage: exclusive lock duration, write blocking, long transactions, unbounded data changes, and accidental data loss.',
    checklist: [
      'Does it take ACCESS EXCLUSIVE? For how long: metadata, scan or rewrite?',
      'Does it build an index? Is it CONCURRENTLY, outside a transaction?',
      'Does it add a constraint? Is it NOT VALID first?',
      'Does it backfill? Is it batched and committed between batches?',
      'Is lock_timeout set?',
      'Does it drop or rename anything still used by deployed code?',
      'Is there a backup and a rollback plan?',
      'Can it be retried safely (IF EXISTS / IF NOT EXISTS)?',
      'Have you run it on a production-sized copy?',
      'Who monitors pg_locks and replication lag during deploy?',
    ],
    faqs: [
      {
        q: 'What is the single most important item?',
        a: 'lock_timeout. It bounds the blast radius of every other mistake.',
      },
      {
        q: 'Should every migration be reversible?',
        a: 'Prefer it, but a destructive change may not be truly reversible. Backups matter more than a fake down migration.',
      },
      {
        q: 'Can LockLint check this automatically?',
        a: 'Most of it, yes: the analyzer covers lock modes, rewrites, index concurrency, constraints, backfills and lock timeout hygiene.',
      },
    ],
  },
  {
    slug: 'zero-downtime-postgres-migration',
    title: 'Zero-downtime Postgres migrations: expand, backfill, contract',
    description: 'The expand/contract pattern for schema changes: add new shape, dual-write, backfill, switch reads, remove old. Applied to columns, types, renames and constraints.',
    intro:
      'Zero downtime is not a magic ALTER option. It is a deployment pattern: expand the schema so old and new code both work, migrate data in the background, then contract once no code needs the old shape.',
    ruleIds: ['MS003', 'MS011', 'MS012', 'MS016'],
    badSql: `ALTER TABLE users RENAME COLUMN email TO email_address;
ALTER TABLE events ALTER COLUMN id TYPE bigint;`,
    goodSql: `-- expand
ALTER TABLE users ADD COLUMN email_address text;
ALTER TABLE events ADD COLUMN id_big bigint;

-- deploy dual-writes; backfill in batches
UPDATE users SET email_address = email WHERE email_address IS NULL;
UPDATE events SET id_big = id WHERE id_big IS NULL;

-- switch reads, verify, then contract
ALTER TABLE users DROP COLUMN email;
ALTER TABLE events DROP COLUMN id;`,
    whatHappens:
      'Single-step changes assume no old code is running. Rolling deploys, retries, background jobs and replicas violate that assumption. Expand/contract keeps every version of the app compatible with the schema at all times.',
    checklist: [
      'Design the schema so N and N+1 app versions both work.',
      'Dual-write during the transition.',
      'Backfill in idempotent batches.',
      'Verify counts and application behavior before contracting.',
      'Keep a rollback path for each phase.',
    ],
    faqs: [
      {
        q: 'Is a nullable column always zero-downtime?',
        a: 'Adding it is metadata-only, yes. The constraints, indexes and code changes around it still need care.',
      },
      {
        q: 'How long should the transition last?',
        a: 'Until all old code is drained: at least one full deploy cycle, often a day or a week.',
      },
      {
        q: 'What about foreign keys in expand/contract?',
        a: 'Add them NOT VALID during expansion, validate after the data is consistent, and avoid dropping them until consumers are gone.',
      },
    ],
  },
];
