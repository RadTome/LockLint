import type { Finding, Grade, Severity, SeverityCounts } from './types.js';

const WEIGHTS: Record<Severity, number> = {
  critical: 35,
  high: 18,
  medium: 8,
  low: 3,
  info: 0,
};

export interface ScoreResult {
  score: number;
  grade: Grade;
}

/**
 * Score 0–100. Deduct the highest severity per statement once, then a small
 * amount for additional findings on that statement so one messy statement
 * cannot dominate the entire score.
 */
export function scoreFindings(findings: Finding[]): ScoreResult {
  const byStatement = new Map<number, Finding[]>();
  for (const finding of findings) {
    const list = byStatement.get(finding.statementIndex) ?? [];
    list.push(finding);
    byStatement.set(finding.statementIndex, list);
  }

  let deduction = 0;
  for (const list of byStatement.values()) {
    const weights = list.map((f) => WEIGHTS[f.severity]).sort((a, b) => b - a);
    const highest = weights[0] ?? 0;
    const extras = Math.min(10, Math.max(0, weights.length - 1) * 2);
    deduction += highest + extras;
  }

  const score = Math.max(0, Math.min(100, 100 - deduction));
  const grade: Grade = score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : score >= 40 ? 'D' : 'F';
  return { score, grade };
}

export function countSeverities(findings: Finding[]): SeverityCounts {
  const counts: SeverityCounts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const finding of findings) counts[finding.severity]++;
  return counts;
}
