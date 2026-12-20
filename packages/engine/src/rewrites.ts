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

function tableOf(op: Operation): string {
  return op.table ?? 'your_table';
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

function withSemicolon(sql: string): string {
  const trimmed = sql.trim();
  return trimmed.endsWith(';') ? trimmed : `${trimmed};`;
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
  return op.raw.replace(/^add\s+/i, '').trim();
}

function withConstraintName(op: Operation, suffix: string): { body: string; name: string } {
  const name = constraintName(op, suffix);
  let body = addConstraintBody(op);
  if (!/^constraint\b/i.test(body)) body = `CONSTRAINT ${name} ${body}`;
  return { body, name };
}

export interface RewriteOptions {
  postgresVersion?: number;
}

export function buildRewrite(ruleId: string, op: Operation, options: RewriteOptions = {}): string | undefined {
  const table = tableOf(op);
  const column = op.column ?? 'column_name';
  const pg = options.postgresVersion ?? 15;

  switch (ruleId) {
    case 'MS001': {
      const type = columnType(op.raw.replace(/^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(?:"(?:[^"]|"")+"|[\w$]+)\s+/i, ''));
      return `-- 1. Add the column as nullable (metadata-only):
ALTER TABLE ${table} ADD COLUMN ${column} ${type};

-- 2. Backfill in batches (repeat until 0 rows):
UPDATE ${table} SET ${column} = <value> WHERE ${column} IS NULL;

-- 3. Prove NOT NULL with a validated CHECK, then set it:
ALTER TABLE ${table} ADD CONSTRAINT ${safeIdent(table)}_${safeIdent(column)}_nn CHECK (${column} IS NOT NULL) NOT VALID;
ALTER TABLE ${table} VALIDATE CONSTRAINT ${safeIdent(table)}_${safeIdent(column)}_nn;
ALTER TABLE ${table} ALTER COLUMN ${column} SET NOT NULL;
ALTER TABLE ${table} DROP CONSTRAINT ${safeIdent(table)}_${safeIdent(column)}_nn;`;
    }
    case 'MS002': {
      const def = op.raw.replace(/^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(?:"(?:[^"]|"")+"|[\w$]+)\s+/i, '');
      const type = columnType(def);
      const defaultExpr = op.details.defaultExpression ?? '<default>';
      if (op.details.notNull) {
        const name = `${safeIdent(table)}_${safeIdent(column)}_nn`;
        return `-- 1. Add the column nullable without its volatile default:
ALTER TABLE ${table} ADD COLUMN ${column} ${type};

-- 2. Backfill in batches, then re-attach the default for new rows:
UPDATE ${table} SET ${column} = ${defaultExpr} WHERE ${column} IS NULL;
ALTER TABLE ${table} ALTER COLUMN ${column} SET DEFAULT ${defaultExpr};

-- 3. Prove NOT NULL with a validated CHECK, then set it:
ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${column} IS NOT NULL) NOT VALID;
ALTER TABLE ${table} VALIDATE CONSTRAINT ${name};
ALTER TABLE ${table} ALTER COLUMN ${column} SET NOT NULL;
ALTER TABLE ${table} DROP CONSTRAINT ${name};`;
      }
      return `-- 1. Add the column without its volatile default:
ALTER TABLE ${table} ADD COLUMN ${column} ${withoutDefault(def)};

-- 2. Backfill in batches, then re-attach the default for new rows:
UPDATE ${table} SET ${column} = ${defaultExpr} WHERE ${column} IS NULL;
ALTER TABLE ${table} ALTER COLUMN ${column} SET DEFAULT ${defaultExpr};`;
    }
    case 'MS003': {
      const newType = op.details.toType ?? 'new_type';
      return `-- Expand/contract instead of rewriting the table in place:
ALTER TABLE ${table} ADD COLUMN ${column}_new ${newType};

-- Dual-write from the application, then backfill in batches:
UPDATE ${table} SET ${column}_new = ${column} WHERE ${column}_new IS NULL;

-- Switch reads, then swap names (brief metadata locks):
ALTER TABLE ${table} RENAME COLUMN ${column} TO ${column}_old;
ALTER TABLE ${table} RENAME COLUMN ${column}_new TO ${column};

-- Drop ${column}_old after the application stops reading it.`;
    }
    case 'MS004': {
      const name = `${safeIdent(table)}_${safeIdent(column)}_nn`;
      return `ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${column} IS NOT NULL) NOT VALID;
ALTER TABLE ${table} VALIDATE CONSTRAINT ${name};

-- Postgres 12+ turns this into a metadata-only change:
ALTER TABLE ${table} ALTER COLUMN ${column} SET NOT NULL;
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
      const cols = columnsInParens(op.raw) ?? column;
      const name = constraintName(op, op.details.constraintType === 'primary_key' ? 'pk' : 'key');
      const kind = op.details.constraintType === 'primary_key' ? 'PRIMARY KEY' : 'UNIQUE';
      return `-- Run outside a transaction block:
CREATE UNIQUE INDEX CONCURRENTLY ${name} ON ${table} (${cols});
ALTER TABLE ${table} ADD CONSTRAINT ${name} ${kind} USING INDEX ${name};`;
    }
    case 'MS010':
      return withSemicolon(op.raw.replace(/^(\s*drop\s+index)\s+/i, '$1 CONCURRENTLY '));
    case 'MS011':
      return `-- Expand/contract:
ALTER TABLE ${table} ADD COLUMN ${column}_new <type>;
UPDATE ${table} SET ${column}_new = ${column} WHERE ${column}_new IS NULL; -- batched
-- deploy code that dual-writes and reads the new column
ALTER TABLE ${table} DROP COLUMN ${column};`;
    case 'MS012':
      return `-- Confirm no deployed code, view, or report references ${column}, and back up first:
ALTER TABLE ${table} DROP COLUMN IF EXISTS ${column};`;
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
${op.raw} WHERE <condition>;`;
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
      return `ALTER TABLE ${table} ADD COLUMN ${column} <type>;
-- Backfill in batches, then maintain the value with a trigger or application writes.
-- Add the GENERATED clause only after the backfill if you still need it.`;
    case 'MS022':
      return `-- Run VALIDATE in its own migration and monitor duration:
ALTER TABLE ${table} VALIDATE CONSTRAINT ${op.constraintName ?? '<constraint>'};`;
    case 'MS023':
      return '-- Move data online with logical replication, or accept a maintenance window.';
    case 'MS024':
      if (pg < 11) {
        return `-- Postgres ${pg} rewrites the table here. Use the expand/backfill/contract pattern:
ALTER TABLE ${table} ADD COLUMN ${column} <type>;
UPDATE ${table} SET ${column} = <default> WHERE ${column} IS NULL; -- batched
ALTER TABLE ${table} ALTER COLUMN ${column} SET DEFAULT <default>;`;
      }
      return `SET lock_timeout = '5s';
ALTER TABLE ${table} ADD COLUMN ${column} <type> NOT NULL DEFAULT <constant>;

-- If the default was only for the backfill:
ALTER TABLE ${table} ALTER COLUMN ${column} DROP DEFAULT;`;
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
      return `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${op.constraintName ?? '<constraint>'};`;
    case 'MS029':
      return `-- Do bulk copies outside the migration, or batch them:
INSERT INTO <target> SELECT ... WHERE id BETWEEN <start> AND <end>;`;
    case 'MS030':
      return `-- Split each action into its own statement so locks are as short as possible:
ALTER TABLE ${table} ${op.raw};`;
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
CREATE ${persistence}TABLE ${table}_new (LIKE ${table} INCLUDING ALL);
-- Backfill in batches, then swap table names in a maintenance window.`;
    }
    default:
      return undefined;
  }
}
