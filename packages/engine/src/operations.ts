import type { Operation, OperationDetails, SqlStatement } from './types.js';

/**
 * Turn parsed statements into atomic operations. One ALTER TABLE can contain
 * several comma-separated actions; each becomes its own operation so rules can
 * reason about it independently while still sharing the statement's lock.
 */

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[\w$]+)`;
const QUALIFIED_IDENT = String.raw`${IDENT}(?:\s*\.\s*${IDENT})?`;

function unquoteIdent(value: string): string {
  const parts: string[] = [];
  let i = 0;
  while (i < value.length) {
    while (i < value.length && (/\s/.test(value[i]!) || value[i] === '.')) i++;
    if (i >= value.length) break;
    if (value[i] === '"') {
      i++;
      let segment = '';
      while (i < value.length) {
        if (value[i] === '"' && value[i + 1] === '"') {
          segment += '"';
          i += 2;
        } else if (value[i] === '"') {
          i++;
          break;
        } else {
          segment += value[i]!;
          i++;
        }
      }
      parts.push(segment);
    } else {
      let segment = '';
      while (i < value.length && !/\s/.test(value[i]!) && value[i] !== '.') {
        segment += value[i]!;
        i++;
      }
      parts.push(segment);
    }
  }
  return parts.join('.');
}

/** Split on a delimiter at paren depth zero, respecting strings and dollar quotes. */
export function splitTopLevel(input: string, delimiter: ',' | ';'): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let i = 0;
  let state: 'normal' | 'single' | 'double' | 'dollar' = 'normal';
  let dollarTag = '';

  while (i < input.length) {
    const ch = input[i]!;
    if (state === 'normal') {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === "'") state = 'single';
      else if (ch === '"') state = 'double';
      else if (ch === '$') {
        const m = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(input.slice(i));
        if (m) {
          dollarTag = m[0];
          state = 'dollar';
          i += dollarTag.length;
          continue;
        }
      } else if (ch === delimiter && depth === 0) {
        parts.push(input.slice(start, i));
        start = i + 1;
      }
      i++;
    } else if (state === 'single') {
      if (ch === "'" && input[i + 1] === "'") i += 2;
      else {
        if (ch === "'") state = 'normal';
        i++;
      }
    } else if (state === 'double') {
      if (ch === '"' && input[i + 1] === '"') i += 2;
      else {
        if (ch === '"') state = 'normal';
        i++;
      }
    } else {
      if (input.startsWith(dollarTag, i)) {
        i += dollarTag.length;
        state = 'normal';
      } else {
        i++;
      }
    }
  }
  parts.push(input.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Remove string literals so keyword checks do not match inside data. */
export function codeOnly(input: string): string {
  let out = '';
  let i = 0;
  let state: 'normal' | 'single' | 'double' | 'dollar' = 'normal';
  let dollarTag = '';
  while (i < input.length) {
    const ch = input[i]!;
    if (state === 'normal') {
      if (ch === "'") {
        state = 'single';
        out += ' ';
        i++;
      } else if (ch === '"') {
        state = 'double';
        out += ch;
        i++;
      } else if (ch === '$') {
        const m = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(input.slice(i));
        if (m) {
          dollarTag = m[0];
          state = 'dollar';
          out += ' ';
          i += dollarTag.length;
        } else {
          out += ch;
          i++;
        }
      } else {
        out += ch;
        i++;
      }
    } else if (state === 'single') {
      if (ch === "'" && input[i + 1] === "'") i += 2;
      else {
        if (ch === "'") state = 'normal';
        i++;
      }
    } else if (state === 'double') {
      out += ch;
      if (ch === '"' && input[i + 1] === '"') {
        out += '"';
        i += 2;
      } else {
        if (ch === '"') state = 'normal';
        i++;
      }
    } else {
      if (input.startsWith(dollarTag, i)) {
        i += dollarTag.length;
        state = 'normal';
      } else {
        i++;
      }
    }
  }
  return out;
}

const SAFE_DEFAULT_FUNCTIONS = new Set([
  'now',
  'current_timestamp',
  'current_date',
  'current_time',
  'localtime',
  'localtimestamp',
  'current_user',
  'session_user',
  'current_setting',
  'coalesce',
  'nullif',
  'greatest',
  'least',
  'lower',
  'upper',
  'abs',
  'round',
  'date_trunc',
]);

/**
 * A Postgres default is eligible for the fast-default path only when it is not
 * volatile. Unknown functions are treated as potentially volatile because
 * Postgres functions are VOLATILE by default.
 */
export function isVolatileDefault(expression: string): boolean {
  const code = codeOnly(expression).toLowerCase();
  if (/\b(current_timestamp|current_date|current_time|localtime|localtimestamp)\b/.test(code) && !code.includes('(')) {
    return false;
  }
  const calls = [...code.matchAll(/([a-z_][a-z0-9_]*)\s*\(/g)].map((m) => m[1]!);
  return calls.some((name) => !SAFE_DEFAULT_FUNCTIONS.has(name));
}

function extractDefaultExpression(definition: string): string | undefined {
  const m = /\bdefault\s+([\s\S]+?)(?=\s+(?:not\s+null|null\b|check\b|references\b|primary\s+key\b|unique\b|constraint\b|generated\b|collate\b)|$)/i.exec(
    codeOnly(definition),
  );
  return m?.[1]?.trim();
}

function firstColumnInParens(body: string): string | undefined {
  const m = new RegExp(String.raw`\(\s*(${IDENT})`, 'i').exec(body);
  return m?.[1] ? unquoteIdent(m[1]) : undefined;
}

function baseOperation(statement: SqlStatement, raw: string): Omit<Operation, 'kind'> {
  return {
    statementIndex: statement.index,
    line: statement.startLine,
    raw: raw.trim(),
    inTransaction: statement.inTransaction,
    details: {},
  };
}

function parseAlterTable(statement: SqlStatement): Operation[] {
  const sql = statement.normalized;
  const head = new RegExp(
    String.raw`^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${QUALIFIED_IDENT})\s+([\s\S]+)$`,
    'i',
  ).exec(sql);
  if (!head) return [];
  const table = unquoteIdent(head[1]!);
  const rest = head[2]!;
  const actions = splitTopLevel(rest, ',');
  const operations: Operation[] = [];

  for (const action of actions) {
    const base = baseOperation(statement, action);
    base.table = table;
    base.details.actionCount = actions.length;
    const lower = action.toLowerCase();

    const addConstraintHead = /^add\s+(?:constraint\b|foreign\s+key\b|check\b|primary\s+key\b|unique\b|exclude\b)/i.test(action);
    const addColumn = !addConstraintHead
      ? new RegExp(
          String.raw`^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(${IDENT})\s+([\s\S]+)$`,
          'i',
        ).exec(action)
      : null;
    if (addColumn) {
      const column = unquoteIdent(addColumn[1]!);
      const definition = addColumn[2]!;
      const code = codeOnly(definition);
      const hasDefault = /\bdefault\b/i.test(code);
      const defaultExpression = hasDefault ? extractDefaultExpression(definition) : undefined;
      const details: OperationDetails = {
        ...base.details,
        notNull: /\bnot\s+null\b/i.test(code),
        hasDefault,
        generated: /\bgenerated\s+(?:always|by\s+default)\s+as\b/i.test(code),
        identity: /\bgenerated\s+(?:always|by\s+default)\s+as\s+identity\b/i.test(code),
        volatileDefault: hasDefault && defaultExpression !== undefined ? isVolatileDefault(defaultExpression) : false,
        defaultExpression,
      };
      operations.push({ ...base, column, kind: 'add_column', details });
      continue;
    }

    const addConstraint = new RegExp(
      String.raw`^add\s+(?:constraint\s+(${IDENT})\s+)?([\s\S]+)$`,
      'i',
    ).exec(action);
    if (addConstraint) {
      const constraintName = addConstraint[1] ? unquoteIdent(addConstraint[1]) : undefined;
      const body = addConstraint[2]!;
      const bodyLower = codeOnly(body).toLowerCase();
      let constraintType: string | undefined;
      if (/\bforeign\s+key\b/.test(bodyLower)) constraintType = 'foreign_key';
      else if (/\bcheck\b/.test(bodyLower)) constraintType = 'check';
      else if (/\bprimary\s+key\b/.test(bodyLower)) constraintType = 'primary_key';
      else if (/\bunique\b/.test(bodyLower)) constraintType = 'unique';
      else if (/\bexclude\b/.test(bodyLower)) constraintType = 'exclude';
      if (!constraintType) continue;
      const details: OperationDetails = {
        ...base.details,
        constraintType,
        notValid: /\bnot\s+valid\b/i.test(bodyLower),
        usingIndex: /\busing\s+index\b/i.test(bodyLower),
      };
      const column = firstColumnInParens(body);
      if (constraintType === 'foreign_key') {
        const ref = new RegExp(String.raw`references\s+(${QUALIFIED_IDENT})`, 'i').exec(body);
        if (ref) details.referencingTable = unquoteIdent(ref[1]!);
      }
      operations.push({ ...base, kind: 'add_constraint', constraintName, column, details });
      continue;
    }

    const validate = new RegExp(String.raw`^validate\s+constraint\s+(${IDENT})`, 'i').exec(action);
    if (validate) {
      operations.push({ ...base, kind: 'validate_constraint', constraintName: unquoteIdent(validate[1]!) });
      continue;
    }

    const dropConstraint = new RegExp(String.raw`^drop\s+constraint\s+(?:if\s+exists\s+)?(${IDENT})`, 'i').exec(action);
    if (dropConstraint) {
      operations.push({ ...base, kind: 'drop_constraint', constraintName: unquoteIdent(dropConstraint[1]!) });
      continue;
    }

    const alterColumn = new RegExp(
      String.raw`^alter\s+(?:column\s+)?(${IDENT})\s+([\s\S]+)$`,
      'i',
    ).exec(action);
    if (alterColumn) {
      const column = unquoteIdent(alterColumn[1]!);
      const body = alterColumn[2]!.trim();
      const bodyLower = body.toLowerCase();
      if (/^(?:set\s+data\s+)?type\s+/i.test(bodyLower)) {
        const typeMatch = /^(?:set\s+data\s+)?type\s+([\s\S]+?)(?:\s+using\s+([\s\S]+))?$/i.exec(body);
        const toType = typeMatch?.[1]?.trim() ?? '';
        operations.push({
          ...base,
          column,
          kind: 'alter_type',
          details: { ...base.details, toType, fromType: '', hasWhere: Boolean(typeMatch?.[2]) },
        });
        continue;
      }
      if (/^set\s+not\s+null\b/i.test(bodyLower)) {
        operations.push({ ...base, column, kind: 'set_not_null' });
        continue;
      }
      operations.push({ ...base, column, kind: 'alter_table_other', details: { ...base.details, constraintType: bodyLower } });
      continue;
    }

    const renameConstraint = new RegExp(String.raw`^rename\s+constraint\s+(${IDENT})\s+to\s+(${IDENT})`, 'i').exec(action);
    if (renameConstraint) {
      operations.push({
        ...base,
        kind: 'rename',
        constraintName: unquoteIdent(renameConstraint[1]!),
        details: { ...base.details, toType: unquoteIdent(renameConstraint[2]!) },
      });
      continue;
    }
    if (/^rename\s+to\s+/i.test(lower)) {
      operations.push({
        ...base,
        kind: 'rename',
        details: { ...base.details, toType: unquoteIdent(action.replace(/^rename\s+to\s+/i, '')) },
      });
      continue;
    }
    const renameColumn = new RegExp(String.raw`^rename\s+(?:column\s+)?(${IDENT})\s+to\s+(${IDENT})`, 'i').exec(action);
    if (renameColumn) {
      operations.push({
        ...base,
        kind: 'rename',
        column: unquoteIdent(renameColumn[1]!),
        details: { ...base.details, toType: unquoteIdent(renameColumn[2]!) },
      });
      continue;
    }

    const dropColumn = new RegExp(String.raw`^drop\s+(?:column\s+)?(?:if\s+exists\s+)?(${IDENT})`, 'i').exec(action);
    if (dropColumn) {
      operations.push({ ...base, kind: 'drop_column', column: unquoteIdent(dropColumn[1]!) });
      continue;
    }

    if (/^set\s+tablespace\b/i.test(lower)) {
      operations.push({ ...base, kind: 'alter_table_other', details: { ...base.details, setTablespace: true } });
      continue;
    }

    const setLogged = /^set\s+(logged|unlogged)\b/i.exec(lower);
    if (setLogged) {
      operations.push({
        ...base,
        kind: 'alter_table_other',
        details: { ...base.details, setLogged: setLogged[1]!.toLowerCase() },
      });
      continue;
    }

    if (/^attach\s+partition\b/i.test(lower)) {
      operations.push({ ...base, kind: 'attach_partition', details: { ...base.details, attachPartition: true } });
      continue;
    }
    if (/^detach\s+partition\b/i.test(lower)) {
      operations.push({
        ...base,
        kind: 'attach_partition',
        details: {
          ...base.details,
          detachPartition: true,
          detachConcurrently: /\bconcurrently\b/i.test(lower),
        },
      });
      continue;
    }

    operations.push({ ...base, kind: 'alter_table_other', details: { ...base.details, constraintType: lower } });
  }
  return operations;
}

export function extractOperations(statement: SqlStatement): Operation[] {
  const sql = statement.normalized;
  const base = baseOperation(statement, statement.raw);
  const lower = sql.toLowerCase();

  if (/^alter\s+table\b/.test(lower)) return parseAlterTable(statement);

  if (/^lock\s+table?\b/.test(lower)) {
    const mode = /\bin\s+([A-Za-z ]+?)\s+mode\b/i.exec(sql)?.[1]?.trim().toUpperCase() ?? 'ACCESS EXCLUSIVE';
    return [
      {
        ...base,
        kind: 'alter_table_other',
        table: statement.objectName,
        details: { explicitLock: mode },
      },
    ];
  }

  if (/^refresh\s+materialized\s+view\b/.test(lower)) {
    return [
      {
        ...base,
        kind: 'maintenance',
        table: statement.objectName,
        details: { refreshMatview: true, concurrently: /\bconcurrently\b/i.test(sql) },
      },
    ];
  }

  if (/^create\s+(?:unique\s+)?index\b/.test(lower)) {
    const m = new RegExp(
      String.raw`^create\s+(unique\s+)?index\s+(concurrently\s+)?(?:if\s+not\s+exists\s+)?(?:(${IDENT})\s+)?on\s+(?:only\s+)?(${QUALIFIED_IDENT})(?:\s+using\s+(\w+))?([\s\S]*)$`,
      'i',
    ).exec(sql);
    if (!m) return [{ ...base, kind: 'create_index', details: {} }];
    const tail = m[6] ?? '';
    return [
      {
        ...base,
        kind: 'create_index',
        table: unquoteIdent(m[4]!),
        indexName: m[3] ? unquoteIdent(m[3]) : undefined,
        details: {
          unique: Boolean(m[1]),
          concurrently: Boolean(m[2]),
          ifNotExists: /\bif\s+not\s+exists\b/i.test(sql),
          method: m[5],
          partial: /\bwhere\b/i.test(tail),
        },
      },
    ];
  }

  if (/^drop\s+index\b/.test(lower)) {
    const m = new RegExp(
      String.raw`^drop\s+index\s+(concurrently\s+)?(?:if\s+exists\s+)?(${QUALIFIED_IDENT})`,
      'i',
    ).exec(sql);
    return [
      {
        ...base,
        kind: 'drop_index',
        indexName: m?.[2] ? unquoteIdent(m[2]) : statement.objectName,
        details: { concurrently: Boolean(m?.[1]) },
      },
    ];
  }

  if (/^create\s+(?:(?:(?:global|local)\s+)?(?:temp(?:orary)?|unlogged)\s+)?table\b/.test(lower)) {
    const code = codeOnly(sql);
    const createAs = /\bas\s+select\b/i.test(code) || /\bas\s+table\b/i.test(code);
    return [
      {
        ...base,
        kind: 'create_table',
        table: statement.objectName,
        details: { createTableAs: createAs },
      },
    ];
  }

  if (/^drop\s+table\b/.test(lower)) {
    return [{ ...base, kind: 'drop_table', table: statement.objectName }];
  }

  if (/^truncate\b/.test(lower)) {
    return [{ ...base, kind: 'truncate', table: statement.objectName }];
  }

  if (/^update\b/.test(lower) || /^delete\s+from\b/.test(lower)) {
    const code = codeOnly(sql);
    return [
      {
        ...base,
        kind: 'dml',
        table: statement.objectName,
        details: {
          hasWhere: /\bwhere\b/i.test(code),
          hasLimit: /\blimit\b/i.test(code),
        },
      },
    ];
  }

  if (/^insert\s+into\b/.test(lower)) {
    const code = codeOnly(sql);
    return [
      {
        ...base,
        kind: 'dml',
        table: statement.objectName,
        details: { insertSelect: /\bselect\b/i.test(code) },
      },
    ];
  }

  if (/^vacuum\b/.test(lower)) {
    if (/\bvacuum\s+(?:\([^)]*\)\s*)?full\b/i.test(sql)) {
      return [{ ...base, kind: 'maintenance', table: statement.objectName, details: { vacuumFull: true } }];
    }
    return [];
  }

  if (/^cluster\b/.test(lower)) {
    return [{ ...base, kind: 'maintenance', table: statement.objectName, details: { cluster: true } }];
  }

  if (/^reindex\b/.test(lower)) {
    return [
      {
        ...base,
        kind: 'maintenance',
        details: { concurrently: /\bconcurrently\b/i.test(sql) },
      },
    ];
  }

  if (/^create\s+extension\b/.test(lower)) {
    return [{ ...base, kind: 'create_extension', details: {} }];
  }

  return [];
}

export function extractAllOperations(statements: SqlStatement[]): Operation[] {
  return statements.flatMap(extractOperations);
}
