import { dollarQuoteTagLength, isEscapeString } from './parser.js';
import type { Finding, SqlStatement, Suppression } from './types.js';

/**
 * Inline suppression directives and programmatic suppressions.
 *
 * SQL comments can silence findings for one statement or a whole file:
 *
 *   -- locklint:ignore MS005          (next statement, or the statement on this line)
 *   -- locklint:ignore-next-line MS005, MS019
 *   -- locklint:ignore-file MS012     (whole file; "all" silences everything)
 *
 * Directives are only read from real comments, never from string literals or
 * dollar-quoted bodies. Suppressed findings do not affect scoring or policy.
 */

interface SqlComment {
  text: string;
  line: number;
}

export interface IgnoreDirective {
  scope: 'file' | 'next' | 'auto';
  /** Rule ids to silence, or null for every rule. */
  rules: string[] | null;
  line: number;
}

const DIRECTIVE = /locklint:\s*(ignore-file|ignore-next-line|ignore)\b([^\n]*)/i;

/** Collect line and block comments with their starting line, skipping literals. */
function collectComments(sql: string): SqlComment[] {
  const comments: SqlComment[] = [];
  let line = 1;
  let i = 0;
  let state: 'normal' | 'single' | 'double' | 'line' | 'block' | 'dollar' = 'normal';
  let blockDepth = 0;
  let dollarTag = '';
  let escapeString = false;
  let commentText = '';
  let commentLine = 0;

  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    if (state === 'normal') {
      if (ch === '\n') {
        line++;
        i++;
      } else if (ch === '-' && next === '-') {
        state = 'line';
        commentText = '';
        commentLine = line;
        i += 2;
      } else if (ch === '/' && next === '*') {
        state = 'block';
        blockDepth = 1;
        commentText = '';
        commentLine = line;
        i += 2;
      } else if (ch === "'") {
        escapeString = isEscapeString(sql, i);
        state = 'single';
        i++;
      } else if (ch === '"') {
        state = 'double';
        i++;
      } else if (ch === '$') {
        const tagLength = dollarQuoteTagLength(sql, i);
        if (tagLength > 0) {
          dollarTag = sql.slice(i, i + tagLength);
          state = 'dollar';
          i += tagLength;
        } else {
          i++;
        }
      } else {
        i++;
      }
    } else if (state === 'line') {
      if (ch === '\n') {
        comments.push({ text: commentText, line: commentLine });
        state = 'normal';
        line++;
      } else {
        commentText += ch;
      }
      i++;
    } else if (state === 'block') {
      if (ch === '\n') {
        commentText += ' ';
        line++;
        i++;
      } else if (ch === '/' && next === '*') {
        blockDepth++;
        commentText += ' ';
        i += 2;
      } else if (ch === '*' && next === '/') {
        blockDepth--;
        i += 2;
        if (blockDepth === 0) {
          comments.push({ text: commentText, line: commentLine });
          state = 'normal';
        }
      } else {
        commentText += ch;
        i++;
      }
    } else if (state === 'single') {
      if (ch === '\n') line++;
      if (escapeString && ch === '\\' && i + 1 < sql.length) {
        if (sql[i + 1] === '\n') line++;
        i += 2;
      } else if (ch === "'" && next === "'") i += 2;
      else if (ch === "'") {
        state = 'normal';
        i++;
      } else i++;
    } else if (state === 'double') {
      if (ch === '\n') line++;
      if (ch === '"' && next === '"') i += 2;
      else if (ch === '"') {
        state = 'normal';
        i++;
      } else i++;
    } else {
      if (ch === '\n') line++;
      if (sql.startsWith(dollarTag, i)) {
        i += dollarTag.length;
        state = 'normal';
      } else {
        i++;
      }
    }
  }
  if (state === 'line') comments.push({ text: commentText, line: commentLine });
  return comments;
}

function parseRuleList(rest: string): string[] | null {
  // Ignore explanatory notes after a trailing comment or opening paren.
  const head = rest.split(/--|#/)[0]!.split('(')[0]!;
  if (/\ball\b/i.test(head) || head.includes('*')) return null;
  // A directive without rules silences everything for its scope, like ESLint.
  if (!head.trim()) return null;
  // A rule list that contains no known-looking id (e.g. a typo like MS00X)
  // must not silently expand to every rule: it silences nothing.
  return [...head.toUpperCase().matchAll(/[A-Z0-9_-]+/g)]
    .map((match) => match[0])
    .filter((token) => /^[A-Z]/.test(token) && /\d$/.test(token));
}

/** Extract ignore directives from SQL comments. */
export function extractIgnoreDirectives(sql: string): IgnoreDirective[] {
  const directives: IgnoreDirective[] = [];
  for (const comment of collectComments(sql)) {
    const match = DIRECTIVE.exec(comment.text);
    if (!match) continue;
    const kind = match[1]!.toLowerCase();
    directives.push({
      scope: kind === 'ignore-file' ? 'file' : kind === 'ignore-next-line' ? 'next' : 'auto',
      rules: parseRuleList(match[2] ?? ''),
      line: comment.line,
    });
  }
  return directives;
}

function isSuppressedByRules(rules: Set<string> | 'all' | undefined, ruleId: string): boolean {
  if (!rules) return false;
  return rules === 'all' || rules.has(ruleId);
}

/**
 * Drop findings silenced by inline directives or explicit suppressions
 * (for example entries loaded from a baseline file).
 */
export function applySuppressions(
  findings: Finding[],
  statements: SqlStatement[],
  directives: IgnoreDirective[],
  suppressions: Suppression[] = [],
): Finding[] {
  const fileRules = new Set<string>();
  let fileAll = false;
  const statementRules = new Map<number, Set<string> | 'all'>();

  for (const directive of directives) {
    if (directive.scope === 'file') {
      if (directive.rules === null) fileAll = true;
      else for (const rule of directive.rules) fileRules.add(rule);
      continue;
    }
    const onLine = statements.find((stmt) => directive.line >= stmt.startLine && directive.line <= stmt.endLine);
    const statement = directive.scope === 'auto' && onLine ? onLine : statements.find((s) => s.startLine > directive.line);
    if (!statement) continue;

    if (directive.rules === null) {
      statementRules.set(statement.index, 'all');
      continue;
    }
    const existing = statementRules.get(statement.index);
    if (existing === 'all') continue;
    const rules = existing ?? new Set<string>();
    for (const rule of directive.rules) rules.add(rule);
    statementRules.set(statement.index, rules);
  }

  return findings.filter((finding) => {
    if (fileAll || fileRules.has(finding.ruleId)) return false;
    if (isSuppressedByRules(statementRules.get(finding.statementIndex), finding.ruleId)) return false;
    return !suppressions.some(
      (entry) =>
        (entry.ruleId === '*' || entry.ruleId === finding.ruleId) &&
        (entry.line === undefined || entry.line === finding.line) &&
        (entry.statementIndex === undefined || entry.statementIndex === finding.statementIndex),
    );
  });
}
