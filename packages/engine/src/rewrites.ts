import type { Operation } from './types.js';
import { codeOnly, constraintKeywordIndex, findDefaultKeyword } from './operations.js';

/**
 * Generate safe, multi-step SQL for a finding. These are suggestions, never
 * executed by LockLint, and they deliberately include comments where a step
 * depends on application behavior we cannot see statically.
 */

function safeIdent(value: string | undefined, fallback = 'x'): string {
  const base = (value ?? fallback).replace(/"/g, '').replace(/[^\w$]+/g, '_').replace(/^(\d)/, 't_$1');
  return base.slice(0, 50) || fallback;
}

// Words that cannot be used as bare identifiers in the positions rewrites
// emit them (table/column names). Kept short: anything unusual is quoted.
const RESERVED = new Set([
  'all', 'alter', 'and', 'as', 'begin', 'by', 'case', 'check', 'column', 'commit', 'constraint',
  'create', 'default', 'delete', 'drop', 'else', 'end', 'false', 'from', 'group', 'having', 'in',
  'index', 'insert', 'into', 'is', 'join', 'key', 'limit', 'lock', 'materialized', 'mode', 'not',
  'null', 'offset', 'on', 'or', 'order', 'primary', 'references', 'refresh', 'rollback', 'schema',
  'select', 'set', 'table', 'then', 'transaction', 'trigger', 'true', 'type', 'union', 'unique',
  'update', 'user', 'using', 'vacuum', 'values', 'view', 'when', 'where',
]);

/** Quote an identifier only when leaving it bare would change its meaning. */
function ident(value: string): string {
  if (/^[a-z_][a-z0-9_$]*$/.test(value) && !RESERVED.has(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

function qualifiedIdent(value: string): string {
  return value.split('.').map(ident).join('.');
}

/** Append a suffix to the last segment of a (possibly qualified) identifier. */
function appendedIdent(value: string, suffix: string): string {
  const parts = value.split('.');
  const last = parts.pop() ?? value;
  return [...parts, `${last}${suffix}`].map(ident).join('.');
}

function tableOf(op: Operation): string {
  return qualifiedIdent(op.table ?? 'your_table');
}

function constraintName(op: Operation, suffix: string): string {
  return op.constraintName ?? `${safeIdent(op.table, 'table')}_${safeIdent(op.column, 'col')}_${suffix}`;
}

function columnType(definition: string): string {
  const code = codeOnly(definition);
  return code.slice(0, constraintKeywordIndex(code)).trim() || 'text';
}

function withoutDefault(definition: string): string {
  const start = findDefaultKeyword(definition);
  if (start === -1) return definition.trim();
  const rest = definition.slice(start + 'default'.length);
  const tail = rest.slice(constraintKeywordIndex(rest, false)).trim();
  return `${definition.slice(0, start)}${tail ? ` ${tail}` : ''}`.trim();
}

/** Drop trailing statement terminators so a template can append exactly one. */
function trimSemicolon(text: string): string {
  const trimmed = text.trim();
  let end = trimmed.length;
  while (end > 0 && trimmed[end - 1] === ';') end--;
  return trimmed.slice(0, end).trim();
}

function withSemicolon(sql: string): string {
  const trimmed = trimSemicolon(sql);
  return trimmed ? `${trimmed};` : '';
}

function addConcurrently(sql: string): string {
  if (/\bconcurrently\b/i.test(sql)) return withSemicolon(sql);
  return withSemicolon(sql.replace(/^(\s*create\s+(?:unique\s+)?index)\s+/i, '$1 CONCURRENTLY '));
}

function columnsInParens(sql: string): string | undefined {
  const open = sql.indexOf('(');
  if (open === -1) return undefined;
  let depth = 0;
  let state: 'normal' | 'single' | 'double' = 'normal';
  for (let i = open; i < sql.length; i++) {
    const ch = sql[i]!;
    if (state === 'normal') {
      if (ch === "'") state = 'single';
      else if (ch === '"') state = 'double';
      else if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) return sql.slice(open + 1, i).trim() || undefined;
      }
    } else if (state === 'single') {
      if (ch === "'" && sql[i + 1] === "'") i++;
      else if (ch === "'") state = 'normal';
    } else {
      if (ch === '"' && sql[i + 1] === '"') i++;
      else if (ch === '"') state = 'normal';
    }
  }
  return undefined;
}

function addConstraintBody(op: Operation): string {
  return trimSemicolon(op.raw.replace(/^add\s+/i, ''));
}

function withConstraintName(op: Operation, suffix: string): { body: string; name: string } {
  const name = ident(trimSemicolon(constraintName(op, suffix)));
  let body = addConstraintBody(op);
  if (!/^constraint\b/i.test(body)) body = `CONSTRAINT ${name} ${body}`;
  return { body, name };
}

export interface RewriteOptions {
  postgresVersion?: number;
}

export function buildRewrite(ruleId: string, op: Operation, options: RewriteOptions = {}): string | undefined {
  const tableName = op.table ?? 'your_table';
  const table = qualifiedIdent(tableName);
  const tableNew = appendedIdent(tableName, '_new');
  const column = op.column ?? 'column_name';
  const col = ident(column);
  const colNew = ident(`${column}_new`);
  const colOld = ident(`${column}_old`);
  const pg = options.postgresVersion ?? 15;

  switch (ruleId) {
    case 'MS001': {
      const type = trimSemicolon(
        columnType(op.raw.replace(/^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(?:"(?:[^"]|"")+"|[\w$]+)\s+/i, '')),
      );
      return `-- 1. Add the column as nullable (metadata-only):
ALTER TABLE ${table} ADD COLUMN ${col} ${type};

-- 2. Backfill in batches (repeat until 0 rows):
UPDATE ${table} SET ${col} = <value> WHERE ${col} IS NULL;

-- 3. Prove NOT NULL with a validated CHECK, then set it:
ALTER TABLE ${table} ADD CONSTRAINT ${safeIdent(tableName)}_${safeIdent(column)}_nn CHECK (${col} IS NOT NULL) NOT VALID;
ALTER TABLE ${table} VALIDATE CONSTRAINT ${safeIdent(tableName)}_${safeIdent(column)}_nn;
ALTER TABLE ${table} ALTER COLUMN ${col} SET NOT NULL;
ALTER TABLE ${table} DROP CONSTRAINT ${safeIdent(tableName)}_${safeIdent(column)}_nn;`;
    }
    case 'MS002': {
      const def = op.raw.replace(/^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(?:"(?:[^"]|"")+"|[\w$]+)\s+/i, '');
      const type = trimSemicolon(columnType(def));
      const defaultExpr = trimSemicolon(op.details.defaultExpression ?? '<default>');
      if (op.details.notNull) {
        const name = `${safeIdent(tableName)}_${safeIdent(column)}_nn`;
        return `-- 1. Add the column nullable without its volatile default:
ALTER TABLE ${table} ADD COLUMN ${col} ${type};

-- 2. Backfill in batches, then re-attach the default for new rows:
UPDATE ${table} SET ${col} = ${defaultExpr} WHERE ${col} IS NULL;
ALTER TABLE ${table} ALTER COLUMN ${col} SET DEFAULT ${defaultExpr};

-- 3. Prove NOT NULL with a validated CHECK, then set it:
ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${col} IS NOT NULL) NOT VALID;
ALTER TABLE ${table} VALIDATE CONSTRAINT ${name};
ALTER TABLE ${table} ALTER COLUMN ${col} SET NOT NULL;
ALTER TABLE ${table} DROP CONSTRAINT ${name};`;
      }
      return `-- 1. Add the column without its volatile default:
ALTER TABLE ${table} ADD COLUMN ${col} ${trimSemicolon(withoutDefault(def))};

-- 2. Backfill in batches, then re-attach the default for new rows:
UPDATE ${table} SET ${col} = ${defaultExpr} WHERE ${col} IS NULL;
ALTER TABLE ${table} ALTER COLUMN ${col} SET DEFAULT ${defaultExpr};`;
    }
    case 'MS003': {
      const newType = trimSemicolon(op.details.toType ?? 'new_type');
      return `-- Expand/contract instead of rewriting the table in place:
ALTER TABLE ${table} ADD COLUMN ${colNew} ${newType};

-- Dual-write from the application, then backfill in batches:
UPDATE ${table} SET ${colNew} = ${col} WHERE ${colNew} IS NULL;

-- Switch reads, then swap names (brief metadata locks):
ALTER TABLE ${table} RENAME COLUMN ${col} TO ${colOld};
ALTER TABLE ${table} RENAME COLUMN ${colNew} TO ${col};

-- Drop ${colOld} after the application stops reading it.`;
    }
    case 'MS004': {
      const name = `${safeIdent(tableName)}_${safeIdent(column)}_nn`;
      return `ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${col} IS NOT NULL) NOT VALID;
ALTER TABLE ${table} VALIDATE CONSTRAINT ${name};

-- Postgres 12+ turns this into a metadata-only change:
ALTER TABLE ${table} ALTER COLUMN ${col} SET NOT NULL;
ALTER TABLE ${table} DROP CONSTRAINT ${name};`;
    }
    case 'MS005':
    case 'MS027': {
      return `-- Run outside a transaction block:
${addConcurrently(op.raw)}`;
    }
    case 'MS006': {
      return `-- Remove the BEGIN/COMMIT wrapper (or disable the migration tool's transaction):
${withSemicolon(op.raw)}`;
    }
    case 'MS007': {
      const { body, name } = withConstraintName(op, 'fk');
      const withNotValid = /\bnot\s+valid\b/i.test(body) ? body : `${body} NOT VALID`;
      return `ALTER TABLE ${table} ADD ${withNotValid};
ALTER TABLE ${table} VALIDATE CONSTRAINT ${name};`;
    }
    case 'MS008': {
      const { body, name } = withConstraintName(op, 'check');
      const withNotValid = /\bnot\s+valid\b/i.test(body) ? body : `${body} NOT VALID`;
      return `ALTER TABLE ${table} ADD ${withNotValid};
ALTER TABLE ${table} VALIDATE CONSTRAINT ${name};`;
    }
    case 'MS009': {
      if (op.details.constraintType === 'exclude') {
        const { body } = withConstraintName(op, 'excl');
        return `-- EXCLUDE constraints build their index under ACCESS EXCLUSIVE; there is no CONCURRENTLY form:
ALTER TABLE ${table} ADD ${body};
-- Schedule this outside peak traffic, or reconsider whether EXCLUDE is required.`;
      }
      const cols = columnsInParens(op.raw) ?? col;
      const name = ident(trimSemicolon(constraintName(op, op.details.constraintType === 'primary_key' ? 'pk' : 'key')));
      const kind = op.details.constraintType === 'primary_key' ? 'PRIMARY KEY' : 'UNIQUE';
      return `-- Run outside a transaction block:
CREATE UNIQUE INDEX CONCURRENTLY ${name} ON ${table} (${cols});
ALTER TABLE ${table} ADD CONSTRAINT ${name} ${kind} USING INDEX ${name};`;
    }
    case 'MS010':
      return withSemicolon(op.raw.replace(/^(\s*drop\s+index)\s+/i, '$1 CONCURRENTLY '));
    case 'MS011':
      return `-- Expand/contract:
ALTER TABLE ${table} ADD COLUMN ${colNew} <type>;
UPDATE ${table} SET ${colNew} = ${col} WHERE ${colNew} IS NULL; -- batched
-- deploy code that dual-writes and reads the new column
ALTER TABLE ${table} DROP COLUMN ${col};`;
    case 'MS012':
      return `-- Confirm no deployed code, view, or report references ${col}, and back up first:
ALTER TABLE ${table} DROP COLUMN IF EXISTS ${col};`;
    case 'MS013':
      return `-- Back up first; this is irreversible:
DROP TABLE IF EXISTS ${table};`;
    case 'MS014':
      return `-- Prefer a batched delete:
DELETE FROM ${table} WHERE <condition>;`;
    case 'MS015':
      return '-- Use an online rewrite tool outside the migration, e.g. pg_repack, or schedule a maintenance window.';
    case 'MS016':
      return `-- Batch by primary key and repeat until 0 rows:
WITH batch AS (
  SELECT id FROM ${table} WHERE <predicate> ORDER BY id LIMIT 1000
)
UPDATE ${table} SET <columns> FROM batch WHERE ${table}.id = batch.id;`;
    case 'MS017':
      return `-- Add an explicit predicate (and review it twice):
${trimSemicolon(op.raw)} WHERE <condition>;`;
    case 'MS018':
      return withSemicolon(
        op.raw.replace(
          /^(\s*reindex(?:\s+\([^)]*\))?\s+(?:index|table|schema|database|system))\s+/i,
          '$1 CONCURRENTLY ',
        ),
      );
    case 'MS019':
      return `SET lock_timeout = '5s';
SET statement_timeout = '0';`;
    case 'MS020':
      return `-- Do not hold multiple DDL locks in one transaction. Split into separate migrations:
${withSemicolon(op.raw)}`;
    case 'MS021':
      return `ALTER TABLE ${table} ADD COLUMN ${col} <type>;
-- Backfill in batches, then maintain the value with a trigger or application writes.
-- Add the GENERATED clause only after the backfill if you still need it.`;
    case 'MS022':
      return `-- Run VALIDATE in its own migration and monitor duration:
ALTER TABLE ${table} VALIDATE CONSTRAINT ${op.constraintName ? ident(trimSemicolon(op.constraintName)) : '<constraint>'};`;
    case 'MS023':
      return '-- Move data online with logical replication, or accept a maintenance window.';
    case 'MS024':
      if (pg < 11) {
        return `-- Postgres ${pg} rewrites the table here. Use the expand/backfill/contract pattern:
ALTER TABLE ${table} ADD COLUMN ${col} <type>;
UPDATE ${table} SET ${col} = <default> WHERE ${col} IS NULL; -- batched
ALTER TABLE ${table} ALTER COLUMN ${col} SET DEFAULT <default>;`;
      }
      return `SET lock_timeout = '5s';
ALTER TABLE ${table} ADD COLUMN ${col} <type> NOT NULL DEFAULT <constant>;

-- If the default was only for the backfill:
ALTER TABLE ${table} ALTER COLUMN ${col} DROP DEFAULT;`;
    case 'MS025':
      if (op.details.detachPartition) {
        return `-- Postgres 14+ supports detaching without blocking writes:
ALTER TABLE ${table} DETACH PARTITION <partition> CONCURRENTLY;`;
      }
      return `-- Add a matching CHECK first so ATTACH can skip validation:
ALTER TABLE <partition> ADD CONSTRAINT <partition>_bounds CHECK (<bound expression>);
ALTER TABLE ${table} ATTACH PARTITION <partition> FOR VALUES <bounds>;`;
    case 'MS026':
      return 'CREATE EXTENSION IF NOT EXISTS <extension>; -- confirm managed-provider support first';
    case 'MS028':
      return `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${op.constraintName ? ident(trimSemicolon(op.constraintName)) : '<constraint>'};`;
    case 'MS029':
      return `-- Do bulk copies outside the migration, or batch them:
INSERT INTO <target> SELECT ... WHERE id BETWEEN <start> AND <end>;`;
    case 'MS030':
      return `-- Split each action into its own statement so locks are as short as possible:
ALTER TABLE ${table} ${withSemicolon(op.raw)}`;
    case 'MS031':
      return `-- Avoid explicit locks in migrations. If you must take one, bound lock wait time:
SET lock_timeout = '3s';
${withSemicolon(op.raw)}`;
    case 'MS032':
      if (op.details.concurrently) {
        return `-- Run in a scheduled job outside the migration to avoid long-running locks:\n${withSemicolon(op.raw)}`;
      }
      return `-- Requires a unique index on ${table}:
${withSemicolon(op.raw.replace(/^(\s*refresh\s+materialized\s+view)\s+/i, '$1 CONCURRENTLY '))}`;
    case 'MS033':
      return `-- Run outside a transaction block on Postgres < 12:
${withSemicolon(op.raw)}`;
    case 'MS034': {
      const persistence = op.details.setLogged === 'unlogged' ? 'UNLOGGED ' : '';
      return `-- Create a new table with the desired persistence and copy in batches:
CREATE ${persistence}TABLE ${tableNew} (LIKE ${table} INCLUDING ALL);
-- Backfill in batches, then swap table names in a maintenance window.`;
    }
    case 'MS035':
      return `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;

-- Add policies matching your access rules (default-deny otherwise):
CREATE POLICY "${safeIdent(tableName)}_select"
  ON ${table}
  FOR SELECT
  TO authenticated
  USING (<predicate>);`;
    case 'MS036':
      return `-- Add a primary key so logical replication and pg_repack can operate on ${table}:
-- id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY`;
    case 'MS037':
      return "SET lock_timeout = '5s';";
    default:
      return undefined;
  }
}

/**
 * Generate a safe, zero-placeholder single-line SQL replacement suitable for
 * 1-click GitHub Pull Request suggestion blocks. Returns undefined when a fix
 * requires manual choices, placeholders, or multiple statements.
 */
export function buildInlineFix(
  ruleId: string,
  statementSql: string,
  options: RewriteOptions = {},
): string | undefined {
  const trimmed = statementSql.trim();
  if (!trimmed || trimmed.includes('\n') || trimmed.includes('\r')) return undefined;
  const normalizedOriginal = withSemicolon(trimmed);
  const pg = options.postgresVersion ?? 15;

  switch (ruleId) {
    case 'MS005':
    case 'MS027': {
      const candidate = addConcurrently(trimmed);
      return candidate !== normalizedOriginal && !candidate.includes('<') ? candidate : undefined;
    }
    case 'MS010': {
      if (/\bconcurrently\b/i.test(trimmed)) return undefined;
      const candidate = withSemicolon(trimmed.replace(/^(\s*drop\s+index)\s+/i, '$1 CONCURRENTLY '));
      return candidate !== normalizedOriginal ? candidate : undefined;
    }
    case 'MS018': {
      if (pg < 12 || /\bconcurrently\b/i.test(trimmed)) return undefined;
      const candidate = withSemicolon(
        trimmed.replace(
          /^(\s*reindex(?:\s+\([^)]*\))?\s+(?:index|table|schema|database|system))\s+/i,
          '$1 CONCURRENTLY ',
        ),
      );
      return candidate !== normalizedOriginal ? candidate : undefined;
    }
    case 'MS037':
      return /^set\s+local\b/i.test(trimmed)
        ? "SET LOCAL lock_timeout = '5s';"
        : "SET lock_timeout = '5s';";
    default:
      return undefined;
  }
}
