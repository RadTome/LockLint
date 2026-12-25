import type {
  AnalyzeOptions,
  Finding,
  MigrationFramework,
  PolicyConfig,
  PolicyRuleAction,
  Severity,
  TableSizeHint,
  TableStats,
} from './types.js';
import { SEVERITIES } from './types.js';

export interface NormalizedPolicy {
  failOn: Severity | 'never';
  rules: Record<string, PolicyRuleAction>;
  postgresVersion: number;
  tableSizeHint: TableSizeHint;
  tableStats?: TableStats;
  framework?: MigrationFramework;
}

export const DEFAULT_POLICY: NormalizedPolicy = {
  failOn: 'high',
  rules: {},
  postgresVersion: 15,
  tableSizeHint: 'medium',
};

export function normalizePolicy(options: AnalyzeOptions = {}): NormalizedPolicy {
  const policy: PolicyConfig = options.policy ?? {};
  return {
    failOn: policy.failOn ?? 'high',
    rules: { ...(policy.rules ?? {}) },
    postgresVersion: options.postgresVersion ?? policy.postgresVersion ?? 15,
    tableSizeHint: options.tableSizeHint ?? policy.tableSizeHint ?? 'medium',
    tableStats: options.tableStats ?? policy.tableStats,
    framework: options.framework ?? policy.framework,
  };
}

export interface PolicyResult {
  findings: Finding[];
  violations: string[];
  passes: boolean;
}

/**
 * Apply per-rule overrides and the failOn threshold.
 * - `off` removes the finding.
 * - `warn` keeps it visible but never fails the gate.
 * - `error` always fails the gate when present.
 */
export function applyPolicy(findings: Finding[], policy: NormalizedPolicy): PolicyResult {
  const kept: Finding[] = [];
  for (const finding of findings) {
    const action = policy.rules[finding.ruleId];
    if (action === 'off') continue;
    kept.push(action ? { ...finding, policyAction: action } : finding);
  }

  const failRank = policy.failOn === 'never' ? -1 : SEVERITIES.indexOf(policy.failOn);
  const failing = kept.filter((f) => {
    if (f.policyAction === 'warn') return false;
    if (f.policyAction === 'error') return true;
    if (failRank < 0) return false;
    return SEVERITIES.indexOf(f.severity) <= failRank;
  });

  const violations = [...new Set(failing.map((f) => f.ruleId))];
  return { findings: kept, violations, passes: failing.length === 0 };
}
