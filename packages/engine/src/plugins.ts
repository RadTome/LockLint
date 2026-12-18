import type { Operation, RuleDoc, Severity, SqlStatement, TableSizeHint } from './types.js';

/**
 * Custom rule plugins.
 *
 * A plugin is a plain object (loaded by the CLI from a local module) that
 * receives the parsed statements and operations and returns findings. Plugin
 * rules flow through the same scoring, policy, filtering and formatting as the
 * built-in rules, and a broken plugin can never take the analysis down.
 */

export interface PluginContext {
  statements: SqlStatement[];
  operations: Operation[];
  postgresVersion: number;
  tableSizeHint: TableSizeHint;
}

export interface PluginFinding {
  /** Defaults to the plugin id. */
  ruleId?: string;
  /** The operation this finding belongs to (from context.operations). */
  op: Operation;
  message: string;
  severity?: Severity;
  suggestion?: string;
  rewrite?: string;
}

export interface RulePlugin {
  /** Stable rule id, e.g. "ACME001". */
  id: string;
  /** Kebab-case slug used for docs links. */
  slug: string;
  title: string;
  severity: Severity;
  category: RuleDoc['category'];
  summary: string;
  evaluate: (context: PluginContext) => PluginFinding[];
}
