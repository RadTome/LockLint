/**
 * Shared types for the LockLint analysis engine.
 *
 * The engine is a pure function over SQL text: it never executes SQL and never
 * touches a database. Reports are versioned so the API, CLI and UI can evolve
 * independently.
 */
import type { RulePlugin } from './plugins.js';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/** Highest severity first. Index doubles as rank. */
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'info'] as const;

export type Grade = 'A' | 'B' | 'C' | 'D' | 'F';

export type TableSizeHint = 'small' | 'medium' | 'large' | 'huge';

export type MigrationFramework = 'prisma' | 'drizzle' | 'supabase' | 'flyway' | 'rails';

/** Per-table approximate row count or explicit size hint, keyed by table name. */
export type TableStats = Record<string, number | TableSizeHint>;

export type LockDuration = 'instant' | 'metadata' | 'scan' | 'rewrite' | 'index_build';

export type EstimatedRisk = 'low' | 'moderate' | 'high' | 'severe';

export interface LockInfo {
  /** Postgres lock mode, e.g. ACCESS EXCLUSIVE. */
  level: string;
  blocksReads: boolean;
  blocksWrites: boolean;
  duration: LockDuration;
  note?: string;
}

export type PolicyRuleAction = 'off' | 'warn' | 'error';

export interface PolicyConfig {
  /** Lowest severity that fails CI. Default: high. */
  failOn?: Severity | 'never';
  /** Per-rule overrides. */
  rules?: Record<string, PolicyRuleAction>;
  /** Major Postgres version, e.g. 15. Default 15. */
  postgresVersion?: number;
  tableSizeHint?: TableSizeHint;
  /** Optional per-table row counts or size hints (no database connection required). */
  tableStats?: TableStats;
  /** Optional migration framework for transaction-aware rules (e.g. prisma, drizzle, supabase). */
  framework?: MigrationFramework;
}

export interface Suppression {
  /** Rule id to silence, or "*" for every rule. */
  ruleId: string;
  /** Only suppress findings reported on this line. */
  line?: number;
  /** Only suppress findings for this statement index. */
  statementIndex?: number;
}

export interface AnalyzeOptions {
  policy?: PolicyConfig;
  postgresVersion?: number;
  tableSizeHint?: TableSizeHint;
  /** Optional per-table row counts or size hints overriding tableSizeHint for matching tables. */
  tableStats?: TableStats;
  /** Optional migration framework for transaction-aware MS006 detection. */
  framework?: MigrationFramework;
  /** Include informational findings in the report. Default true. */
  includeInfo?: boolean;
  /**
   * Optional cap for the rendered findings list. Default 500. Policy and the
   * summary are always computed from the full finding set.
   */
  maxFindings?: number;
  /** Findings to silence programmatically, e.g. from a baseline file. */
  suppress?: Suppression[];
  /** Custom rule plugins evaluated after the built-in rules. */
  plugins?: RulePlugin[];
}

export interface SqlStatement {
  index: number;
  /** Statement text with leading comments removed. */
  raw: string;
  /** Comments stripped, whitespace collapsed (original case preserved). */
  normalized: string;
  startLine: number;
  endLine: number;
  /** 0-based inclusive character offset of `raw` in the original SQL. */
  startOffset: number;
  /** 0-based exclusive character offset of `raw` in the original SQL. */
  endOffset: number;
  /** Human command label, e.g. "ALTER TABLE". */
  command: string;
  objectName?: string;
  inTransaction: boolean;
  transactionId?: number;
}

export type OperationKind =
  | 'add_column'
  | 'drop_column'
  | 'alter_type'
  | 'set_not_null'
  | 'add_constraint'
  | 'validate_constraint'
  | 'drop_constraint'
  | 'create_index'
  | 'drop_index'
  | 'rename'
  | 'drop_table'
  | 'truncate'
  | 'dml'
  | 'maintenance'
  | 'create_table'
  | 'create_extension'
  | 'attach_partition'
  | 'alter_table_other'
  | 'other';

export interface OperationDetails {
  concurrently?: boolean;
  ifExists?: boolean;
  ifNotExists?: boolean;
  unique?: boolean;
  notValid?: boolean;
  hasDefault?: boolean;
  notNull?: boolean;
  generated?: boolean;
  identity?: boolean;
  volatileDefault?: boolean;
  constraintType?: string;
  fromType?: string;
  toType?: string;
  hasWhere?: boolean;
  hasLimit?: boolean;
  usingIndex?: boolean;
  method?: string;
  partial?: boolean;
  vacuumFull?: boolean;
  /** True for any VACUUM, including the plain form. */
  vacuum?: boolean;
  cluster?: boolean;
  detachConcurrently?: boolean;
  attachPartition?: boolean;
  detachPartition?: boolean;
  setTablespace?: boolean;
  insertSelect?: boolean;
  createTableAs?: boolean;
  actionCount?: number;
  defaultExpression?: string;
  referencingTable?: string;
  /** 'logged' or 'unlogged' for ALTER TABLE ... SET LOGGED/UNLOGGED. */
  setLogged?: string;
  /** True for REFRESH MATERIALIZED VIEW. */
  refreshMatview?: boolean;
  /** Explicit LOCK TABLE mode, e.g. "ACCESS EXCLUSIVE". */
  explicitLock?: string;
  /** True when ALTER TABLE ... ENABLE ROW LEVEL SECURITY is used. */
  enableRls?: boolean;
  /** True when CREATE TABLE defines a PRIMARY KEY (inline or table constraint). */
  hasPrimaryKey?: boolean;
  /** True for CREATE TEMP/TEMPORARY TABLE, CREATE TABLE ... LIKE, CTAS, or PARTITION OF. */
  skipPkCheck?: boolean;
}

export interface Operation {
  statementIndex: number;
  line: number;
  kind: OperationKind;
  raw: string;
  table?: string;
  column?: string;
  indexName?: string;
  constraintName?: string;
  inTransaction: boolean;
  details: OperationDetails;
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  title: string;
  message: string;
  statementIndex: number;
  line: number;
  operationKind: OperationKind;
  table?: string;
  column?: string;
  lock?: LockInfo;
  suggestion?: string;
  /** Safe multi-step SQL, when we can generate one. */
  rewrite?: string;
  /** Safe, zero-placeholder single-statement replacement suitable for 1-click PR suggestions. */
  inlineFix?: string;
  docsSlug?: string;
  policyAction?: 'warn' | 'error';
}

export interface SeverityCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
}

export interface AnalysisSummary {
  score: number;
  grade: Grade;
  counts: SeverityCounts;
  statements: number;
  operations: number;
  riskiestLock: string | null;
  hasBlockingDdl: boolean;
  passesPolicy: boolean;
  policyViolations: string[];
  estimatedRisk: EstimatedRisk;
}

export interface StatementSummary {
  index: number;
  line: number;
  command: string;
  table?: string;
  inTransaction: boolean;
}

export interface AnalysisReport {
  schemaVersion: 1;
  engineVersion: string;
  statements: StatementSummary[];
  findings: Finding[];
  summary: AnalysisSummary;
}

export interface RuleDoc {
  id: string;
  slug: string;
  title: string;
  severity: Severity;
  category: 'locking' | 'rewrite' | 'data-loss' | 'compatibility' | 'hygiene';
  /** One-sentence description used in cards and metadata. */
  summary: string;
  /** Why it is dangerous. */
  why: string;
  /** What Postgres locks, in plain language. */
  lock: string;
  badExample: string;
  goodExample: string;
  seoKeywords: string[];
}
