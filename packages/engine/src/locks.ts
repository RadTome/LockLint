import type { LockInfo, Operation, TableSizeHint } from './types.js';

/**
 * Heuristic lock model.
 *
 * Postgres lock modes are exact; lock *duration* depends on data size, so the
 * engine models it as a category and escalates severity when the user says the
 * table is large. This is intentionally explainable rather than pretending to
 * predict milliseconds.
 */

const LOCK_RANK: Record<string, number> = {
  'ACCESS SHARE': 1,
  'ROW SHARE': 2,
  'ROW EXCLUSIVE': 3,
  'SHARE UPDATE EXCLUSIVE': 4,
  SHARE: 5,
  'SHARE ROW EXCLUSIVE': 6,
  EXCLUSIVE: 7,
  'ACCESS EXCLUSIVE': 8,
};

export function lockRank(level: string): number {
  return LOCK_RANK[level.toUpperCase()] ?? 0;
}

function lock(
  level: string,
  duration: LockInfo['duration'],
  blocksReads: boolean,
  blocksWrites: boolean,
  note?: string,
): LockInfo {
  return { level, duration, blocksReads, blocksWrites, note };
}

export function getLockInfo(operation: Operation): LockInfo | undefined {
  const d = operation.details;
  switch (operation.kind) {
    case 'add_column':
      if (d.volatileDefault || d.generated) {
        return lock('ACCESS EXCLUSIVE', 'rewrite', true, true, 'Volatile/generated expression rewrites every row.');
      }
      if (d.notNull && !d.hasDefault) {
        return lock('ACCESS EXCLUSIVE', 'scan', true, true, 'Every existing row is checked against NOT NULL.');
      }
      return lock('ACCESS EXCLUSIVE', 'metadata', true, true, 'Brief lock; fast default on Postgres 11+.');
    case 'alter_type':
      return d.hasWhere
        ? lock('ACCESS EXCLUSIVE', 'rewrite', true, true, 'USING forces an expression rewrite.')
        : lock('ACCESS EXCLUSIVE', 'rewrite', true, true, 'Type changes usually rewrite unless binary-coercible.');
    case 'set_not_null':
      return lock('ACCESS EXCLUSIVE', 'scan', true, true, 'Full table scan unless a validated CHECK exists.');
    case 'add_constraint':
      if (d.constraintType === 'unique' || d.constraintType === 'primary_key' || d.constraintType === 'exclude') {
        return d.usingIndex
          ? lock('ACCESS EXCLUSIVE', 'metadata', true, true, 'Attaching an existing index is metadata-only.')
          : lock('ACCESS EXCLUSIVE', 'index_build', true, true, 'Index is built under the ALTER TABLE lock.');
      }
      return d.notValid
        ? lock('SHARE ROW EXCLUSIVE', 'metadata', false, true, 'NOT VALID only checks new rows.')
        : lock('SHARE ROW EXCLUSIVE', 'scan', false, true, 'Existing rows are validated under a write-blocking lock.');
    case 'validate_constraint':
      return lock('SHARE UPDATE EXCLUSIVE', 'scan', false, false, 'Does not block ordinary reads or writes.');
    case 'drop_constraint':
      return lock('ACCESS EXCLUSIVE', 'metadata', true, true);
    case 'create_index':
      return d.concurrently
        ? lock('SHARE UPDATE EXCLUSIVE', 'index_build', false, false, 'Concurrent build does not block reads or writes.')
        : lock('SHARE', 'index_build', false, true, 'Blocks writes for the whole build.');
    case 'drop_index':
      return d.concurrently
        ? lock('SHARE UPDATE EXCLUSIVE', 'metadata', false, false)
        : lock('ACCESS EXCLUSIVE', 'metadata', true, true);
    case 'rename':
      return lock('ACCESS EXCLUSIVE', 'metadata', true, true);
    case 'drop_column':
      return lock('ACCESS EXCLUSIVE', 'metadata', true, true);
    case 'drop_table':
      return lock('ACCESS EXCLUSIVE', 'metadata', true, true);
    case 'truncate':
      return lock('ACCESS EXCLUSIVE', 'metadata', true, true);
    case 'dml':
      return lock('ROW EXCLUSIVE', 'scan', false, false, 'Row locks and a long transaction, not a table block.');
    case 'maintenance':
      if (d.refreshMatview) {
        return d.concurrently
          ? lock('EXCLUSIVE', 'scan', false, true, 'CONCURRENTLY avoids blocking reads but still takes EXCLUSIVE.')
          : lock('ACCESS EXCLUSIVE', 'scan', true, true, 'Blocks all reads and writes on the materialized view.');
      }
      if (d.vacuumFull || d.cluster) return lock('ACCESS EXCLUSIVE', 'rewrite', true, true);
      if (d.vacuum) return lock('SHARE UPDATE EXCLUSIVE', 'scan', false, false, 'Does not block ordinary reads or writes.');
      if (d.concurrently) return lock('SHARE UPDATE EXCLUSIVE', 'index_build', false, false);
      return lock('SHARE', 'index_build', false, true);
    case 'create_table':
      return undefined;
    case 'create_extension':
      return lock('SHARE UPDATE EXCLUSIVE', 'metadata', false, false);
    case 'attach_partition':
      if (d.detachPartition) {
        return d.detachConcurrently
          ? lock('SHARE UPDATE EXCLUSIVE', 'metadata', false, false)
          : lock('ACCESS EXCLUSIVE', 'metadata', true, true);
      }
      return lock('ACCESS EXCLUSIVE', 'scan', true, true, 'Attach validates partition bounds unless a CHECK matches.');
    case 'alter_table_other':
      if (d.explicitLock) {
        const rank = lockRank(d.explicitLock);
        return lock(d.explicitLock, 'scan', rank >= 8, rank >= 5, 'Held until the transaction ends.');
      }
      if (d.setLogged) return lock('ACCESS EXCLUSIVE', 'rewrite', true, true, 'Rewrites the table and all of its indexes.');
      return d.setTablespace
        ? lock('ACCESS EXCLUSIVE', 'rewrite', true, true)
        : lock('ACCESS EXCLUSIVE', 'metadata', true, true);
    default:
      return undefined;
  }
}

/** How many severity steps a table-size hint adds for slow operations. */
export function sizeEscalation(duration: LockInfo['duration'] | undefined, hint: TableSizeHint): number {
  if (!duration) return 0;
  const slow = duration === 'scan' || duration === 'rewrite' || duration === 'index_build';
  if (!slow) return 0;
  if (hint === 'huge') return 2;
  if (hint === 'large') return 1;
  return 0;
}
