import type { Severity, TableSizeHint } from '@locklint/engine';
import { fitsSqlLimit, MAX_SQL_KB, MAX_SQL_SIZE, sqlByteLength } from './limits';

export interface AnalyzerState {
  v: 1;
  sql: string;
  pg: number;
  size: TableSizeHint;
  failOn: Severity | 'never';
  includeInfo: boolean;
}

export const DEFAULT_STATE: AnalyzerState = {
  v: 1,
  sql: '',
  pg: 15,
  size: 'medium',
  failOn: 'high',
  includeInfo: true,
};

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** Thrown when the SQL in a state is too large to put in a share link. */
export class SqlTooLargeError extends Error {
  constructor(bytes: number) {
    super(`SQL is ${bytes.toLocaleString()} bytes; share links are limited to ${MAX_SQL_KB} KB (${MAX_SQL_SIZE.toLocaleString()} bytes).`);
    this.name = 'SqlTooLargeError';
  }
}

/** Encode analyzer state into a compact, URL-safe share token. */
export function encodeState(state: AnalyzerState): string {
  const bytes = sqlByteLength(state.sql);
  if (!fitsSqlLimit(state.sql)) throw new SqlTooLargeError(bytes);
  return toBase64Url(new TextEncoder().encode(JSON.stringify(state)));
}

/** Decode and validate a share token. Returns null for anything malformed. */
export function decodeState(token: string): AnalyzerState | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(token))) as Partial<AnalyzerState>;
    if (parsed.v !== 1 || typeof parsed.sql !== 'string' || !fitsSqlLimit(parsed.sql)) return null;
    const pg = typeof parsed.pg === 'number' && Number.isInteger(parsed.pg) && parsed.pg >= 9 && parsed.pg <= 18 ? parsed.pg : 15;
    const size: TableSizeHint = ['small', 'medium', 'large', 'huge'].includes(parsed.size ?? '')
      ? (parsed.size as TableSizeHint)
      : 'medium';
    const failOn = ['critical', 'high', 'medium', 'low', 'info', 'never'].includes(parsed.failOn ?? '')
      ? (parsed.failOn as AnalyzerState['failOn'])
      : 'high';
    return {
      v: 1,
      sql: parsed.sql,
      pg,
      size,
      failOn,
      includeInfo: parsed.includeInfo !== false,
    };
  } catch {
    return null;
  }
}
