import { ENGINE_VERSION } from './analyze.js';
import { RULE_BY_ID } from './catalog.js';
import type { AnalysisReport, Finding, Severity } from './types.js';

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'CRITICAL',
  high: 'HIGH',
  medium: 'MEDIUM',
  low: 'LOW',
  info: 'INFO',
};

function lockLine(finding: Finding): string {
  if (!finding.lock) return '';
  const blocks = [
    finding.lock.blocksReads ? 'blocks reads' : null,
    finding.lock.blocksWrites ? 'blocks writes' : null,
  ].filter(Boolean);
  return `Lock: **${finding.lock.level}** (${finding.lock.duration}${blocks.length ? `, ${blocks.join(', ')}` : ''})`;
}

/** Human-readable Markdown report suitable for PR comments. */
export function formatMarkdown(report: AnalysisReport): string {
  const s = report.summary;
  const lines: string[] = [];
  lines.push(`# LockLint report`, '');
  lines.push(`**Score: ${s.score}/100 (${s.grade})** · ${s.estimatedRisk} risk · ${report.findings.length} findings`);
  lines.push('');
  lines.push(
    `| Critical | High | Medium | Low | Info |`,
    `| --- | --- | --- | --- | --- |`,
    `| ${s.counts.critical} | ${s.counts.high} | ${s.counts.medium} | ${s.counts.low} | ${s.counts.info} |`,
  );
  lines.push('');
  lines.push(
    `Statements: ${s.statements} · Operations: ${s.operations} · Riskiest lock: ${s.riskiestLock ?? 'none'} · Policy: ${s.passesPolicy ? 'PASS' : 'FAIL'}`,
  );
  lines.push('');

  if (report.findings.length === 0) {
    lines.push('No findings. This migration looks safe to review.', '');
    return lines.join('\n');
  }

  report.findings.forEach((finding, index) => {
    lines.push(`## ${index + 1}. [${SEVERITY_LABEL[finding.severity]}] ${finding.ruleId} — ${finding.title}`);
    lines.push('');
    lines.push(`Line ${finding.line}${finding.table ? ` · \`${finding.table}${finding.column ? `.${finding.column}` : ''}\`` : ''}`);
    lines.push('');
    lines.push(finding.message);
    lines.push('');
    const lock = lockLine(finding);
    if (lock) lines.push(lock, '');
    if (finding.suggestion) lines.push(`**Why it matters:** ${finding.suggestion}`, '');
    if (finding.rewrite) {
      lines.push('**Safer approach:**', '', '```sql', finding.rewrite, '```', '');
    }
    lines.push('---', '');
  });
  return lines.join('\n');
}

const SARIF_LEVEL: Record<Severity, 'error' | 'warning' | 'note'> = {
  critical: 'error',
  high: 'error',
  medium: 'warning',
  low: 'note',
  info: 'note',
};

function sarifLevelFor(finding: Finding): 'error' | 'warning' | 'note' {
  if (finding.policyAction === 'error') return 'error';
  if (finding.policyAction === 'warn') return 'warning';
  return SARIF_LEVEL[finding.severity];
}

interface SarifRuleDescriptor {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  helpUri?: string;
  defaultConfiguration: { level: 'error' | 'warning' | 'note' };
}

function buildSarifRule(finding: Finding): SarifRuleDescriptor {
  const builtIn = RULE_BY_ID.get(finding.ruleId);
  if (builtIn) {
    return {
      id: builtIn.id,
      name: builtIn.title.replace(/\W+/g, ''),
      shortDescription: { text: builtIn.summary },
      fullDescription: { text: builtIn.why },
      helpUri: `https://radtome.github.io/LockLint/guides/${builtIn.slug}/`,
      defaultConfiguration: { level: SARIF_LEVEL[builtIn.severity] },
    };
  }
  const summary = finding.suggestion ?? finding.message;
  return {
    id: finding.ruleId,
    name: finding.title.replace(/\W+/g, '') || finding.ruleId,
    shortDescription: { text: summary },
    fullDescription: { text: summary },
    defaultConfiguration: { level: SARIF_LEVEL[finding.severity] },
  };
}

function sarifResultFor(finding: Finding, uri: string) {
  return {
    ruleId: finding.ruleId,
    level: sarifLevelFor(finding),
    message: { text: `${finding.message}${finding.rewrite ? `\n\nSuggested fix:\n${finding.rewrite}` : ''}` },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri },
          region: { startLine: Math.max(1, finding.line) },
        },
      },
    ],
    properties: {
      severity: finding.severity,
      table: finding.table,
      column: finding.column,
      lock: finding.lock?.level,
    },
  };
}

function normalizeSarifUri(file: string): string {
  return file.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** SARIF 2.1.0 output for a single file (GitHub code scanning and CI consumers). */
export function formatSarif(report: AnalysisReport, file = 'migration.sql'): string {
  // GitHub code scanning matches artifact URIs against repo-relative paths, so
  // callers should pass the migration path as it appears in the repository.
  const uri = normalizeSarifUri(file);
  const rulesById = new Map<string, SarifRuleDescriptor>();
  for (const finding of report.findings) {
    if (!rulesById.has(finding.ruleId)) rulesById.set(finding.ruleId, buildSarifRule(finding));
  }

  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'LockLint',
            informationUri: 'https://radtome.github.io/LockLint',
            version: report.engineVersion,
            rules: [...rulesById.values()],
          },
        },
        results: report.findings.map((finding) => sarifResultFor(finding, uri)),
        properties: {
          score: report.summary.score,
          grade: report.summary.grade,
          passesPolicy: report.summary.passesPolicy,
        },
      },
    ],
  };
  return JSON.stringify(sarif, null, 2);
}

/**
 * Single-run SARIF 2.1.0 output for any number of migration files (including 0).
 *
 * GitHub Code Scanning enforces a hard limit of 20 runs per SARIF file, so
 * multi-file checks must emit one run with all results and deduplicated rules.
 */
export function formatSarifBatch(
  entries: Array<{ file: string; report: AnalysisReport }>,
  engineVersion = ENGINE_VERSION,
): string {
  if (entries.length === 1) {
    const only = entries[0]!;
    return formatSarif(only.report, only.file);
  }
  const rulesById = new Map<string, SarifRuleDescriptor>();
  const results = [];
  for (const { file, report } of entries) {
    const uri = normalizeSarifUri(file);
    for (const finding of report.findings) {
      if (!rulesById.has(finding.ruleId)) rulesById.set(finding.ruleId, buildSarifRule(finding));
      results.push(sarifResultFor(finding, uri));
    }
  }
  const version = entries[0]?.report.engineVersion ?? engineVersion;
  const worstScore = entries.length > 0 ? Math.min(...entries.map((e) => e.report.summary.score)) : 100;
  const passesPolicy = entries.every((e) => e.report.summary.passesPolicy);
  const grade =
    worstScore >= 90 ? 'A' : worstScore >= 75 ? 'B' : worstScore >= 60 ? 'C' : worstScore >= 40 ? 'D' : 'F';

  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'LockLint',
            informationUri: 'https://radtome.github.io/LockLint',
            version,
            rules: [...rulesById.values()],
          },
        },
        results,
        properties: {
          files: entries.length,
          score: worstScore,
          grade,
          passesPolicy,
        },
      },
    ],
  };
  return JSON.stringify(sarif, null, 2);
}
