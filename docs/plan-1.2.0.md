# LockLint 1.2.0 Release & Implementation Specification

Grounded in `v1.1.0`: deterministic SQL scanner/engine (no DB, 100 KiB limit per single file), 37 rules (`MS001`–`MS037`), rewrites + single-line PR suggestions, CLI + GitHub Action + LSP + VS Code wrapper + browser playground, and SARIF/JSON/Markdown/JUnit/HTML/GitHub outputs.

> **Implementation note for coding agents / low-level models:**
> - **Zero runtime dependencies** in `@locklint/engine`, `locklint` (depends only on `@locklint/engine`), `@locklint/lsp` (depends only on `@locklint/engine`), and `action/index.mjs` (Node 24 built-ins only: `node:fs/promises`, `node:path`, `node:crypto`, `node:child_process`, `node:url`). Never `npm install` external runtime libraries.
> - **No regex catastrophic backtracking (ReDoS):** use `topLevelTokens()`, `splitTopLevel()`, `codeOnly()`, or linear character loops (`O(n)`), matching existing patterns in `packages/engine/src/parser.ts` and `packages/engine/src/operations.ts`.
> - **ESM imports require `.js` extensions** in TypeScript source files (`import { ... } from './types.js';`).
> - **Rebuild Action bundle after engine/CLI changes:** `action/index.mjs` is generated from `scripts/action-entry.mjs` → `packages/cli/src/action.ts` via `npm run build:action` (`scripts/build-action.mjs`). CI fails `npm run check:action` if `action/index.mjs` is stale.
> - **Preserve backward compatibility:** `analyzeSql(sql, options)` signature, `AnalysisReport` (`schemaVersion: 1`), `v1` share links (`apps/web/src/lib/share.ts`), `v1` baselines (`packages/cli/src/baseline.ts`), and existing `.locklint.json` keys must continue working unchanged.

---

## Release thesis (`1.1.0` → `1.2.0`)

1. **Deeper Postgres intelligence:** cross-file **Migration Fact Graph**, `DO $$` DDL parsing, migration-tool directive awareness (`goose`, `dbmate`, `golang-migrate`, Liquibase), and **9 high-signal new rules** (`MS038`–`MS046`, 46 total).
2. **Operator-grade PR & CI workflows:** **"Will this block prod?"** per-table impact matrix, lock-conflict Action outputs (`blocks-writes`, `blocks-reads`, `tables-locked`), content-anchored baselines (`v2`), policy packs, and multi-line PR suggestions.
3. **End-to-end rollout planning:** `locklint plan` (deploy-phased expand / concurrent / backfill / contract artifacts), `locklint snapshot` (`schema.sql` import), `locklint watch`, `locklint stats-query`, and ORM SQL-pipe support (`--from-command`).
4. **Zero-setup Editor & Playground upgrades:** standalone VS Code extension (bundled LSP, no global npm install), LSP hover lock-conflict info + `.locklint.json` parity + `source.fixAll`, and a **multi-file Playground** with a Postgres Lock Compatibility Matrix and Rollout Plan view.

---

## Codebase architecture map (where every change goes)

| Package / File | Responsibility & `1.2.0` touchpoints |
| --- | --- |
| `packages/engine/src/types.ts` | Shared types (`Finding`, `Operation`, `OperationDetails`, `AnalyzeOptions`, `PolicyConfig`, plus new `SchemaSnapshot`, `TableImpact`, `MultiFileReport`, `RolloutPlan`, `PolicyPackName`). |
| `packages/engine/src/parser.ts` | `splitSqlChunks`, `parseSql` — add down-migration boundary detection (`-- +goose Down`, `-- migrate:down`, `--rollback`) and top-level `DO $$ ... $$` body extraction. |
| `packages/engine/src/operations.ts` | `extractOperations`, `parseAlterTable` — parse `CREATE TABLE` column definitions `(name, type, notNull, hasDefault, references)`, `DROP ... CASCADE`, `CREATE/ALTER/ENABLE/DISABLE TRIGGER`, `ALTER TYPE ... ADD VALUE`, `REPLICA IDENTITY`, `CREATE/ALTER VIEW`, `SET [LOCAL]`. |
| `packages/engine/src/schema.ts` *(new)* | Pure Fact Graph state reducer (`createEmptySchema`, `applyStatementToSchema`, `serializeSnapshot`, `parseSnapshot`, `isBinaryCoercibleTypeChange`). |
| `packages/engine/src/locks.ts` | `getLockInfo`, `LOCK_RANK`, plus static Postgres 8×8 **Lock Conflict Matrix** (`LOCK_CONFLICTS` + `blockedQueryTypes(level)`) used by PR reports, LSP hover, and Playground. |
| `packages/engine/src/catalog.ts` | Rule metadata (`RULES`, `RULE_BY_ID`) — add `MS038`–`MS046` with exact `id`, `slug`, `title`, `severity`, `category`, `summary`, `why`, `lock`, `badExample`, `goodExample`, `seoKeywords`. |
| `packages/engine/src/rules.ts` | `evaluateRules` — accept optional `schema: SchemaState`, update `MS003`/`MS004`/`MS035`, expand `DISABLE_TX_RE`, evaluate `MS038`–`MS046`. |
| `packages/engine/src/rewrites.ts` | `buildRewrite`, `buildInlineFix` — add rewrites for `MS038`–`MS046`, expand `buildInlineFix` to multi-line single-statement spans where zero-placeholder safe. |
| `packages/engine/src/policy.ts` | `POLICY_PACKS` (`safe`, `strict`, `zero-downtime`), `resolvePolicyPack()`, `normalizePolicy()`. |
| `packages/engine/src/plan.ts` *(new)* | Pure rollout planner (`buildRolloutPlan`) partitioning findings/statements into `01-expand`, `02-concurrent`, `03-backfill`, `04-contract` + Markdown checklist & verification SQL. |
| `packages/engine/src/analyze.ts` | Keep `analyzeSql()`, add `analyzeMigrations(files, options)` returning `MultiFileReport` (per-file reports, evolved `SchemaSnapshot`, aggregated `tableImpacts`, lock timeline). |
| `packages/engine/src/format.ts` | `formatMarkdown`, `formatImpactMatrixMarkdown`, `formatSarif`, `formatSarifBatch` — add `docsSlug` links (`https://radtome.github.io/LockLint/guides/<slug>/`) and top-of-report PR Impact Matrix. |
| `packages/engine/src/index.ts` | Re-export all new public functions and types (`analyzeMigrations`, `buildRolloutPlan`, `POLICY_PACKS`, `LOCK_CONFLICTS`, schema snapshot helpers). |
| `packages/cli/src/baseline.ts` | Support `version: 1` (read) and `version: 2` (read/write with `{ ruleId, table?, column?, statementHash, line? }`), plus partitioned `{ activeFindings, baselinedFindings }`. |
| `packages/cli/src/run.ts` | CLI subcommands (`check`, `plan`, `snapshot`, `watch`, `stats-query`, upgraded `init`), flags (`--include-down`, `--schema-snapshot`, `--policy-pack`, `--new-only`, `--from-command`), `extends: "locklint:<pack>"`. |
| `packages/cli/src/action.ts` | Action runner — multi-line `start_line`..`line` PR suggestions, new outputs (`blocks-writes`, `blocks-reads`, `tables-locked`), history replay when `changed-from` is set, framework detection sharing with `init`. |
| `packages/lsp/src/server.ts` | Config discovery (`.locklint.json` walk-up from `file://` URI), `textDocument/hover`, `source.fixAll` code action, `codeDescription.href` on diagnostics. |
| `editors/vscode/` | Bundle `@locklint/lsp` & `@locklint/engine` into `editors/vscode/server/server.mjs` at build time; resolve bundled path first unless user explicitly set `locklint.serverPath`. |
| `apps/web/src/` | `AnalyzerPage.tsx` multi-file tabs, Impact/Lock Matrix tab, Rollout Plan tab, Lock Explainer drawer, `share.ts` `v: 2` token (backward-compatible with `v: 1`), new ORM samples in `samples.ts`. |
| `locklint.schema.json` & `action.yml` | Add new config keys (`schemaSnapshot`, `policyPack`, `includeDown`, `extends` pack enum/string) and Action inputs/outputs. |

---

## Pillar 1 — Engine intelligence & new rules (`@locklint/engine`)

### 1. Scoped schema-aware analysis ("Migration Fact Graph") + `analyzeMigrations()`

#### Exact data structures (`packages/engine/src/schema.ts` & `types.ts`)
Keep table/column keys normalized with `normalizeTableKey()` (`packages/engine/src/locks.ts`: unquoted identifiers lowercased, `"Quoted"` identifiers preserving inner characters or matched consistently with `unquoteIdent`; unqualified `users` and `public.users` normalized so `public.` is the default schema when unqualified).

```ts
export interface ColumnFact {
  name: string;
  type: string;          // canonical lowercase type, e.g. "varchar(50)", "text", "integer", "bigint"
  nullable: boolean | 'unknown';
  hasDefault: boolean;
}

export interface IndexFact {
  name?: string;
  columns: string[];     // ordered normalized column names; expressions stored verbatim
  unique: boolean;
  valid: boolean;        // false only if explicitly marked invalid
}

export interface ForeignKeyFact {
  name?: string;
  columns: string[];
  referencedTable: string;
}

export interface TableFact {
  name: string;
  createdInSession: boolean;     // true if CREATE TABLE occurred inside the active PR/diff set (not pre-existing baseline)
  createdInFile?: string;
  columns: Record<string, ColumnFact>;
  validatedNotNullChecks: string[]; // columns proven non-null via ADD CONSTRAINT ... CHECK (col IS NOT NULL) + VALIDATE
  indexes: IndexFact[];
  foreignKeys: ForeignKeyFact[];
  rlsEnabled: boolean;
  policies: string[];
}

export interface SchemaSnapshot {
  version: 1;
  tables: Record<string, TableFact>;
  enums: Record<string, string[]>;
}
```

#### Implementation checklist
- [ ] **Conservative unknown rule:** if `schema.tables[table]` or `table.columns[col]` is absent (or `nullable === 'unknown'`), rules **must behave identically to `v1.1.0`** — never suppress or downgrade severity on missing facts.
- [ ] **`CREATE TABLE` column parser (`operations.ts`):** split the outer `(...)` column/constraint list using `splitTopLevel(body, ',')`. Extract column names, data types, `NOT NULL`, `DEFAULT`, inline `PRIMARY KEY` (auto-adds unique index on PK columns + `nullable: false`), inline `UNIQUE` (auto-adds unique index), inline `REFERENCES`, and table-level `PRIMARY KEY (...)` / `UNIQUE (...)` / `FOREIGN KEY (...)` / `CHECK (col IS NOT NULL)`.
- [ ] **Schema transitions (`applyStatementToSchema`):** apply `CREATE TABLE`, `DROP TABLE`, `ALTER TABLE` (`ADD COLUMN`, `DROP COLUMN`, `ALTER COLUMN TYPE`, `SET/DROP NOT NULL`, `SET/DROP DEFAULT`, `RENAME TO`, `RENAME COLUMN`, `ADD CONSTRAINT`, `VALIDATE CONSTRAINT`, `DROP CONSTRAINT`, `ENABLE/DISABLE ROW LEVEL SECURITY`), `CREATE [UNIQUE] INDEX`, `DROP INDEX`, `CREATE/DROP POLICY`, and `CREATE/ALTER/DROP TYPE ... AS ENUM`.
- [ ] **Streaming/chunked snapshot parsing:** `extractSchemaFromSql(sql, initialSchema)` processes statement chunks via a streaming/generator splitter without rejecting inputs `> MAX_SQL_BYTES` (100 KiB), up to a dedicated `MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024` (10 MiB), so multi-megabyte `pg_dump --schema-only` files work cleanly.
- [ ] **`MS003` (`alter_type`) exact coercion table (`isBinaryCoercibleTypeChange(fromType, toType, pgVersion)`):**
  - Safe metadata-only (`info` or suppressed rewrite warning, no table rewrite):
    - `varchar(N)` → `varchar(M)` where `M >= N`, or `varchar(N)` / `varchar` → `text`.
    - `numeric(P, S)` → `numeric(P2, S)` where `P2 >= P` and `S === S2`, or `numeric(P, S)` → unconstrained `numeric`.
    - `varbit(N)` → `varbit(M)` where `M >= N`; `cidr` → `inet`.
    - `timestamp` ↔ `timestamptz` **only** if `USING` is absent and `TimeZone = 'UTC'` cannot be proven statically → keep `medium` warning explaining session `TimeZone` dependency (do not silently mark safe!).
  - Known rewrite (`critical`, no hedging text): narrowing `varchar(100)` → `varchar(50)`, `int4`/`integer` → `int8`/`bigint`, `text` → `varchar(N)`, changing `numeric` scale `S`, or any `USING` clause.
  - Unknown `fromType`: keep existing `1.1.0` message/severity.
- [ ] **Cross-file `MS004` (`SET NOT NULL`):** skip `MS004` when `ColumnFact.nullable === false` (no-op) or `table.validatedNotNullChecks` includes `column` (Postgres 12+ skips the table scan when a validated `CHECK (col IS NOT NULL)` exists; on `postgresVersion < 12`, still emit `MS004` because PG < 12 scans anyway).
- [ ] **Cross-file `MS035` (RLS) & new-table grace:** track `rlsEnabled` and `policies` across files; only emit `MS035` if at the end of the migration (or PR migration set) `rlsEnabled && policies.length === 0`. Tables with `createdInSession === true` (created in an earlier file *within the same PR diff*, not in historical baseline!) receive the same `newTable` lock exemption as same-file `CREATE TABLE`.
- [ ] **Multi-file API `analyzeMigrations(files: Array<{ path: string; sql: string; changed?: boolean }>, options)`:**
  - Sorts or iterates files in caller order (CLI passes lexicographical code-point order matching migration timestamps).
  - Replays files with `changed === false` into `SchemaSnapshot` **without** emitting findings for them (powers `--changed-from` history replay!).
  - Analyzes files with `changed !== false` against the live `SchemaSnapshot`, advancing the snapshot after each file.

### 2. Migration-tool wrappers, down-migrations & `DO $$` blocks

- [ ] **Down-migration file skip (`packages/cli/src/run.ts` & `action.ts`):**
  - When expanding directories/globs or `--changed-from`, skip files matching `/\.(down|undo)\.sql$/i` (covers `golang-migrate` `*.down.sql` and Flyway Undo `U*` / `*.undo.sql`) **unless** `--include-down` (or `.locklint.json` `"includeDown": true`) is passed or the user explicitly passed that exact filename on the CLI.
- [ ] **In-file down-section truncation (`packages/engine/src/parser.ts`):**
  - Unless `options.includeDown === true`, scan real line comments (outside strings and dollar quotes):
    - `-- +goose Down` → ignore lines until `-- +goose Up` or EOF.
    - `-- migrate:down` → ignore lines until `-- migrate:up` or EOF.
    - `--rollback` or `-- rollback` (Liquibase formatted SQL, when file contains `--liquibase formatted sql` or `--changeset`) → ignore that rollback comment/directive line(s).
  - Preserve original 1-based line numbers for any statements remaining after a skipped section!
- [ ] **Transaction-disable directives (`packages/engine/src/rules.ts`):**
  - Update `DISABLE_TX_RE`:
    ```ts
    const DISABLE_TX_RE =
      /prisma-migrate-disable-transaction|disable_ddl_transaction|\bflyway:executeInTransaction\s*=\s*false\b|\+goose\s+NO\s+TRANSACTION\b|\bmigrate:transaction:false\b|\brunInTransaction\s*:\s*false\b/i;
    ```
  - Extend `MigrationFramework` union in `types.ts` to `'prisma' | 'drizzle' | 'supabase' | 'flyway' | 'rails' | 'goose' | 'dbmate' | 'liquibase' | 'golang-migrate'` (keep `'goose'`, `'dbmate'`, `'liquibase'`, `'golang-migrate'` in `TRANSACTIONAL_FRAMEWORKS` where transactional by default).
- [ ] **Top-level `DO $$ ... $$` DDL extraction (`packages/engine/src/parser.ts` or `operations.ts`):**
  - When a statement starts with `DO` (`/^do\b/i`) and contains a dollar-quoted body (`$$...$$` or `$tag$...$tag$`):
    1. Extract the inner body string and its exact starting line offset in the outer file.
    2. Strip PL/pgSQL control wrappers (`DECLARE ... BEGIN`, `IF ... THEN`, `ELSIF ... THEN`, `ELSE`, `END IF;`, `EXCEPTION WHEN ... THEN`, trailing `END;`) linearly without nested regexes, **and** extract static single-quoted SQL strings passed to `EXECUTE '...'` (unescaping `''` → `'`).
    3. Feed extracted inner SQL statements through `parseSql()` + `extractOperations()` with **adjusted `startLine` / `endLine`** (`outerBodyStartLine + innerLine - 1`) and `inTransaction: true` (`DO` blocks always execute inside a transaction context — so `CREATE INDEX CONCURRENTLY` inside `DO $$` triggers `MS006`!).
    4. Cap `DO` recursion depth at `2` so adversarial nested dollar-quotes stay strictly `O(n)`.
- [ ] **Mixed transactional + non-transactional file check:**
  - If a single file contains a `CONCURRENTLY` (or `ALTER TYPE ... ADD VALUE` on PG < 12, or `VACUUM`) operation **alongside** regular DDL (`ALTER TABLE`, `CREATE TABLE`, `UPDATE`, etc.) and has a transaction-disable directive, emit a clear warning on `MS006` / `MS020` noting that partial failure leaves preceding DDL committed without rollback, or fails outright if the runner keeps transactions enabled.

### 3. New high-signal Postgres rules (`MS038`–`MS046`, 37 → 46 rules)

Every rule below **must** be added to `packages/engine/src/catalog.ts`, evaluated in `packages/engine/src/rules.ts`, given a rewrite in `packages/engine/src/rewrites.ts` (when deterministic SQL exists), and automatically picked up by `scripts/generate-seo.mjs` (verify `npm run seo` + `npm run e2e` pass unique title/description checks!).

| ID | Slug | Default Severity (`safe`) | Category | Trigger condition & exact behavior |
| --- | --- | --- | --- | --- |
| `MS038` | `unindexed-foreign-key` | `medium` (`high` on `large`/`huge` tables or `strict`) | `locking` | `ADD FOREIGN KEY (c1, ...)` or `CREATE TABLE` column/table `REFERENCES` where no existing index in `SchemaState` (or created in the same migration/PR) has `[c1, ...]` as its leading column prefix. Rewrite: `CREATE INDEX CONCURRENTLY idx_<table>_<col> ON <table> (<cols>);`. |
| `MS039` | `drop-cascade` | `high` | `data-loss` | `DROP TABLE`, `DROP COLUMN`, `DROP VIEW`, `DROP MATERIALIZED VIEW`, `DROP TYPE`, `DROP FUNCTION`, or `DROP SCHEMA` with `\bcascade\b` outside literals/comments. Rewrite: same `DROP` statement without `CASCADE` + comment telling author to drop dependents explicitly. |
| `MS040` | `enum-value-used-in-same-transaction` | `critical` | `compatibility` | On **all** Postgres versions (including 12–18): `ALTER TYPE <enum> ADD VALUE '<val>'` when `<val>` is referenced in a subsequent statement (`INSERT`, `UPDATE`, `ALTER TABLE ... DEFAULT '<val>'`, `CHECK`) inside the **same transaction** (`inTransaction` or `isImplicitlyTransactional`). Postgres aborts at runtime with `SQLSTATE 55P04`. Rewrite: split `ALTER TYPE ... ADD VALUE` into a separate preceding migration/commit. |
| `MS041` | `session-timeout-without-local` | `low` (`medium` in `strict`) | `hygiene` | `SET lock_timeout = ...` or `SET statement_timeout = ...` **without** `LOCAL` when inside an explicit `BEGIN...COMMIT` or transactional framework, and no `RESET lock_timeout` / `RESET statement_timeout` appears before EOF. Leaks timeout to pooled sessions (PgBouncer). `buildInlineFix` + rewrite: `SET LOCAL lock_timeout = ...;`. (Note: update `MS019` / `MS037` rewrites to remain compatible and never trigger `MS041` on LockLint's own suggested fix!). |
| `MS042` | `duplicate-or-redundant-index` | `low` (`medium` in `strict`) | `hygiene` | `CREATE [UNIQUE] INDEX` on `table (c1, ..., ck)` when `SchemaState` already records a valid index with the same method (`btree` default) and identical partial `WHERE` clause whose leading columns start with `(c1, ..., ck)` (avoiding redundant left-prefix non-unique duplicates; a unique `(a)` is **not** made redundant by non-unique `(a, b)`!). |
| `MS043` | `trigger-write-lock` | `medium` | `locking` | `CREATE [OR REPLACE] TRIGGER`, `DROP TRIGGER`, or `ALTER TABLE ... ENABLE/DISABLE TRIGGER` on an existing table (`!newTable`). Lock model (`locks.ts`): `CREATE TRIGGER` / `ENABLE|DISABLE TRIGGER` = `SHARE ROW EXCLUSIVE` (`blocksReads: false`, `blocksWrites: true`, `duration: 'metadata'`); `DROP TRIGGER` = `ACCESS EXCLUSIVE` (`metadata`). Rewrite: prepend `SET LOCAL lock_timeout = '5s';`. |
| `MS044` | `prefer-bigint-primary-key` | `low` (`medium` in `strict`) | `compatibility` | `CREATE TABLE` (not temp) defining a `PRIMARY KEY` column with `serial`, `serial4`, `smallserial`, `int`, `integer`, `int4`, or `int2`/`smallint`. Rewrite: `bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`. |
| `MS045` | `replica-identity-full` | `medium` | `locking` | `ALTER TABLE ... REPLICA IDENTITY FULL` on an existing table (`ACCESS EXCLUSIVE` metadata lock + massive WAL amplification and full-row comparison overhead on every `UPDATE`/`DELETE` in logical replication). Suggest using a primary key or `REPLICA IDENTITY USING INDEX <unique_not_null_idx>`. |
| `MS046` | `type-hygiene` | `info` (`medium` in `strict` / `zero-downtime`) | `compatibility` | Column created or altered with `char(n)` / `character(n)` (space-padded), `varchar(n)` / `character varying(n)` (arbitrary length cap requiring `ACCESS EXCLUSIVE` if narrowed later; prefer `text` + `CHECK (char_length(col) <= n) NOT VALID`), or `timestamp` / `timestamp without time zone` (prefer `timestamptz`). |

> **Self-consistency check required:** verify that running `analyzeSql()` on **every `goodExample` in `catalog.ts`** and **every generated `buildRewrite()` output** produces **0 `critical`/`high` findings** (especially checking that `MS019`/`MS037` rewrites do not trip `MS041`!).

---

## Pillar 2 — Rollout planning, snapshots & CLI workflow (`locklint`)

### 4. Deploy-phased safe rollout generator (`locklint plan`)

#### CLI contract
```text
locklint plan <file.sql | directory> [...] [--out-dir <dir>] [--format <files|markdown|json>] [--force] [shared check options]
```
- Default `--format` when `--out-dir` is omitted: `markdown` printed to `stdout` (zero filesystem writes unless `--out-dir` is explicitly given!).
- When `--out-dir <dir>` is passed:
  - Validate `<dir>` does not escape `cwd` via `..` unless explicitly resolved safely, and **fail with exit code `2`** if any target output file already exists unless `--force` is set.
  - Never modify or delete source migration files.
  - Write deterministic files (only emitting phases that have >= 1 statement, plus `README.md` runbook):
    - `01-expand.sql` — pre-deploy safe additive DDL (`ADD COLUMN <col> <type>` nullable, `ADD CONSTRAINT ... NOT VALID`, `CREATE TABLE`).
    - `02-concurrent.sql` — non-transactional `CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`, `REINDEX CONCURRENTLY`. Prepend framework directive comment automatically when `framework` is known (`-- prisma-migrate-disable-transaction`, `-- +goose NO TRANSACTION`, `-- migrate:transaction:false`, `-- flyway:executeInTransaction=false`).
    - `03-backfill.sql` — batched `UPDATE` / `INSERT` loop template with `LIMIT 1000` CTE for `MS001`, `MS002`, `MS003`, `MS016`.
    - `04-contract.sql` — post-deploy validation & cleanup (`VALIDATE CONSTRAINT`, `ALTER COLUMN ... SET NOT NULL`, `DROP CONSTRAINT <temp_nn>`, `RENAME/DROP COLUMN`), headed by `-- DEPLOY GATE: Run only after all application instances running old code have terminated.`
    - `ROLLOUT.md` — checklist with phase order, per-step lock mode, `requiresManualInput: boolean` badge whenever `<value>` / `<type>` / `<predicate>` placeholders appear, and copy-paste Postgres verification queries:
      ```sql
      -- Check for invalid concurrent indexes before contracting:
      SELECT indexrelid::regclass AS index_name FROM pg_index WHERE NOT indisvalid;
      -- Check constraint validation status:
      SELECT conname, convalidated FROM pg_constraint WHERE conrelid = '<table>'::regclass;
      ```

### 5. Schema snapshots & external schema import (`locklint snapshot`)

#### CLI & config contract
```text
locklint snapshot <directory | file.sql> [...] [--out <schema.locklint.json>] [--force]
locklint check <targets...> --schema-snapshot <schema.locklint.json | schema.sql>
```
- Config key in `.locklint.json` & `locklint.schema.json`: `"schemaSnapshot": "string"`. Action input in `action.yml`: `schema-snapshot`.
- **Format auto-detection when loading `--schema-snapshot <path>`:**
  - If trimmed content starts with `{`: parse & validate as `SchemaSnapshot` JSON (`version: 1`, sorted keys for deterministic git diffs).
  - Otherwise: treat as SQL (`pg_dump --schema-only`, Rails `db/structure.sql`, Supabase schema dump) and run `extractSchemaFromSql()` (ignoring `psql` meta-commands like `\restrict` / `\unrestrict` / `\connect` lines starting with `\` in `pg_dump` 17+!).
- All tables loaded from `--schema-snapshot` have `createdInSession: false` (they already exist in production).

### 6. CLI productivity commands (`init`, `watch`, `stats-query`, `--from-command`)

- [ ] **Shared layout detector (`packages/cli/src/detect.ts` *(new)*, imported by `action.ts` and `run.ts`):**
  - Detect framework + default glob:
    - `prisma/schema.prisma` → `framework: 'prisma'`, path `prisma/migrations/**/*.sql`
    - `drizzle.config.{ts,js,mjs,json}` → `framework: 'drizzle'`, path `drizzle/**/*.sql`
    - `supabase/config.toml` → `framework: 'supabase'`, path `supabase/migrations/**/*.sql`
    - `db/schema.rb` or `db/structure.sql` → `framework: 'rails'`, path `db/migrate/**/*.sql`
    - `flyway.conf` or `flyway.toml` or `src/main/resources/db/migration` → `framework: 'flyway'`, path `**/db/migration/**/*.sql`
    - `liquibase.properties` or `changelog.sql` → `framework: 'liquibase'`
    - `.sql` files containing `-- +goose Up` → `framework: 'goose'`
    - `.sql` files containing `-- migrate:up` or `db/schema.sql` → `framework: 'dbmate'`
    - `.sql` files matching `*.up.sql` → `framework: 'golang-migrate'`
    - `alembic.ini` → ORM note for `alembic upgrade head --sql`
    - `manage.py` → ORM note for `python manage.py sqlmigrate`
    - `knexfile.{js,ts,mjs,cjs}` → ORM note for Knex
- [ ] **Upgraded `locklint init [dir] [--github-action] [--force]`:**
  - Writes `.locklint.json` populated with detected `framework` (when valid `MigrationFramework`) and `$schema`.
  - When `--github-action` is passed (or `.github/workflows` exists and `--no-github-action` is not passed): writes `.github/workflows/locklint.yml` (never overwriting without `--force`) pre-filled with the detected `path`, `changed-from: auto`, `comment: on-findings`, `suggest-fixes: true`, and a commented `fail-on: never` shadow-rollout tip.
- [ ] **`locklint stats-query`:**
  - Prints the exact zero-lock `psql` one-liner producing valid `TableStats` JSON (`Record<string, number>`):
    ```sql
    SELECT COALESCE(json_object_agg(c.relname, GREATEST(c.reltuples::bigint, 0)), '{}'::json)
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema');
    ```
    along with `psql "$DATABASE_URL" -X -A -t -c "<query>" > .locklint-stats.json`.
- [ ] **`locklint watch <dir>`:**
  - Uses Node built-in `fs.watch(dir, { recursive: true })` with a 150 ms debounce, clearing/printing incremental timestamped `pretty` reports on `.sql` changes until `SIGINT`/`SIGTERM` (injectable watcher in `CliIO` so unit tests run deterministically without hanging!).
- [ ] **`locklint check --from-command "<cmd>"`:**
  - **Security invariant:** `--from-command` is ONLY parsed from `argv` in `run.ts` — **never** accepted in `.locklint.json`, `policy.json`, or `action.yml` config files (if `"fromCommand"` appears in JSON config, `parseConfig()` must throw a validation error!).
  - Executes `<cmd>` via child process (`maxBuffer: 10 * 1024 * 1024`, 30s timeout), feeds `stdout` into analysis under synthetic display name `command.sql` (or `--stdin-filename <name>`), and returns standard policy exit codes (`0`/`1`/`2`).

### 7. Content-anchored baselines v2 & policy packs

- [ ] **Baselines `v2` (`packages/cli/src/baseline.ts`):**
  - Schema:
    ```ts
    export interface BaselineEntryV2 {
      ruleId: string;
      statementHash: string; // first 16 hex chars of SHA-256 over normalizeSql(statement.raw)
      table?: string;
      column?: string;
      line?: number;         // informational / tie-breaker only
    }
    export interface BaselineFileV2 {
      version: 2;
      files: Record<string, BaselineEntryV2[]>;
    }
    ```
  - `parseBaseline()` accepts **both** `version: 1` and `version: 2`. `--write-baseline` writes `version: 2`.
  - Matching rule for `v2`: a finding matches a baseline entry in the same normalized `file` if `entry.ruleId === finding.ruleId` AND (`entry.statementHash === hash(statement.normalized)` OR (`entry.table && entry.table === finding.table && entry.column === finding.column && !entry.statementHash`)). Moving a statement up/down by adding comments or preceding SQL still matches!
  - Partition findings instead of dropping silently: track `baselinedCount` (and `baselinedFindings`) alongside active `findings` so PR reports can display `3 new findings · 5 baselined (hidden)`.
  - `--new-only`: when `--baseline` (or `config.baseline`) is active, policy pass/fail is evaluated strictly on non-baselined findings (default behavior when baseline is loaded, plus explicit summary breakdown; when `--changed-from` is also set without a baseline, only changed files fail CI).
- [ ] **Policy packs (`packages/engine/src/policy.ts` & `packages/cli/src/run.ts`):**
  - Built-in packs:
    - `safe` (default): `failOn: 'high'`, `MS046: 'info'`.
    - `strict`: `failOn: 'medium'`, escalates `MS019: 'error'`, `MS036: 'warn'`, `MS038: 'error'`, `MS041: 'warn'`, `MS042: 'warn'`, `MS044: 'warn'`, `MS046: 'warn'`.
    - `zero-downtime`: `failOn: 'medium'`, escalates rolling-deploy breakers to `'error'`: `MS001`, `MS002`, `MS003`, `MS004`, `MS005`, `MS006`, `MS007`, `MS008`, `MS009`, `MS010`, `MS011` (rename), `MS012` (drop column), `MS013` (drop table), `MS020`, `MS027`, `MS030`, `MS035`, `MS038`, `MS040`.
  - Usable via CLI `--policy-pack <safe|strict|zero-downtime>`, Action input `policy-pack`, `.locklint.json` `"policyPack": "zero-downtime"`, or `"extends": "locklint:zero-downtime"` in `loadConfig()` (intercept `"locklint:*"` prefix before filesystem `read()`!).
  - Precedence (lowest → highest): `policyPack` / `extends` → `.locklint.json` fields → `overrides` → `--policy` file → explicit CLI flags (`--fail-on`, etc.).
  - Include `policyPack?: PolicyPackName` in `AnalysisSummary` and display `Policy: FAIL (pack: zero-downtime · MS011)` in `pretty` and `markdown` outputs.

---

## Pillar 3 — Operator-first PR & GitHub Action UX

### 8. "Will this block prod?" PR impact report & smart Action outputs

- [ ] **Postgres 8×8 Lock Conflict Matrix (`packages/engine/src/locks.ts`):**
  - Encode exact Postgres lock conflict bitmasks for all 8 lock modes (`ACCESS SHARE`, `ROW SHARE`, `ROW EXCLUSIVE`, `SHARE UPDATE EXCLUSIVE`, `SHARE`, `SHARE ROW EXCLUSIVE`, `EXCLUSIVE`, `ACCESS EXCLUSIVE`).
  - Export `getLockConflicts(level: string)` returning `{ conflictingLocks: string[]; blockedOperations: Array<'SELECT' | 'INSERT/UPDATE/DELETE' | 'VACUUM' | 'CREATE INDEX CONCURRENTLY' | 'ALTER TABLE'> }`.
- [ ] **Aggregated `TableImpact` builder (`packages/engine/src/analyze.ts` & `format.ts`):**
  - Aggregate across all checked statements/findings per normalized table:
    `{ table, worstLock, blocksReads, blocksWrites, maxDuration, lockCountInSameTx, tableSize, rowCount?, actionNeeded }`.
  - Render **PR Impact Matrix** right below the score line in `formatMarkdown()` / multi-file Markdown whenever `findings.length > 0`:
    ```markdown
    ### Will this block production?

    | Table | Worst Lock | Blocks Reads (`SELECT`) | Blocks Writes (`INSERT`/`UPDATE`) | Duration | Size | Action |
    | --- | --- | --- | --- | --- | --- | --- |
    | `users` | `ACCESS EXCLUSIVE` | **Yes** | **Yes** | `scan` | `large` | Expand/backfill/contract (`MS001`) |
    | `orders` | `SHARE` | No | **Yes** | `index_build` | `12,000,000 rows` | Use `CONCURRENTLY` (`MS005`) |
    ```
  - Add a **Transaction Lock-Stacking Callout** when any single transaction acquires write-blocking locks on `>= 2` tables or acquires `ACCESS EXCLUSIVE` multiple times, and sort/callout the single highest-risk finding at the top.
- [ ] **New GitHub Action outputs (`action.yml` & `packages/cli/src/action.ts`):**
  - `blocks-reads`: `'true'` if any finding has `lock.blocksReads === true`, else `'false'`.
  - `blocks-writes`: `'true'` if any finding has `lock.blocksWrites === true`, else `'false'`.
  - `tables-locked`: comma-separated sorted list of tables with write-blocking or read-blocking locks (e.g. `orders,users`, or `''` when none).
  - Ensure `failUsage` and empty-match branches in `action.ts` also emit default values (`'false'`, `'false'`, `''`) so downstream workflow expressions never see undefined keys.

### 9. Multi-line PR suggestions & Markdown guide links (extends `1.1.0`)

- [ ] **Multi-line `postPrSuggestions()` (`packages/cli/src/action.ts`):**
  - Replace `singleLineMap: Map<string, Set<number>>` with `statementSpanMap: Map<string, Map<number, { startLine: number; endLine: number }>>` keyed by `statement.index`.
  - Allow `buildInlineFix(ruleId, statement.raw, { postgresVersion })` to accept multi-line single statements (remove the `trimmed.includes('\n')` early return in `packages/engine/src/rewrites.ts`!).
  - A multi-line suggestion spanning `startLine..endLine` is eligible to post on GitHub **only when every line `L` in `[startLine, endLine]` is present in `diffLinesByFile.get(file)`** (GitHub's Pull Request Review API rejects `start_line` outside the diff hunk with HTTP 422!).
  - When `startLine < endLine`, include `start_line: startLine, start_side: 'RIGHT', line: endLine, side: 'RIGHT'` in the review comment payload; when `startLine === endLine`, send `line: endLine, side: 'RIGHT'` (preserving existing single-line behavior).
  - Update dedupe marker to `<!-- locklint-suggestion:${ruleId}:${startLine}-${endLine} -->` (still recognizing legacy `:${line}` markers when deduplicating existing comments).
- [ ] **Expand `buildInlineFix()` (`packages/engine/src/rewrites.ts`):**
  - Keep existing `MS005`, `MS027`, `MS010`, `MS018`, `MS037`.
  - Add zero-placeholder replacements for:
    - `MS007` (`ADD FOREIGN KEY` without `NOT VALID`) and `MS008` (`ADD CHECK` without `NOT VALID`) when the `ALTER TABLE` has `actionCount === 1`: emit `ALTER TABLE ... ADD CONSTRAINT <name> ... NOT VALID;\nALTER TABLE ... VALIDATE CONSTRAINT <name>;`.
    - `MS041` (`SET lock_timeout` without `LOCAL` inside tx): emit `SET LOCAL lock_timeout = ...;`.
  - Never emit an `inlineFix` containing `<` placeholder tokens or comments-only text.
- [ ] **Rule guide links in `formatMarkdown()` (`packages/engine/src/format.ts`):**
  - Using `finding.docsSlug` (or `RULE_BY_ID.get(finding.ruleId)?.slug`), link the rule ID in each Markdown finding header:
    `## 1. [CRITICAL] [MS001](https://radtome.github.io/LockLint/guides/add-column-not-null/) — ADD COLUMN NOT NULL without a default` (plain `MSxxx` when custom plugin has no built-in `RULE_BY_ID` entry).
  - Update `packages/engine/test/__snapshots__/format.test.ts.snap` (and `format.test.ts`) intentionally to verify the new Impact Matrix and guide URLs.

---

## Pillar 4 — Editor, VS Code & Browser Playground UX

### 10. Zero-setup VS Code extension & richer LSP (`packages/lsp`, `editors/vscode`)

- [ ] **LSP `.locklint.json` config loader (`packages/lsp/src/server.ts`):**
  - On `initialize` (`rootUri` / `workspaceFolders`) and `didOpen` (`file://` document URI), walk up parent directories to discover the nearest `.locklint.json` (caching per directory and invalidating on `workspace/didChangeWatchedFiles` or `.locklint.json` edits).
  - Parse `failOn`, `postgresVersion`, `tableSizeHint`, `tableStats`, `framework`, `policyPack`, `includeDown`, `rules`, `exclude`, and `overrides` (skip excluded files by publishing `diagnostics: []`). Do **not** dynamically `import()` arbitrary JS `plugins` automatically inside LSP unless workspace trust/opt-in is passed, or isolate safely.
- [ ] **LSP `codeDescription`, `source.fixAll`, and `textDocument/hover` (`packages/lsp/src/server.ts`):**
  - Advertise capabilities in `initialize`: `hoverProvider: true`, `codeActionProvider: { codeActionKinds: ['quickfix', 'source.fixAll', 'source.fixAll.locklint'] }`.
  - Attach `codeDescription: { href: 'https://radtome.github.io/LockLint/guides/' + slug + '/' }` on `LspDiagnostic` when `docsSlug` belongs to a built-in rule.
  - When `textDocument/codeAction` requests all-file fixes (or `context.only` includes `source.fixAll` / `source.fixAll.locklint`) and `>= 1` non-overlapping zero-placeholder `inlineFix` / `rewrite` exists, return `"Apply all LockLint safe rewrites in file"` applying non-overlapping edits sorted bottom-to-top.
  - Implement `textDocument/hover`: locate the `SqlStatement` covering `params.position.line`, run/lookup operations + `getLockInfo()` + `getLockConflicts()`, and return a Markdown hover card showing Lock Mode, Duration, Blocked Queries (`SELECT`, `INSERT/UPDATE/DELETE`, etc.), and active finding summaries.
- [ ] **Bundle `@locklint/lsp` into `editors/vscode`:**
  - Add a build script (`scripts/build-vscode.mjs` or `editors/vscode` `"prepackage"` / `"compile"` step using `vite` SSR build like `scripts/build-action.mjs`) that bundles `packages/lsp/src/server.ts` + `@locklint/engine` into `editors/vscode/dist/server.cjs` (or `.mjs`) with zero external npm dependencies (`external: [/^node:/]`).
  - Update `editors/vscode/src/extension.ts`: if `locklint.serverPath` is unset or equals `'locklint-lsp'`, check `context.asAbsolutePath('dist/server.mjs')` first and spawn via `process.execPath` (`TransportKind.stdio`), falling back to PATH `locklint-lsp` only if explicitly configured by the user.
  - Include `dist/**` in `editors/vscode/.vscodeignore` whitelist / `files`.

### 11. Playground v2 (`apps/web`): Multi-file mode, Lock Compatibility Matrix & Rollout Plan

- [ ] **Multi-file migration tabs (`apps/web/src/pages/AnalyzerPage.tsx`):**
  - Allow 1–5 ordered in-memory migration tabs (default: 1 tab `001_migration.sql` so single-paste UX stays uncluttered; `+ Add migration file` button adds `002_migration.sql`, etc., with rename/remove/reorder).
  - Run `analyzeMigrations()` across all tabs so users can test `CREATE TABLE` in tab 1 → `ADD FOREIGN KEY` / `ALTER TYPE` in tab 2 live in the browser.
- [ ] **Share token `v: 2` backward compatibility (`apps/web/src/lib/share.ts`):**
  - Keep `decodeState()` reading `v: 1` tokens (`{ v: 1, sql, pg, size, failOn, includeInfo }`) seamlessly!
  - Emit `v: 1` when only 1 file tab is present with default pack (keeps URLs short and compatible with `action.ts` `encodePlaygroundLink`), and `v: 2` (`{ v: 2, files: [{ name, sql }], pg, size, failOn, policyPack, includeInfo, selectedStmt? }`) when multiple files, non-default `policyPack`, or a selected statement is shared (enforcing total SQL byte cap `MAX_SQL_SIZE`).
- [ ] **New output tabs & Lock Explainer (`apps/web/src/pages/AnalyzerPage.tsx`):**
  - Add **`Impact & Locks`** tab: renders the **"Will this block prod?"** per-table table + interactive **Postgres Lock Compatibility Matrix** (click any statement to highlight its lock mode row against `SELECT`, `INSERT/UPDATE/DELETE`, `VACUUM`, `CREATE INDEX CONCURRENTLY`, `ALTER TABLE` columns with clear Blocked / Allowed badges).
  - Add **`Rollout Plan`** tab: renders `buildRolloutPlan()` phases (`01-expand`, `02-concurrent`, `03-backfill`, `04-contract`, verification SQL) with per-phase Copy buttons.
  - Add **Policy Pack** dropdown (`safe`, `strict`, `zero-downtime`) synced into the "Put this in CI" GitHub Action YAML generator.
  - Add multi-file & framework samples in `apps/web/src/lib/samples.ts` (Prisma transaction trap, `goose` Up/Down, `DO $$` block, schema-aware FK + type widening).

---

## Recommended implementation order (execute sequentially by wave)

1. **Wave 1 — Parser & surface parity (self-contained, zero cross-file dependencies):**
   - `#2` (`*.down.sql` skip, `-- +goose Down` / `-- migrate:down` / `--rollback`, `DISABLE_TX_RE`, `DO $$` extraction, mixed-tx check)
   - `#7` (policy packs in `policy.ts` + baselines `v2` in `baseline.ts`)
   - `#6` (`packages/cli/src/detect.ts`, smart `init`, `stats-query`, `--from-command`, `watch`)
   - `#9` (multi-line `postPrSuggestions`, expanded `buildInlineFix`, `docsSlug` links in `formatMarkdown`)
   - `#10` (LSP `.locklint.json` loader, `hover`, `source.fixAll`, `codeDescription.href`, bundled VS Code server)
2. **Wave 2 — Schema Fact Graph & 9 new rules:**
   - `#1` (`packages/engine/src/schema.ts`, `CREATE TABLE` column parsing, `analyzeMigrations()`, `MS003`/`MS004`/`MS035` schema upgrades, `--changed-from` history replay)
   - `#5` (`locklint snapshot` + `--schema-snapshot` JSON & `pg_dump --schema-only` SQL loader)
   - `#3` (`MS038`–`MS046` rules in `catalog.ts`, `rules.ts`, `locks.ts`, `rewrites.ts` + `npm run seo`)
3. **Wave 3 — High-visibility workflows & Playground v2:**
   - `#8` (8×8 `LOCK_CONFLICTS`, PR Impact Matrix in `format.ts`, `blocks-writes`/`blocks-reads`/`tables-locked` in `action.yml` & `action.ts`, rebuild `action/index.mjs`)
   - `#4` (`packages/engine/src/plan.ts` + `locklint plan` CLI command)
   - `#11` (Playground multi-file tabs, Impact & Lock Compatibility Matrix tab, Rollout Plan tab, `share.ts` `v: 2`, `samples.ts`)
4. **Wave 4 — Hardening & verification sign-off:** satisfy all four verification gates below before tagging.

---

## Hardening & verification gates (required before `v1.2.0`)

Existing `1.1.0` gates (`vitest.config.ts` v8 coverage thresholds `88/82/89/90%`, `scripts/pack-check.mjs`, `scripts/e2e-smoke.mjs`) stay enforced, and **every `1.2.0` pillar must clear these additional gates**:

### Gate 1 — Real Postgres CI execution oracle (CI-only, no DB in shipped product)
- [ ] Add an isolated CI job in `.github/workflows/ci.yml` using GitHub Actions `services: postgres` (e.g., PG 12 + PG 17) that executes:
  - Generated `locklint plan` phased files (`01-expand.sql`, non-transactional `02-concurrent.sql`, `04-contract.sql`) cleanly with zero SQL syntax or transaction errors.
  - Safe vs. rewriting `MS003` column type changes (querying `SELECT relfilenode FROM pg_class WHERE relname = ...` before and after `ALTER TABLE` to prove `relfilenode` is unchanged when `MS003` marks metadata-only and changes when flagged as a rewrite).
  - `MS040` (`55P04` same-transaction enum failure), `MS038` unindexed FK, and `MS042` duplicate index scenarios.
  - Every `goodExample` across `MS001`–`MS046` in `catalog.ts` passes `analyzeSql()` with zero `critical`/`high` findings.
- [ ] Verify `pg_dump --schema-only` output (including PG 17 `\restrict` meta-lines) imports cleanly via `--schema-snapshot` and matches full-migration replay in the Fact Graph.

### Gate 2 — Real-world migration corpus regression suite
- [ ] Add golden corpus fixtures under `packages/engine/test/fixtures/corpus/` modeled on real Prisma, Drizzle, Supabase, Flyway, `goose`, `dbmate`, Rails `structure.sql`, and `pg_dump` outputs (including `COMMENT ON`, `SET search_path`, `GRANT`, partitioned tables, quoted `"CamelCase"` identifiers, and `DO $$` blocks).
- [ ] Assert zero uncaught exceptions, deterministic outputs, and zero unexpected `critical`/`high` false positives across known-safe migrations (including down-migration sections ignored by default).

### Gate 3 — Security, scale & invariant hardening
- [ ] **Trust boundaries & filesystem safety:**
  - Reject `"fromCommand"` inside repository config files (`.locklint.json`, `--policy`) in `parseConfig()` — `--from-command` is strictly explicit CLI-only so checking an untrusted repo never triggers RCE.
  - Enforce path containment (reject `..` workspace escapes matching `isWithinRoot` in `packages/cli/src/run.ts`) and `--force` overwrite guards across `locklint init`, `locklint plan --out-dir`, and `locklint snapshot --out`.
- [ ] **Fact Graph correctness invariants:**
  - `"unknown"` table/column state **never** suppresses or downgrades a real lock/rewrite hazard.
  - Snapshot equivalence property: `analyzeMigrations(all)` produces identical findings and summary scores to `analyzeMigrations(tail, { schemaSnapshot: snapshot(head) })`.
  - Single-file parity: `analyzeMigrations([{ path: 'a.sql', sql }])` findings and score match `analyzeSql(sql)` on single migrations.
- [ ] **Fuzz, ReDoS & memory/latency bounds:**
  - Extend `packages/engine/test/fuzz.test.ts` with nested/unterminated `DO $$ ... $$` bodies, multi-file sequences, malformed `v1`/`v2` baselines, and adversarial `schema.sql` inputs (`< 2000 ms`, zero throws).
  - Add a scale benchmark test proving `extractSchemaFromSql` handles a 5 MB `schema.sql` or 500-file migration history in `< 500 ms` without hitting the 100 KiB single-migration `MAX_SQL_BYTES` guard.

### Gate 4 — Packaging, Action & Playground E2E gates
- [ ] **Standalone VS Code `.vsix` smoke test (`.github/workflows/ci.yml`):** build bundled server, run `npm --prefix editors/vscode run package`, unpack the `.vsix` (ZIP archive) into an isolated temp directory outside the repo, and verify the bundled server completes a full stdio JSON-RPC lifecycle (`initialize` → `didOpen` with `.locklint.json` → `hover` → `codeAction` → `source.fixAll` → `shutdown`).
- [ ] **GitHub Action smoke expansion (`.github/workflows/ci.yml`):** rebuild `action/index.mjs` (`npm run build:action`), assert `blocks-writes`, `blocks-reads`, and `tables-locked` outputs in `action-smoke`, snapshot-test the PR Impact Matrix Markdown layout, and unit-test multi-line `start_line`..`line` GitHub review suggestion payloads (including rejecting suggestions when `startLine` lies outside diff hunks).
- [ ] **Web Playground & SEO parity:** verify `npm run seo` generates all 46 rule guides (`>= 69` total guides in `e2e-smoke.mjs`), keep JS gzip bundle `< 220 KB`, keep `apps/web/test/a11y.test.tsx` (`axe-core`) green across new tabs, and maintain `vitest.config.ts` v8 coverage thresholds (`88/82/89/90%`+).

### Half-baked release blockers (do not tag `v1.2.0` if any trigger)
- Any `"unknown"` Fact Graph path suppresses a `critical` or `high` finding.
- Any generated zero-placeholder `locklint plan` or multi-line PR suggestion fails execution on live Postgres.
- Any `goodExample` or generated `buildRewrite()` triggers a `critical`/`high` finding or self-contradicts (`MS019`/`MS037` vs `MS041`).
- Any corpus fixture triggers a crash, ReDoS spike, or false-positive blocker on standard `*.down.sql` / `-- +goose Down` / `DO $$` idioms.
- Any `.vsix` bundle fails to start the LSP cleanly when `@locklint/lsp` is not installed globally.

---

## Non-goals

- No live database connection, credential handling, or runtime lock inspection in shipped packages.
- No external runtime npm dependencies in `@locklint/engine`, `locklint`, `@locklint/lsp`, or `action/index.mjs`.
- No telemetry that violates the "SQL never leaves your machine" promise.
- No full Postgres catalog/planner simulation in `1.2.0` (stay within the conservative Fact Graph).
- No breaking config, share-link `v: 1`, baseline `v: 1`, or `RulePlugin` API changes (v2 territory).

## Release checklist (`v1.2.0`)

- [ ] All four **Hardening & verification gates** green (including real Postgres CI oracle, corpus suite, and `.vsix` LSP smoke test).
- [ ] Bump versions across all packages, lockfiles, and `ENGINE_VERSION` via `npm run version:bump -- 1.2.0` (note: this also rebuilds `action/index.mjs`; verify with `npm run check:version`).
- [ ] `npm run verify` green (`test:coverage`, `typecheck`, `build`, `check:action`, `pack:check`, `e2e`).
- [ ] Package and publish `editors/vscode` (`locklint-vscode`) with bundled `@locklint/lsp`.
- [ ] Update `CHANGELOG.md` with user-visible changes across engine, CLI, Action, LSP/VS Code, and Playground.
- [ ] Tag `v1.2.0` and push (`release.yml` publishes packages and verifies tag == manifest version).
- [ ] Update the moving `v1` Action tag to the `v1.2.0` release commit.
- [ ] Update `README.md`, `locklint.schema.json`, `action.yml`, and web docs/screenshots only for features that shipped.
