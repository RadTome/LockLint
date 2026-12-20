import { MAX_SQL_BYTES } from '@locklint/engine';

/**
 * One SQL size budget for the whole workbench: file uploads, pasted/typed
 * input and share links all use the engine's cap (100 KB of UTF-8).
 */
export const MAX_SQL_SIZE = MAX_SQL_BYTES;
export const MAX_SQL_KB = Math.round(MAX_SQL_SIZE / 1024);

const encoder = new TextEncoder();

/** UTF-8 byte length, matching how the engine and the file input measure size. */
export function sqlByteLength(sql: string): number {
  return encoder.encode(sql).length;
}

export function fitsSqlLimit(sql: string): boolean {
  return sqlByteLength(sql) <= MAX_SQL_SIZE;
}
