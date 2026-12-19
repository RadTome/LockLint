import type { SqlStatement } from './types.js';

/**
 * SQL-aware statement splitter and normalizer.
 *
 * This is intentionally a small state machine rather than a full Postgres
 * grammar: we only need statement boundaries, transaction context and enough
 * shape information to run safety heuristics. It understands single/double
 * quotes, dollar-quoted bodies, line comments and nested block comments.
 */

const IDENT = String.raw`(?:"(?:[^"]|"")+"|[\w$]+)`;
const QUALIFIED_IDENT = String.raw`${IDENT}(?:\s*\.\s*${IDENT})?`;

function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++;
  return count;
}

/**
 * Offset of the first token that is not whitespace or a comment.
 * Used to report accurate line numbers when a chunk starts with comments.
 */
export function firstCodeOffset(text: string): number {
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '-' && next === '-') {
      const nl = text.indexOf('\n', i + 2);
      if (nl === -1) return text.length;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < text.length && depth > 0) {
        if (text[i] === '/' && text[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (text[i] === '*' && text[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      continue;
    }
    return i;
  }
  return text.length;
}

interface RawChunk {
  text: string;
  startLine: number;
}

/** Split SQL into statement chunks, ignoring semicolons inside strings/comments. */
export function splitSqlChunks(sql: string): RawChunk[] {
  const chunks: RawChunk[] = [];
  let chunkStart = 0;
  let chunkStartLine = 1;
  let line = 1;
  let i = 0;
  let state: 'normal' | 'single' | 'double' | 'line' | 'block' | 'dollar' = 'normal';
  let blockDepth = 0;
  let dollarTag = '';

  const pushChunk = (end: number): void => {
    const text = sql.slice(chunkStart, end);
    if (text.trim().length > 0) chunks.push({ text, startLine: chunkStartLine });
  };

  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (state === 'normal') {
      if (ch === '\n') {
        line++;
        i++;
      } else if (ch === '-' && next === '-') {
        state = 'line';
        i += 2;
      } else if (ch === '/' && next === '*') {
        state = 'block';
        blockDepth = 1;
        i += 2;
      } else if (ch === "'") {
        state = 'single';
        i++;
      } else if (ch === '"') {
        state = 'double';
        i++;
      } else if (ch === '$') {
        const match = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
        if (match) {
          dollarTag = match[0];
          state = 'dollar';
          i += dollarTag.length;
        } else {
          i++;
        }
      } else if (ch === ';') {
        pushChunk(i);
        i++;
        chunkStart = i;
        chunkStartLine = line;
      } else {
        i++;
      }
    } else if (state === 'line') {
      if (ch === '\n') {
        line++;
        state = 'normal';
      }
      i++;
    } else if (state === 'block') {
      if (ch === '\n') {
        line++;
        i++;
      } else if (ch === '/' && next === '*') {
        blockDepth++;
        i += 2;
      } else if (ch === '*' && next === '/') {
        blockDepth--;
        i += 2;
        if (blockDepth === 0) state = 'normal';
      } else {
        i++;
      }
    } else if (state === 'single') {
      if (ch === '\n') line++;
      if (ch === "'" && next === "'") {
        i += 2;
      } else if (ch === "'") {
        state = 'normal';
        i++;
      } else {
        i++;
      }
    } else if (state === 'double') {
      if (ch === '\n') line++;
      if (ch === '"' && next === '"') {
        i += 2;
      } else if (ch === '"') {
        state = 'normal';
        i++;
      } else {
        i++;
      }
    } else {
      // dollar-quoted body
      if (ch === '\n') line++;
      if (sql.startsWith(dollarTag, i)) {
        i += dollarTag.length;
        state = 'normal';
      } else {
        i++;
      }
    }
  }
  pushChunk(sql.length);
  return chunks;
}

/** Remove comments while preserving string and dollar-quoted contents. */
export function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  let state: 'normal' | 'single' | 'double' | 'line' | 'block' | 'dollar' = 'normal';
  let blockDepth = 0;
  let dollarTag = '';

  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (state === 'normal') {
      if (ch === '-' && next === '-') {
        state = 'line';
        i += 2;
      } else if (ch === '/' && next === '*') {
        state = 'block';
        blockDepth = 1;
        i += 2;
      } else if (ch === "'") {
        state = 'single';
        out += ch;
        i++;
      } else if (ch === '"') {
        state = 'double';
        out += ch;
        i++;
      } else if (ch === '$') {
        const match = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
        if (match) {
          dollarTag = match[0];
          state = 'dollar';
          out += dollarTag;
          i += dollarTag.length;
        } else {
          out += ch;
          i++;
        }
      } else {
        out += ch;
        i++;
      }
    } else if (state === 'line') {
      if (ch === '\n') {
        state = 'normal';
        out += '\n';
      }
      i++;
    } else if (state === 'block') {
      if (ch === '/' && next === '*') {
        blockDepth++;
        i += 2;
      } else if (ch === '*' && next === '/') {
        blockDepth--;
        i += 2;
        if (blockDepth === 0) {
          state = 'normal';
          out += ' ';
        }
      } else {
        i++;
      }
    } else if (state === 'single') {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
      } else if (ch === "'") {
        state = 'normal';
        i++;
      } else {
        i++;
      }
    } else if (state === 'double') {
      out += ch;
      if (ch === '"' && next === '"') {
        out += next;
        i += 2;
      } else if (ch === '"') {
        state = 'normal';
        i++;
      } else {
        i++;
      }
    } else {
      if (sql.startsWith(dollarTag, i)) {
        out += dollarTag;
        i += dollarTag.length;
        state = 'normal';
      } else {
        out += ch;
        i++;
      }
    }
  }
  return out;
}

export function normalizeSql(sql: string): string {
  return stripSqlComments(sql).replace(/\s+/g, ' ').trim();
}

function unquoteQualified(raw: string): string {
  const parts: string[] = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && (/\s/.test(raw[i]!) || raw[i] === '.')) i++;
    if (i >= raw.length) break;
    if (raw[i] === '"') {
      i++;
      let segment = '';
      while (i < raw.length) {
        if (raw[i] === '"' && raw[i + 1] === '"') {
          segment += '"';
          i += 2;
        } else if (raw[i] === '"') {
          i++;
          break;
        } else {
          segment += raw[i]!;
          i++;
        }
      }
      parts.push(segment);
    } else {
      let segment = '';
      while (i < raw.length && !/\s/.test(raw[i]!) && raw[i] !== '.') {
        segment += raw[i]!;
        i++;
      }
      parts.push(segment);
    }
  }
  return parts.join('.');
}

function matchIdent(sql: string, pattern: RegExp): string | undefined {
  const m = pattern.exec(sql);
  const raw = m?.[1];
  return raw ? unquoteQualified(raw) : undefined;
}

function tableAfter(sql: string, keywordPattern: string): string | undefined {
  const re = new RegExp(`${keywordPattern}\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?(?:only\\s+)?(${QUALIFIED_IDENT})`, 'i');
  return matchIdent(sql, re);
}

/** Derive a human command label from a normalized statement. */
export function commandLabel(normalized: string): string {
  const s = normalized.toLowerCase();
  if (/^alter\s+table\b/.test(s)) return 'ALTER TABLE';
  if (/^create\s+unique\s+index\b/.test(s)) return 'CREATE UNIQUE INDEX';
  if (/^create\s+index\b/.test(s)) return 'CREATE INDEX';
  if (/^drop\s+index\b/.test(s)) return 'DROP INDEX';
  if (/^create\s+(?:(?:global|local)\s+)?(?:temp(?:orary)?|unlogged)\s+table\b|^create\s+table\b/.test(s)) return 'CREATE TABLE';
  if (/^drop\s+table\b/.test(s)) return 'DROP TABLE';
  if (/^create\s+extension\b/.test(s)) return 'CREATE EXTENSION';
  if (/^create\s+(?:or\s+replace\s+)?function\b/.test(s)) return 'CREATE FUNCTION';
  if (/^create\s+(?:or\s+replace\s+)?view\b/.test(s)) return 'CREATE VIEW';
  if (/^refresh\s+materialized\s+view\b/.test(s)) return 'REFRESH MATERIALIZED VIEW';
  if (/^lock\s+table?\b/.test(s)) return 'LOCK TABLE';
  if (/^alter\s+type\b/.test(s)) return 'ALTER TYPE';
  if (/^insert\s+into\b/.test(s)) return 'INSERT';
  if (/^delete\s+from\b/.test(s)) return 'DELETE';
  if (/^update\b/.test(s)) return 'UPDATE';
  if (/^vacuum\b/.test(s)) return 'VACUUM';
  if (/^reindex\b/.test(s)) return 'REINDEX';
  if (/^cluster\b/.test(s)) return 'CLUSTER';
  if (/^truncate\b/.test(s)) return 'TRUNCATE';
  if (/^begin\b|^start\s+transaction\b/.test(s)) return 'BEGIN';
  if (/^commit\b|^end\b/.test(s)) return 'COMMIT';
  if (/^rollback\b/.test(s)) return 'ROLLBACK';
  if (/^set\b/.test(s)) return 'SET';
  const words = normalized.split(/\s+/, 2);
  return words.join(' ').toUpperCase();
}

function objectForStatement(normalized: string): string | undefined {
  const s = normalized;
  const lower = s.toLowerCase();
  if (/^alter\s+table\b/.test(lower)) return tableAfter(s, 'alter\\s+table');
  if (/^create\s+(?:unique\s+)?index\b/.test(lower)) {
    return matchIdent(s, new RegExp(`\\bon\\s+(?:only\\s+)?(${QUALIFIED_IDENT})`, 'i'));
  }
  if (/^drop\s+index\b/.test(lower)) {
    return matchIdent(s, new RegExp(`index\\s+(?:concurrently\\s+)?(?:if\\s+exists\\s+)?(${QUALIFIED_IDENT})`, 'i'));
  }
  if (/^create\s+(?:(?:(?:global|local)\s+)?(?:temp(?:orary)?|unlogged)\s+)?table\b/.test(lower)) {
    return tableAfter(s, 'create\\s+(?:(?:(?:global|local)\\s+)?(?:temp(?:orary)?|unlogged)\\s+)?table');
  }
  if (/^drop\s+table\b/.test(lower)) return tableAfter(s, 'drop\\s+table');
  if (/^truncate\b/.test(lower)) return tableAfter(s, 'truncate(?:\\s+table)?');
  if (/^update\b/.test(lower)) return tableAfter(s, 'update');
  if (/^delete\s+from\b/.test(lower)) return tableAfter(s, 'delete\\s+from');
  if (/^insert\s+into\b/.test(lower)) return tableAfter(s, 'insert\\s+into');
  if (/^create\s+extension\b/.test(lower)) {
    return matchIdent(s, new RegExp(`extension\\s+(?:if\\s+not\\s+exists\\s+)?(${QUALIFIED_IDENT})`, 'i'));
  }
  if (/^refresh\s+materialized\s+view\b/.test(lower)) {
    return matchIdent(s, new RegExp(`refresh\\s+materialized\\s+view(?:\\s+concurrently)?\\s+(${QUALIFIED_IDENT})`, 'i'));
  }
  if (/^lock\s+table?\b/.test(lower)) return tableAfter(s, 'lock(?:\\s+table)?');
  return undefined;
}

/**
 * Parse SQL text into statements with line numbers and transaction context.
 * Leading comments are dropped from each statement; line numbers point at code.
 */
export function parseSql(sql: string): SqlStatement[] {
  const chunks = splitSqlChunks(sql);
  const statements: SqlStatement[] = [];
  let inTransaction = false;
  let transactionId: number | undefined;

  for (const chunk of chunks) {
    const offset = firstCodeOffset(chunk.text);
    const text = chunk.text.slice(offset).trim();
    if (!text) continue;
    const startLine = chunk.startLine + countNewlines(chunk.text.slice(0, offset));
    const endLine = startLine + countNewlines(text);
    const normalized = normalizeSql(text);
    if (!normalized) continue;
    const lower = normalized.toLowerCase();
    const isBegin = /^(begin|start\s+transaction)\b/.test(lower);
    const isEnd = /^(commit|end|rollback)\b/.test(lower);

    if (isBegin) {
      inTransaction = true;
      transactionId = (transactionId ?? 0) + 1;
    }

    statements.push({
      index: statements.length,
      raw: text,
      normalized,
      startLine,
      endLine,
      command: commandLabel(normalized),
      objectName: objectForStatement(normalized),
      inTransaction: isBegin ? false : inTransaction,
      transactionId: inTransaction ? transactionId : undefined,
    });

    if (isEnd) {
      inTransaction = false;
      transactionId = undefined;
    }
  }
  return statements;
}
