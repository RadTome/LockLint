import { getRule } from './catalog.js';
import { getLockInfo, normalizeTableKey, resolveTableSize, sizeSeverityDelta } from './locks.js';
import { buildInlineFix, buildRewrite } from './rewrites.js';
import type { PluginFinding } from './plugins.js';
import type {
  AnalyzeOptions,
  Finding,
  MigrationFramework,
  Operation,
  Severity,
  SqlStatement,
  TableSizeHint,
  TableStats,
} from './types.js';
import { SEVERITIES } from './types.js';

interface RuleContext {
  statements: SqlStatement[];
  operations: Operation[];
  postgresVersion: number;
  tableSizeHint: TableSizeHint;
  tableStats?: TableStats;
  framework?: MigrationFramework;
  rawSql?: string;
  options: AnalyzeOptions;
}

const TRANSACTIONAL_FRAMEWORKS = new Set<MigrationFramework>(['prisma', 'drizzle', 'flyway', 'rails']);
const DISABLE_TX_RE = /prisma-migrate-disable-transaction|disable_ddl_transaction|flyway:executeInTransaction\s*=\s*false/i;
const MAX_RECOMMENDED_LOCK_TIMEOUT_MS = 30_000;

function tableKeys(name: string | undefined): string[] {
  if (!name) return [];
  const full = normalizeTableKey(name);
  const dot = full.lastIndexOf('.');
  return dot === -1 ? [full] : [full, full.slice(dot + 1)];
}

function parseTimeoutMs(rawValue: string): number | undefined {
  let cleaned = rawValue.trim();
  while (cleaned.endsWith(';')) cleaned = cleaned.slice(0, -1).trim();
  if ((cleaned.startsWith("'") && cleaned.endsWith("'")) || (cleaned.startsWith('"') && cleaned.endsWith('"'))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|min|m|h|d)?$/i.exec(cleaned);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return undefined;
  const unit = (match[2] ?? 'ms').toLowerCase();
  if (unit === 'ms') return amount;
  if (unit === 's') return amount * 1000;
  if (unit === 'min' || unit === 'm') return amount * 60_000;
  if (unit === 'h') return amount * 3_600_000;
  if (unit === 'd') return amount * 86_400_000;
  return undefined;
}

function frameworkTxHint(framework: MigrationFramework | undefined): string {
  if (!framework) return '';
  if (framework === 'prisma') {
    return ' Prisma runs each migration in a transaction by default; split it into its own migration or add "-- prisma-migrate-disable-transaction".';
  }
  if (framework === 'rails') {
    return ' Rails runs migrations inside a transaction by default; add "disable_ddl_transaction!".';
  }
  if (framework === 'flyway') {
    return ' Flyway wraps migrations in a transaction by default; move it to a non-transactional migration or set flyway:executeInTransaction=false.';
  }
  if (framework === 'drizzle') {
    return ' Drizzle wraps SQL migrations in a transaction by default; run concurrent index operations outside the migration transaction.';
  }
  return '';
}

function describeTarget(op: Operation): string {
  if (op.table && op.column) return `${op.table}.${op.column}`;
  if (op.table) return op.table;
  if (op.indexName) return op.indexName;
  return 'this object';
}

/**
 * Run the full rule set. Every finding is deduplicated per rule + operation so
 * overlapping heuristics cannot inflate the score.
 */
export function evaluateRules(context: RuleContext): Finding[] {
  const { operations, statements, tableSizeHint, tableStats, framework, rawSql, postgresVersion, options } = context;
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const statementSeen = new Set<string>();

  const hasDisableTxDirective =
    (rawSql !== undefined && DISABLE_TX_RE.test(rawSql)) ||
    statements.some((s) => DISABLE_TX_RE.test(s.raw)) ||
    operations.some((op) => DISABLE_TX_RE.test(op.raw));
  const isImplicitlyTransactional = Boolean(
    framework && TRANSACTIONAL_FRAMEWORKS.has(framework) && !hasDisableTxDirective,
  );

  // Tables that already have a CREATE POLICY statement in this migration (MS035).
  const policyTables = new Set<string>();
  for (const statement of statements) {
    const policyMatch =
      /^create\s+policy\b[\s\S]+?\bon\s+(?:only\s+)?((?:"(?:[^"]|"")+"|[\w$]+)(?:\.(?:"(?:[^"]|"")+"|[\w$]+))?)/i.exec(
        statement.normalized,
      );
    if (policyMatch?.[1]) {
      for (const key of tableKeys(policyMatch[1])) policyTables.add(key);
    }
  }

  // Tables created earlier in this migration (no production traffic yet).
  const createdTables = new Set<string>();
  const isCreatedInMigration = (name: string | undefined): boolean =>
    tableKeys(name).some((key) => createdTables.has(key));

  const add = (
    ruleId: string,
    op: Operation,
    message: string,
    overrides: { severity?: Severity; suggestion?: string; rewrite?: string; inlineFix?: string } = {},
  ): void => {
    const key = `${ruleId}:${op.statementIndex}:${op.raw}`;
    if (seen.has(key)) return;
    seen.add(key);
    const rule = getRule(ruleId);
    const lock = getLockInfo(op);
    const resolved = resolveTableSize(op.table, tableSizeHint, tableStats);
    const delta = sizeSeverityDelta(lock?.duration, resolved.hint, resolved.fromStats);
    const baseSeverity = overrides.severity ?? rule.severity;
    const baseIndex = SEVERITIES.indexOf(baseSeverity);
    const severity =
      overrides.severity !== undefined
        ? overrides.severity
        : (SEVERITIES[Math.max(0, Math.min(SEVERITIES.length - 1, baseIndex - delta))] ?? baseSeverity);

    let sizeNote = '';
    if (overrides.severity === undefined && delta > 0) {
      sizeNote =
        resolved.rows !== undefined
          ? ` Table ${op.table ?? ''} has ~${resolved.rows.toLocaleString()} rows (${resolved.hint}) in tableStats, so expect this to take substantially longer.`
          : ` You marked the table as ${resolved.hint}, so expect this to take substantially longer.`;
    } else if (overrides.severity === undefined && delta < 0) {
      sizeNote =
        resolved.rows !== undefined
          ? ` Table ${op.table ?? ''} has ~${resolved.rows.toLocaleString()} rows (small) in tableStats, so severity was reduced.`
          : ` Table ${op.table ?? ''} is marked small in tableStats, so severity was reduced.`;
    }

    const statementRaw = statements[op.statementIndex]?.raw ?? op.raw;
    const inlineFix =
      overrides.inlineFix !== undefined
        ? overrides.inlineFix
        : buildInlineFix(ruleId, statementRaw, { postgresVersion });

    findings.push({
      ruleId,
      severity,
      title: rule.title,
      message: `${message}${sizeNote}`,
      statementIndex: op.statementIndex,
      line: op.line,
      operationKind: op.kind,
      table: op.table,
      column: op.column,
      lock,
      suggestion: overrides.suggestion ?? rule.summary,
      rewrite: overrides.rewrite ?? buildRewrite(ruleId, op, { postgresVersion }),
      ...(inlineFix !== undefined ? { inlineFix } : {}),
      docsSlug: rule.slug,
    });
  };

  for (const op of operations) {
    const newTable = isCreatedInMigration(op.table);
    const txActive = op.inTransaction || isImplicitlyTransactional;
    const txNote = !op.inTransaction && isImplicitlyTransactional ? frameworkTxHint(framework) : '';

    switch (op.kind) {
      case 'add_column': {
        if (newTable) break;
        if (op.details.volatileDefault) {
          add(
            'MS002',
            op,
            `Adding ${describeTarget(op)} with a volatile default rewrites the entire table while holding ACCESS EXCLUSIVE.`,
          );
        } else if (op.details.notNull && !op.details.hasDefault) {
          add(
            'MS001',
            op,
            `Adding ${describeTarget(op)} as NOT NULL without a default forces a full-table check under ACCESS EXCLUSIVE.`,
          );
        } else if (op.details.notNull && op.details.hasDefault) {
          const severity: Severity = postgresVersion < 11 ? 'critical' : 'info';
          add(
            'MS024',
            op,
            postgresVersion < 11
              ? `Postgres ${postgresVersion} rewrites the table for ${describeTarget(op)} because NOT NULL with a default is added in one step.`
              : `Postgres 11+ can add ${describeTarget(op)} with a constant default without a rewrite, but it still takes a brief ACCESS EXCLUSIVE lock.`,
            { severity },
          );
        }
        if (op.details.generated || op.details.identity) {
          add(
            'MS021',
            op,
            `Adding generated/identity column ${describeTarget(op)} can rewrite every existing row under ACCESS EXCLUSIVE.`,
          );
        }
        break;
      }
      case 'alter_type': {
        if (newTable) break;
        const toType = (op.details.toType ?? '').toLowerCase();
        const maybeSafe = !op.details.hasWhere && /^(text|varchar(\s*\(\s*\d+\s*\))?)$/.test(toType.trim());
        add(
          'MS003',
          op,
          maybeSafe
            ? `Changing ${describeTarget(op)} to ${op.details.toType} may be metadata-only (e.g. varchar→text or a longer varchar), but widening to a narrower length or any other cast rewrites the table under ACCESS EXCLUSIVE. Verify the source type first.`
            : `Changing ${describeTarget(op)} to ${op.details.toType ?? 'a new type'} usually requires a full table rewrite under ACCESS EXCLUSIVE.`,
          { severity: maybeSafe ? 'medium' : 'critical' },
        );
        break;
      }
      case 'set_not_null':
        if (newTable) break;
        add(
          'MS004',
          op,
          `SET NOT NULL on ${describeTarget(op)} scans the whole table under ACCESS EXCLUSIVE unless a validated CHECK already proves there are no NULLs.`,
        );
        break;
      case 'add_constraint': {
        if (op.details.usingIndex) break;
        if (op.details.constraintType === 'foreign_key' && !op.details.notValid) {
          if (newTable && isCreatedInMigration(op.details.referencingTable)) break;
          add(
            'MS007',
            op,
            `Adding a foreign key on ${describeTarget(op)} validates existing rows while blocking writes to the table.`,
          );
        } else if (op.details.constraintType === 'check' && !op.details.notValid) {
          if (newTable) break;
          add(
            'MS008',
            op,
            `Adding a CHECK constraint on ${describeTarget(op)} scans every row while blocking writes.`,
          );
        } else if (
          (op.details.constraintType === 'unique' ||
            op.details.constraintType === 'primary_key' ||
            op.details.constraintType === 'exclude') &&
          !op.details.notValid
        ) {
          if (newTable) break;
          add(
            'MS009',
            op,
            `Adding a ${op.details.constraintType?.replace('_', ' ')} constraint on ${describeTarget(op)} builds an index under ACCESS EXCLUSIVE.`,
          );
        }
        break;
      }
      case 'validate_constraint':
        if (newTable) break;
        add(
          'MS022',
          op,
          `VALIDATE CONSTRAINT ${op.constraintName ?? ''} scans ${op.table ?? 'the table'}; it does not block writes but can take a long time and conflicts with other DDL.`,
        );
        break;
      case 'drop_constraint':
        add(
          'MS028',
          op,
          `Dropping constraint ${op.constraintName ?? ''} on ${op.table ?? 'the table'} is a brief lock, but remove it only after checking what relies on it.`,
        );
        break;
      case 'create_index': {
        if (op.details.concurrently && txActive) {
          add(
            'MS006',
            op,
            `CREATE INDEX CONCURRENTLY cannot run inside a transaction block. This migration will fail after partial work.${txNote}`,
          );
        } else if (!op.details.concurrently && !newTable) {
          add(
            op.details.unique ? 'MS027' : 'MS005',
            op,
            `${op.details.unique ? 'CREATE UNIQUE INDEX' : 'CREATE INDEX'} on ${describeTarget(op)} blocks writes for the entire index build.`,
          );
        }
        break;
      }
      case 'drop_index': {
        if (op.details.concurrently && txActive) {
          add(
            'MS006',
            op,
            `DROP INDEX CONCURRENTLY cannot run inside a transaction block.${txNote}`,
          );
        } else if (!op.details.concurrently) {
          add(
            'MS010',
            op,
            `DROP INDEX without CONCURRENTLY takes ACCESS EXCLUSIVE on ${op.table ?? 'the table'} while it waits for in-flight queries.`,
          );
        }
        break;
      }
      case 'rename':
        add(
          'MS011',
          op,
          `Renaming ${op.column ? `column ${op.column}` : 'an object'} on ${op.table ?? 'the table'} is instant in the database but breaks deployed code that still uses the old name.`,
        );
        break;
      case 'drop_column':
        add(
          'MS012',
          op,
          `Dropping column ${describeTarget(op)} deletes its data permanently and breaks any code still selecting it.`,
        );
        break;
      case 'drop_table':
        add('MS013', op, `DROP TABLE ${op.table ?? ''} irreversibly destroys its data.`);
        break;
      case 'truncate':
        add('MS014', op, `TRUNCATE ${op.table ?? ''} deletes every row immediately and cannot be undone.`);
        break;
      case 'dml': {
        const isUpdateOrDelete = /^(update|delete)\b/i.test(op.raw);
        if (isUpdateOrDelete && !op.details.hasWhere) {
          add(
            'MS017',
            op,
            `${/^update/i.test(op.raw) ? 'UPDATE' : 'DELETE'} without a WHERE clause touches every row in ${op.table ?? 'the table'}.`,
          );
        } else if (isUpdateOrDelete && op.details.hasWhere && !op.details.hasLimit) {
          add(
            'MS016',
            op,
            `A single ${/^update/i.test(op.raw) ? 'UPDATE' : 'DELETE'} on ${op.table ?? 'the table'} can hold row locks and bloat the table for a long time; batch it.`,
          );
        } else if (op.details.insertSelect) {
          add(
            'MS029',
            op,
            `INSERT … SELECT into ${op.table ?? 'the table'} can run for a long time and hold locks while copying data.`,
          );
        }
        break;
      }
      case 'maintenance': {
        if (txActive && (op.details.vacuum || (op.details.refreshMatview && op.details.concurrently))) {
          add(
            'MS006',
            op,
            `${op.details.vacuum ? 'VACUUM' : 'REFRESH MATERIALIZED VIEW CONCURRENTLY'} cannot run inside a transaction block; the migration fails after doing partial work.${txNote}`,
          );
        }
        if (op.details.vacuumFull || op.details.cluster) {
          add(
            'MS015',
            op,
            `${op.details.vacuumFull ? 'VACUUM FULL' : 'CLUSTER'} rewrites ${op.table ?? 'the table'} under ACCESS EXCLUSIVE.`,
          );
        } else if (op.details.refreshMatview) {
          add(
            'MS032',
            op,
            op.details.concurrently
              ? `REFRESH MATERIALIZED VIEW CONCURRENTLY still takes an EXCLUSIVE lock on ${op.table ?? 'the view'} and scans it fully; it can run long on large views.`
              : `REFRESH MATERIALIZED VIEW takes ACCESS EXCLUSIVE on ${op.table ?? 'the view'}: readers and writers wait for the entire refresh.`,
            op.details.concurrently ? { severity: 'medium' } : {},
          );
        } else if (/^reindex\b/i.test(op.raw)) {
          if (op.details.concurrently && txActive) {
            add(
              'MS006',
              op,
              `REINDEX CONCURRENTLY cannot run inside a transaction block.${txNote}`,
            );
          } else if (!op.details.concurrently) {
            add(
              'MS018',
              op,
              'REINDEX without CONCURRENTLY takes strong locks for the whole rebuild.',
            );
          }
        }
        break;
      }
      case 'create_table':
        if (op.details.createTableAs) {
          add(
            'MS029',
            op,
            `CREATE TABLE AS SELECT can copy a large result set and hold locks for a long time.`,
          );
        } else {
          for (const key of tableKeys(op.table)) createdTables.add(key);
        }
        if (!op.details.skipPkCheck && !op.details.hasPrimaryKey) {
          add(
            'MS036',
            op,
            `Table ${op.table ?? ''} is created without a PRIMARY KEY; logical replication updates/deletes and tools like pg_repack require one.`,
          );
        }
        break;
      case 'create_extension':
        add(
          'MS026',
          op,
          `CREATE EXTENSION may create objects, require privileges, or need server configuration. Confirm provider support first.`,
        );
        break;
      case 'attach_partition':
        if (op.details.detachConcurrently && txActive) {
          add(
            'MS006',
            op,
            `DETACH PARTITION CONCURRENTLY cannot run inside a transaction block.${txNote}`,
          );
        } else if (!op.details.detachConcurrently) {
          add(
            'MS025',
            op,
            `${op.details.detachPartition ? 'DETACH' : 'ATTACH'} PARTITION takes strong locks on the parent and partition.`,
          );
        }
        break;
      case 'alter_table_other':
        if (op.details.explicitLock) {
          add(
            'MS031',
            op,
            `LOCK TABLE IN ${op.details.explicitLock} MODE waits behind every conflicting query and blocks everything queued behind it until the transaction ends.`,
          );
        }
        if (op.details.setLogged) {
          add(
            'MS034',
            op,
            `ALTER TABLE ... SET ${op.details.setLogged.toUpperCase()} rewrites ${op.table ?? 'the table'} and every index under ACCESS EXCLUSIVE.`,
          );
        }
        if (op.details.setTablespace) {
          add(
            'MS023',
            op,
            `SET TABLESPACE physically moves ${op.table ?? 'the table'} under ACCESS EXCLUSIVE.`,
          );
        }
        if (op.details.enableRls && !tableKeys(op.table).some((key) => policyTables.has(key))) {
          add(
            'MS035',
            op,
            `Row Level Security is enabled on ${op.table ?? 'the table'} with no CREATE POLICY in this migration; non-owner reads and writes will be blocked immediately.`,
          );
        }
        break;
      default:
        break;
    }
  }

  // MS037: unbounded or excessive lock_timeout.
  for (const statement of statements) {
    const match = /^set\s+(?:local\s+)?lock_timeout\s*(?:=|to)\s*/i.exec(statement.normalized);
    if (!match) continue;
    const rawTimeout = statement.normalized.slice(match[0].length).trim();
    if (!rawTimeout) continue;
    const ms = parseTimeoutMs(rawTimeout);
    if (ms === undefined) continue;
    if (ms === 0 || ms > MAX_RECOMMENDED_LOCK_TIMEOUT_MS) {
      add(
        'MS037',
        {
          statementIndex: statement.index,
          line: statement.startLine,
          kind: 'other',
          raw: statement.raw,
          inTransaction: statement.inTransaction,
          details: {},
        },
        ms === 0
          ? 'Setting lock_timeout to 0 disables lock-wait protection; this migration can wait indefinitely and pile up queries behind it.'
          : `lock_timeout (${rawTimeout}) exceeds 30s, leaving a long window for queries to queue behind this migration.`,
      );
    }
  }

  // MS019: lock_timeout preamble. Only relevant when something requests a
  // blocking lock. Add once, attached to the first strong finding.
  const hasLockTimeout = statements.some((s) => /\bset\s+(?:local\s+)?lock_timeout\b/i.test(s.normalized));
  const dangerous = findings.find(
    (f) => f.lock?.blocksWrites && (f.severity === 'critical' || f.severity === 'high'),
  );
  if (!hasLockTimeout && dangerous) {
    const op = operations.find((o) => o.statementIndex === dangerous.statementIndex);
    if (op) {
      const statementSql = statements[op.statementIndex]?.normalized ?? op.raw;
      add(
        'MS019',
        op,
        'This migration requests strong locks but does not set lock_timeout, so it can queue behind a long query and block everything behind it.',
        {
          severity: 'medium',
          rewrite: `SET lock_timeout = '5s';\nSET statement_timeout = '0';\n${statementSql};`,
        },
      );
    }
  }

  // MS020: multiple blocking DDL statements sharing one transaction.
  const txOps = new Map<number, Operation[]>();
  for (const op of operations) {
    const txId = statements[op.statementIndex]?.transactionId;
    if (txId === undefined) continue;
    const list = txOps.get(txId) ?? [];
    list.push(op);
    txOps.set(txId, list);
  }
  for (const ops of txOps.values()) {
    const blocking = ops.filter((op) => {
      const info = getLockInfo(op);
      return info?.blocksWrites && info.duration !== 'metadata';
    });
    if (blocking.length >= 2) {
      const first = blocking[0]!;
      const statementSql = statements[first.statementIndex]?.normalized ?? first.raw;
      let end = statementSql.length;
      while (end > 0 && (statementSql[end - 1] === ';' || /\s/.test(statementSql[end - 1]!))) end--;
      add(
        'MS020',
        first,
        `This transaction contains ${blocking.length} blocking DDL operations; their locks are held until COMMIT, multiplying the outage window.`,
        {
          rewrite: `-- Do not hold multiple DDL locks in one transaction. Split into separate migrations:\n${statementSql.slice(0, end)};`,
        },
      );
    }
  }

  // MS033: ALTER TYPE ... ADD VALUE inside a transaction on Postgres < 12.
  if (postgresVersion < 12) {
    for (const statement of statements) {
      if (
        statement.inTransaction &&
        /^alter\s+type\b/i.test(statement.normalized) &&
        /\badd\s+value\b/i.test(statement.normalized)
      ) {
        add(
          'MS033',
          {
            statementIndex: statement.index,
            line: statement.startLine,
            kind: 'other',
            raw: statement.raw,
            table: statement.objectName,
            inTransaction: true,
            details: {},
          },
          'ALTER TYPE ... ADD VALUE cannot run inside a transaction block on Postgres 11 and older; the migration fails unless the runner commits first.',
        );
      }
    }
  }

  // MS030: multiple actions in one ALTER TABLE share one lock.
  for (const op of operations) {
    if ((op.details.actionCount ?? 0) > 1 && !statementSeen.has(`MS030:${op.statementIndex}`)) {
      const info = getLockInfo(op);
      if (info && (info.duration === 'rewrite' || info.duration === 'scan' || info.duration === 'index_build')) {
        statementSeen.add(`MS030:${op.statementIndex}`);
        add(
          'MS030',
          op,
          `This ALTER TABLE combines ${op.details.actionCount} actions; the strongest lock is held until the whole statement finishes.`,
        );
      }
    }
  }

  // Custom rule plugins run after the built-in rules, through the same dedupe.
  // A plugin that throws is skipped: it must never take the analysis down.
  for (const plugin of options.plugins ?? []) {
    let pluginFindings: PluginFinding[];
    try {
      pluginFindings = plugin.evaluate({ statements, operations, postgresVersion, tableSizeHint });
    } catch {
      continue;
    }
    for (const result of pluginFindings) {
      const ruleId = result.ruleId ?? plugin.id;
      const key = `${ruleId}:${result.op.statementIndex}:${result.op.raw}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        ruleId,
        severity: result.severity ?? plugin.severity,
        title: plugin.title,
        message: result.message,
        statementIndex: result.op.statementIndex,
        line: result.op.line,
        operationKind: result.op.kind,
        table: result.op.table,
        column: result.op.column,
        lock: getLockInfo(result.op),
        suggestion: result.suggestion ?? plugin.summary,
        rewrite: result.rewrite,
        docsSlug: plugin.slug,
      });
    }
  }

  // Keep the report stable and readable: source order, then severity.
  return findings.sort((a, b) => a.line - b.line || SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
}

export type { RuleContext };
