import { lockRank } from './locks.js';
import { extractAllOperations } from './operations.js';
import { parseSql } from './parser.js';
import { applyPolicy, normalizePolicy } from './policy.js';
import { evaluateRules } from './rules.js';
import { countSeverities, scoreFindings } from './score.js';
import { applySuppressions, extractIgnoreDirectives } from './suppress.js';
import type {
  AnalysisReport,
  AnalysisSummary,
  AnalyzeOptions,
  EstimatedRisk,
  Finding,
  LockInfo,
  StatementSummary,
} from './types.js';

export const ENGINE_VERSION = '1.1.0';
export const SCHEMA_VERSION = 1 as const;
/** Largest SQL input the engine is designed to handle, in UTF-8 bytes. */
export const MAX_SQL_BYTES = 100 * 1024;

/** Length of `sql` in UTF-8 bytes (the unit MAX_SQL_BYTES uses). */
export function sqlByteLength(sql: string): number {
  return new TextEncoder().encode(sql).length;
}

/**
 * Guard for hosts (CLI, LSP, web) that want to reject oversized input before
 * analysis. The engine itself stays permissive so small callers can raise or
 * lower the limit.
 */
export function exceedsSqlLimit(sql: string, maxBytes = MAX_SQL_BYTES): boolean {
  return sqlByteLength(sql) > maxBytes;
}

function riskiestLock(findings: Finding[]): string | null {
  let best: LockInfo | undefined;
  for (const finding of findings) {
    if (!finding.lock) continue;
    if (!best || lockRank(finding.lock.level) > lockRank(best.level)) best = finding.lock;
  }
  return best?.level ?? null;
}

function estimatedRisk(score: number): EstimatedRisk {
  if (score >= 85) return 'low';
  if (score >= 65) return 'moderate';
  if (score >= 40) return 'high';
  return 'severe';
}

function summarize(
  findings: Finding[],
  statements: number,
  operations: number,
  passesPolicy: boolean,
  policyViolations: string[],
): AnalysisSummary {
  const { score, grade } = scoreFindings(findings);
  return {
    score,
    grade,
    counts: countSeverities(findings),
    statements,
    operations,
    riskiestLock: riskiestLock(findings),
    hasBlockingDdl: findings.some(
      (f) =>
        Boolean(f.lock?.blocksWrites) &&
        (f.severity === 'critical' || f.severity === 'high') &&
        (f.lock?.duration === 'scan' || f.lock?.duration === 'rewrite' || f.lock?.duration === 'index_build'),
    ),
    passesPolicy,
    policyViolations,
    estimatedRisk: estimatedRisk(score),
  };
}

/**
 * Analyze Postgres migration SQL.
 *
 * Pure and deterministic: no network, no database, no clock. The same input
 * and options always produce the same report.
 */
export function analyzeSql(sql: string, options: AnalyzeOptions = {}): AnalysisReport {
  const policy = normalizePolicy(options);
  const statements = parseSql(sql);
  const operations = extractAllOperations(statements);

  let findings = evaluateRules({
    statements,
    operations,
    postgresVersion: policy.postgresVersion,
    tableSizeHint: policy.tableSizeHint,
    tableStats: policy.tableStats,
    framework: policy.framework,
    rawSql: sql,
    options,
  });

  if (options.includeInfo === false) {
    findings = findings.filter((f) => f.severity !== 'info');
  }

  findings = applySuppressions(findings, statements, extractIgnoreDirectives(sql), options.suppress);

  // The cap only limits what is rendered. Policy (and the summary) must see
  // every finding, otherwise a truncated critical finding could make a
  // failing migration look green.
  const maxFindings = Math.max(1, Math.min(2000, options.maxFindings ?? 500));
  const applied = applyPolicy(findings, policy);
  const visibleFindings = applied.findings.slice(0, maxFindings);

  const statementSummaries: StatementSummary[] = statements.map((s) => ({
    index: s.index,
    line: s.startLine,
    command: s.command,
    table: s.objectName,
    inTransaction: s.inTransaction,
  }));

  return {
    schemaVersion: SCHEMA_VERSION,
    engineVersion: ENGINE_VERSION,
    statements: statementSummaries,
    findings: visibleFindings,
    summary: summarize(
      applied.findings,
      statements.length,
      operations.length,
      applied.passes,
      applied.violations,
    ),
  };
}
