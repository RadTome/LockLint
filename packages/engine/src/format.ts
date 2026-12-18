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

/** SARIF 2.1.0 output for GitHub code scanning and other CI consumers. */
export function formatSarif(report: AnalysisReport, file = 'migration.sql'): string {
  // GitHub code scanning matches artifact URIs against repo-relative paths, so
  // callers should pass the migration path as it appears in the repository.
  const uri = file.replace(/\\/g, '/').replace(/^\.\//, '');
  const usedRules = [...new Set(report.findings.map((f) => f.ruleId))]
    .map((id) => RULE_BY_ID.get(id))
    .filter((rule): rule is NonNullable<typeof rule> => Boolean(rule));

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
            rules: usedRules.map((rule) => ({
              id: rule.id,
              name: rule.title.replace(/\W+/g, ''),
              shortDescription: { text: rule.summary },
              fullDescription: { text: rule.why },
              helpUri: `https://radtome.github.io/LockLint/guides/${rule.slug}/`,
              defaultConfiguration: { level: SARIF_LEVEL[rule.severity] },
            })),
          },
        },
        results: report.findings.map((finding) => ({
          ruleId: finding.ruleId,
          level: SARIF_LEVEL[finding.severity],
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
        })),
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
