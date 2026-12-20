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

const CONSTRAINT_KEYWORDS = new Set(['null', 'default', 'check', 'references', 'unique', 'constraint', 'generated', 'collate']);

const CONSTRAINT_PAIRS = new Map([
  ['not', 'null'],
  ['primary', 'key'],
]);

interface TopToken {
  word: string;
  index: number;
}

/**
 * Scan tokens at parenthesis depth 0 outside strings, dollar quotes, and
 * double-quoted identifiers so keyword searches stay linear and never match
 * inside literals or nested expressions.
 */
function topLevelTokens(input: string): TopToken[] {
  const tokens: TopToken[] = [];
  let i = 0;
  let depth = 0;

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === "'") {
      const start = i++;
      while (i < input.length) {
        if (input[i] === "'" && input[i + 1] === "'") i += 2;
        else if (input[i] === "'") {
          i++;
          break;
        } else i++;
      }
      if (depth === 0) tokens.push({ word: '', index: start });
      continue;
    }
    if (ch === '"') {
      const start = i++;
      while (i < input.length) {
        if (input[i] === '"' && input[i + 1] === '"') i += 2;
        else if (input[i] === '"') {
          i++;
          break;
        } else i++;
      }
      if (depth === 0) tokens.push({ word: '', index: start });
      continue;
    }
    if (ch === '$') {
      const m = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(input.slice(i));
      if (m) {
        const start = i;
        const tag = m[0];
        const close = input.indexOf(tag, i + tag.length);
        i = close === -1 ? input.length : close + tag.length;
        if (depth === 0) tokens.push({ word: '', index: start });
        continue;
      }
    }
    if (ch === '(') {
      depth++;
      i++;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      i++;
      if (depth === 0) tokens.push({ word: '', index: i - 1 });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i++;
      while (i < input.length && /[A-Za-z0-9_$]/.test(input[i]!)) i++;
      if (depth === 0) tokens.push({ word: input.slice(start, i).toLowerCase(), index: start });
      continue;
    }
    if (!/\s/.test(ch) && depth === 0) {
      tokens.push({ word: ch, index: i });
    }
    i++;
  }
  return tokens;
}

/**
 * Index of the first column-constraint keyword in `definition`, or `definition.length`.
 * Scans top-level tokens once in O(n) time (no polynomial backtracking).
 */
export function constraintKeywordIndex(definition: string, includeDefault = true): number {
  const tokens = topLevelTokens(definition);
  for (let i = 0; i < tokens.length; i++) {
    const word = tokens[i]!.word;
    if (!includeDefault && i === 0 && word === 'null') continue;
    if ((includeDefault || word !== 'default') && CONSTRAINT_KEYWORDS.has(word)) return tokens[i]!.index;
    const pair = CONSTRAINT_PAIRS.get(word);
    if (pair !== undefined && pair === tokens[i + 1]?.word) return tokens[i]!.index;
  }
  return definition.length;
}

/** Start index of a top-level DEFAULT clause (ignoring `GENERATED BY DEFAULT`). */
export function findDefaultKeyword(definition: string): number {
  const tokens = topLevelTokens(definition);
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i]!.word === 'default' && tokens[i - 1]?.word !== 'by') return tokens[i]!.index;
  }
  return -1;
}

/** Names of functions called in `code`, e.g. `now(` or `nextval (` -> ['now', 'nextval']. */
function functionCalls(code: string): string[] {
  const calls: string[] = [];
  for (let paren = code.indexOf('('); paren !== -1; paren = code.indexOf('(', paren + 1)) {
    let end = paren;
    while (end > 0 && /\s/.test(code[end - 1]!)) end--;
    let start = end;
    while (start > 0 && /[a-z0-9_]/.test(code[start - 1]!)) start--;
    if (start < end && /[a-z_]/.test(code[start]!)) calls.push(code.slice(start, end));
  }
  return calls;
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
  return functionCalls(code).some((name) => !SAFE_DEFAULT_FUNCTIONS.has(name));
}

function extractDefaultExpression(definition: string): string | undefined {
  const code = codeOnly(definition);
  const start = findDefaultKeyword(code);
  if (start === -1) return undefined;
  const rest = code.slice(start + 'default'.length);
  return rest.slice(0, constraintKeywordIndex(rest, false)).trim() || undefined;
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
      const hasDefault = findDefaultKeyword(code) !== -1;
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
        const typeRest = body.replace(/^(?:set\s+data\s+)?type\s+/i, '');
        const usingToken = topLevelTokens(typeRest).find((token) => token.word === 'using');
        const toType = (usingToken ? typeRest.slice(0, usingToken.index) : typeRest).trim();
        operations.push({
          ...base,
          column,
          kind: 'alter_type',
          details: { ...base.details, toType, fromType: '', hasWhere: Boolean(usingToken) },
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
    const modeKeyword = /\bmode\b/i.exec(sql);
    let mode = 'ACCESS EXCLUSIVE';
    if (modeKeyword) {
      const prefix = sql.slice(0, modeKeyword.index);
      let lastIn: RegExpExecArray | null = null;
      for (const match of prefix.matchAll(/\bin\b/gi)) lastIn = match;
      if (lastIn) {
        const extracted = prefix.slice(lastIn.index + lastIn[0].length).trim().toUpperCase();
        if (extracted) mode = extracted;
      }
    }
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
