import { execFileSync } from 'node:child_process';
import {
  readFile as fsReadFile,
  readdir,
  realpath,
  stat as fsStat,
  writeFile as fsWriteFile,
} from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  analyzeSql,
  ENGINE_VERSION,
  exceedsSqlLimit,
  firstCodeOffset,
  formatMarkdown,
  formatSarifBatch,
  MAX_SQL_BYTES,
  parseSql,
  RULES,
  sqlByteLength,
} from '@locklint/engine';
import type {
  AnalysisReport,
  MigrationFramework,
  PluginFinding,
  PolicyConfig,
  PolicyRuleAction,
  RulePlugin,
  Severity,
  SqlStatement,
  TableSizeHint,
  TableStats,
} from '@locklint/engine';
import { parseBaseline, serializeBaseline, suppressionsFor, withFileEntries } from './baseline.js';
import type { BaselineFile } from './baseline.js';
import { globBaseDir, hasGlobChars, matchPattern } from './glob.js';

export interface CliIO {
  out: (text: string) => void;
  err: (text: string) => void;
  readFile?: (path: string) => Promise<string>;
  writeFile?: (path: string, text: string) => Promise<void>;
  /** Read a migration from stdin (file "-"). */
  readStdin?: () => Promise<string>;
  /** List .sql files changed since a git ref (for --changed-from). */
  listChangedSql?: (ref: string) => Promise<string[]>;
}

export const CLI_VERSION = ENGINE_VERSION;

/** Locale-independent ordering: compare strings by Unicode code point. */
export function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when the path has a `.sql` extension, case-insensitively on case-insensitive platforms. */
export function isSqlFile(file: string): boolean {
  const dot = file.lastIndexOf('.');
  if (dot === -1) return false;
  const ext = file.slice(dot);
  return process.platform === 'win32' || process.platform === 'darwin' ? ext.toLowerCase() === '.sql' : ext === '.sql';
}

/**
 * Stable path used in reports (SARIF, annotations). Repo-relative POSIX when the
 * file is inside the working directory, a synthetic name for stdin, and the
 * normalized original path otherwise.
 */
export function displayPath(file: string, cwd = process.cwd()): string {
  if (file === '-') return 'stdin.sql';
  const normalized = file.replace(/\\/g, '/').replace(/^\.\//, '');
  const absolute = isAbsolute(file) ? file : resolve(cwd, file);
  const rel = relative(cwd, absolute).replace(/\\/g, '/');
  if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return rel;
  return normalized;
}

/**
 * Every form of a path that a config glob might be written against: as given,
 * cwd-relative, and absolute (forward slashes).
 */
export function pathMatchVariants(file: string, cwd = process.cwd()): string[] {
  const variants = new Set<string>([file.replace(/\\/g, '/').replace(/^\.\//, '')]);
  const absolute = isAbsolute(file) ? file : resolve(cwd, file);
  variants.add(absolute.replace(/\\/g, '/'));
  variants.add(relative(cwd, absolute).replace(/\\/g, '/'));
  return [...variants].filter(Boolean);
}

/** Match `file` against a glob in any of its stable forms (relative or absolute). */
export function matchesPathPattern(file: string, pattern: string, cwd = process.cwd()): boolean {
  return pathMatchVariants(file, cwd).some((variant) => matchPattern(variant, pattern));
}

/**
 * Reject text that was not UTF-8: UTF-16 (PowerShell `>` redirection, Notepad
 * "Unicode") decodes to NUL bytes, which the parser silently skips.
 */
export function detectUnsupportedEncoding(text: string): string | null {
  if (text.includes('\u0000')) return 'the file contains NUL bytes, which means it is probably UTF-16';
  if (text.startsWith('\uFFFD\uFFFD')) return 'the file starts with a UTF-16 byte order mark';
  return null;
}

/**
 * Enforce the engine's SQL size limit at an input boundary.
 * Returns a human-readable error naming the input and the limit, or null.
 */
export function sqlSizeLimitError(label: string, sql: string): string | null {
  if (!exceedsSqlLimit(sql)) return null;
  return `${label}: SQL is ${sqlByteLength(sql)} bytes, which exceeds the ${MAX_SQL_BYTES}-byte (${Math.round(MAX_SQL_BYTES / 1024)} KiB) limit. Split the migration into smaller files or statements.`;
}

const HELP = `LockLint ${CLI_VERSION} - catch dangerous Postgres migrations before they lock production.

Usage:
  locklint check <file.sql | directory | -> [...] [options]
  locklint explain <RULE_ID>
  locklint init [directory] [--force]
  locklint help
  locklint doctor [directory] [--config <file> | --no-config]
  locklint rules
  locklint --help

Check options:
  --format <pretty|json|markdown|sarif|github|junit|html>  Output format (default: pretty)
  --fail-on <severity|never>             Lowest severity that fails (default: high)
  --pg <9-18>                           Postgres major version (default: 15)
  --size <small|medium|large|huge>       Table size hint (default: medium)
  --table-stats <file.json>             Per-table row counts or size hints JSON
  --framework <prisma|drizzle|supabase|flyway|rails>  Framework transaction rules
  --changed-from <git-ref>              Only check .sql files changed since a ref
  --config <file.json>                  Project config (default: .locklint.json if present)
  --no-config                           Ignore .locklint.json
  --policy <file.json>                  Policy overrides on top of the config
  --baseline <file.json>                Suppress findings recorded in a baseline
  --write-baseline <file.json>           Record current findings and exit 0
  --plugin <file.mjs>                   Load a custom rule plugin (repeatable)
  --no-info                             Hide informational findings
  --fix                                 Print suggested SQL rewrites
  --fix-out <file.sql>                  Write the rewritten migration (single input)
  --quiet                               Only print the summary line
  -h, --help                            Show help
  -v, --version                         Show version

  Use "-" as the file to read a migration from stdin.

Suppressions (SQL comments):
  -- locklint:ignore MS005             next statement, or the statement on this line
  -- locklint:ignore-next-line MS005, MS019
  -- locklint:ignore-file MS012        whole file; use "all" for every rule

Exit codes:
  0  passed policy        1  policy failure        2  usage or IO error

Examples:
  locklint check db/migrate
  locklint check migration.sql --format sarif > locklint.sarif
  locklint check db/migrate --baseline .locklint-baseline.json
  locklint check db/migrate --write-baseline .locklint-baseline.json
  locklint check migration.sql --fail-on critical --size large
`;

export const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
export const SIZES: TableSizeHint[] = ['small', 'medium', 'large', 'huge'];
export const FRAMEWORKS: readonly MigrationFramework[] = ['prisma', 'drizzle', 'supabase', 'flyway', 'rails'] as const;
export const FORMATS = ['pretty', 'json', 'markdown', 'sarif', 'github', 'junit', 'html'] as const;
export type Format = (typeof FORMATS)[number];
const RULE_ACTIONS: PolicyRuleAction[] = ['off', 'warn', 'error'];

/** Policy plus CLI-only project settings, as stored in .locklint.json. */
export interface PolicyOverride {
  /** Glob patterns of files this override applies to. */
  files: string[];
  failOn?: PolicyConfig['failOn'];
  rules?: Record<string, PolicyRuleAction>;
  postgresVersion?: number;
  tableSizeHint?: TableSizeHint;
  tableStats?: TableStats;
  framework?: MigrationFramework;
}

export interface ProjectConfig extends PolicyConfig {
  /** Default baseline path for `check`. */
  baseline?: string;
  /** Inherit from another config file, resolved relative to this one. */
  extends?: string;
  /** Glob patterns of migration paths to skip. */
  exclude?: string[];
  /** Per-path policy overrides, applied in order. */
  overrides?: PolicyOverride[];
  /** Rule plugin module paths, resolved relative to the working directory. */
  plugins?: string[];
}

export interface FileReport {
  file: string;
  report: AnalysisReport;
}

function parseJsonObject(text: string, source: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`Could not parse ${source}: expected JSON.`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Could not parse ${source}: expected a JSON object.`);
  }
  return raw as Record<string, unknown>;
}

function validateTableStatsObject(value: unknown, source: string): TableStats {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${source}: "tableStats" must be an object mapping table names to row counts or size hints.`);
  }
  const result: TableStats = {};
  for (const [table, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'number') {
      if (!Number.isFinite(entry) || entry < 0) {
        throw new Error(`${source}: tableStats["${table}"] must be a non-negative finite number or size hint.`);
      }
      result[table] = entry;
    } else if (typeof entry === 'string' && SIZES.includes(entry as TableSizeHint)) {
      result[table] = entry as TableSizeHint;
    } else {
      throw new Error(
        `${source}: tableStats["${table}"] must be a non-negative number or one of ${SIZES.join(', ')}.`,
      );
    }
  }
  return result;
}

/** Parse a standalone table-stats JSON file mapping table names to row counts or size hints. */
export function parseTableStats(text: string, source: string): TableStats {
  const raw = parseJsonObject(text, source);
  return validateTableStatsObject(raw, source);
}

function validatePolicyFields(raw: Record<string, unknown>, source: string): void {
  if (raw.failOn !== undefined) {
    if (typeof raw.failOn !== 'string' || (raw.failOn !== 'never' && !SEVERITIES.includes(raw.failOn as Severity))) {
      throw new Error(`${source}: "failOn" must be one of ${[...SEVERITIES, 'never'].join(', ')}.`);
    }
  }
  if (raw.postgresVersion !== undefined) {
    if (typeof raw.postgresVersion !== 'number' || !Number.isInteger(raw.postgresVersion) || raw.postgresVersion < 9 || raw.postgresVersion > 18) {
      throw new Error(`${source}: "postgresVersion" must be an integer between 9 and 18.`);
    }
  }
  if (raw.tableSizeHint !== undefined) {
    if (typeof raw.tableSizeHint !== 'string' || !SIZES.includes(raw.tableSizeHint as TableSizeHint)) {
      throw new Error(`${source}: "tableSizeHint" must be one of ${SIZES.join(', ')}.`);
    }
  }
  if (raw.tableStats !== undefined) {
    validateTableStatsObject(raw.tableStats, source);
  }
  if (raw.framework !== undefined) {
    if (typeof raw.framework !== 'string' || !FRAMEWORKS.includes(raw.framework as MigrationFramework)) {
      throw new Error(`${source}: "framework" must be one of ${FRAMEWORKS.join(', ')}.`);
    }
  }
  if (raw.rules !== undefined) {
    if (!raw.rules || typeof raw.rules !== 'object' || Array.isArray(raw.rules)) {
      throw new Error(`${source}: "rules" must be an object mapping rule IDs to off, warn or error.`);
    }
    for (const [ruleId, action] of Object.entries(raw.rules as Record<string, unknown>)) {
      if (typeof action !== 'string' || !RULE_ACTIONS.includes(action as PolicyRuleAction)) {
        throw new Error(`${source}: rules.${ruleId} must be off, warn or error.`);
      }
    }
  }
}

export function parseConfig(text: string, source: string): ProjectConfig {
  const raw = parseJsonObject(text, source);
  validatePolicyFields(raw, source);
  if (raw.baseline !== undefined && typeof raw.baseline !== 'string') {
    throw new Error(`${source}: "baseline" must be a string path.`);
  }
  if (raw.extends !== undefined && typeof raw.extends !== 'string') {
    throw new Error(`${source}: "extends" must be a string path.`);
  }
  if (raw.exclude !== undefined && (!Array.isArray(raw.exclude) || raw.exclude.some((item) => typeof item !== 'string'))) {
    throw new Error(`${source}: "exclude" must be an array of glob strings.`);
  }
  if (raw.overrides !== undefined) {
    if (!Array.isArray(raw.overrides)) throw new Error(`${source}: "overrides" must be an array.`);
    for (const [index, override] of raw.overrides.entries()) {
      if (!override || typeof override !== 'object' || Array.isArray(override)) {
        throw new Error(`${source}: overrides[${index}] must be an object.`);
      }
      const entry = override as Record<string, unknown>;
      const files = entry.files;
      if (!Array.isArray(files) || files.length === 0 || files.some((item) => typeof item !== 'string')) {
        throw new Error(`${source}: overrides[${index}].files must be a non-empty array of glob strings.`);
      }
      validatePolicyFields(entry, `${source}: overrides[${index}]`);
    }
  }
  if (raw.plugins !== undefined && (!Array.isArray(raw.plugins) || raw.plugins.some((item) => typeof item !== 'string'))) {
    throw new Error(`${source}: "plugins" must be an array of module paths.`);
  }
  return raw as ProjectConfig;
}

export function mergeConfig(base: ProjectConfig, override: ProjectConfig): ProjectConfig {
  const mergedStats =
    base.tableStats || override.tableStats
      ? { ...(base.tableStats ?? {}), ...(override.tableStats ?? {}) }
      : undefined;
  return {
    failOn: override.failOn ?? base.failOn,
    postgresVersion: override.postgresVersion ?? base.postgresVersion,
    tableSizeHint: override.tableSizeHint ?? base.tableSizeHint,
    ...(mergedStats ? { tableStats: mergedStats } : {}),
    ...(override.framework ?? base.framework ? { framework: override.framework ?? base.framework } : {}),
    rules: { ...(base.rules ?? {}), ...(override.rules ?? {}) },
    baseline: override.baseline ?? base.baseline,
    exclude: [...(base.exclude ?? []), ...(override.exclude ?? [])],
    overrides: [...(base.overrides ?? []), ...(override.overrides ?? [])],
    plugins: [...(base.plugins ?? []), ...(override.plugins ?? [])],
  };
}

/** Load a config file, following `extends` chains (relative to each file). */
export async function loadConfig(
  path: string,
  read: (path: string) => Promise<string>,
  depth = 0,
): Promise<ProjectConfig> {
  if (depth > 5) throw new Error('Config "extends" chain is too deep (max 5).');
  const config = parseConfig(await read(path), path);
  if (!config.extends) return config;
  const parentPath = isAbsolute(config.extends) ? config.extends : join(dirname(path), config.extends);
  const base = await loadConfig(parentPath, read, depth + 1);
  return mergeConfig(base, config);
}

/** Effective policy for one file, after matching `overrides` in order. */
export function policyForFile(
  base: PolicyConfig,
  overrides: PolicyOverride[] | undefined,
  file: string,
  cwd = process.cwd(),
): PolicyConfig {
  let policy = base;
  for (const override of overrides ?? []) {
    if (!override.files.some((pattern) => matchesPathPattern(file, pattern, cwd))) continue;
    policy = mergePolicy(policy, override);
  }
  return policy;
}

/** Load rule plugin modules. Each default export is a plugin or an array of them. */
export async function loadPlugins(paths: string[], baseDir?: string): Promise<RulePlugin[]> {
  const plugins: RulePlugin[] = [];
  for (const path of paths) {
    let module: { default?: unknown };
    try {
      const resolved = baseDir ? resolve(baseDir, path) : resolve(path);
      module = (await import(pathToFileURL(resolved).href)) as { default?: unknown };
    } catch (error) {
      throw new Error(`Could not load plugin ${path}: ${(error as Error).message}`);
    }
    const entries = Array.isArray(module.default) ? module.default : [module.default];
    for (const entry of entries) {
      const plugin = entry as Partial<RulePlugin> | undefined;
      if (
        !plugin ||
        typeof plugin.id !== 'string' ||
        typeof plugin.slug !== 'string' ||
        typeof plugin.title !== 'string' ||
        typeof plugin.severity !== 'string' ||
        typeof plugin.category !== 'string' ||
        typeof plugin.summary !== 'string' ||
        typeof plugin.evaluate !== 'function'
      ) {
        throw new Error(`${path}: a plugin needs id, slug, title, severity, category, summary and evaluate.`);
      }
      plugins.push(plugin as RulePlugin);
    }
  }
  return plugins;
}

export interface GuardedPlugins {
  plugins: RulePlugin[];
  /** Validation failures collected while the engine consumed plugin findings. */
  issues: string[];
}

/**
 * Validate plugin output at the boundary so a broken plugin produces a clean
 * usage error instead of a NaN score or a TypeError deep inside the engine.
 * Invalid findings are dropped; the first issue is reported after analysis.
 */
export function guardPluginFindings(plugins: RulePlugin[]): GuardedPlugins {
  const issues: string[] = [];
  const guarded = plugins.map((plugin) => ({
    ...plugin,
    evaluate: (context: Parameters<RulePlugin['evaluate']>[0]): PluginFinding[] => {
      let raw: unknown;
      try {
        raw = plugin.evaluate(context);
      } catch (error) {
        issues.push(`Plugin ${plugin.id} failed: ${(error as Error).message}`);
        return [];
      }
      if (!Array.isArray(raw)) {
        issues.push(`Plugin ${plugin.id} must return an array of findings.`);
        return [];
      }
      const valid: PluginFinding[] = [];
      for (const item of raw) {
        const finding = item as Partial<PluginFinding> | null;
        if (!finding || typeof finding !== 'object') {
          issues.push(`Plugin ${plugin.id} returned a malformed finding.`);
          continue;
        }
        const op = finding.op as Partial<PluginFinding['op']> | undefined;
        if (
          !op ||
          typeof op !== 'object' ||
          typeof op.statementIndex !== 'number' ||
          typeof op.line !== 'number' ||
          typeof op.kind !== 'string' ||
          typeof op.raw !== 'string' ||
          !op.details ||
          typeof op.details !== 'object'
        ) {
          issues.push(`Plugin ${plugin.id} returned a finding without a valid "op".`);
          continue;
        }
        if (typeof finding.message !== 'string' || finding.message.length === 0) {
          issues.push(`Plugin ${plugin.id} returned a finding without a "message".`);
          continue;
        }
        const severity = finding.severity ?? plugin.severity;
        if (!SEVERITIES.includes(severity as Severity)) {
          issues.push(
            `Plugin ${plugin.id} returned unknown severity "${String(severity)}". Use one of: ${SEVERITIES.join(', ')}.`,
          );
          continue;
        }
        valid.push({ ...finding, severity } as PluginFinding);
      }
      return valid;
    },
  }));
  return { plugins: guarded, issues };
}

export function mergePolicy(base: PolicyConfig, override: PolicyConfig): PolicyConfig {
  const mergedStats =
    base.tableStats || override.tableStats
      ? { ...(base.tableStats ?? {}), ...(override.tableStats ?? {}) }
      : undefined;
  return {
    failOn: override.failOn ?? base.failOn,
    postgresVersion: override.postgresVersion ?? base.postgresVersion,
    tableSizeHint: override.tableSizeHint ?? base.tableSizeHint,
    ...(mergedStats ? { tableStats: mergedStats } : {}),
    ...(override.framework ?? base.framework ? { framework: override.framework ?? base.framework } : {}),
    rules: { ...(base.rules ?? {}), ...(override.rules ?? {}) },
  };
}

function parseFlagValue(args: string[], index: number, name: string): { value: string; next: number } | null {
  const arg = args[index]!;
  if (arg.startsWith(`${name}=`)) return { value: arg.slice(name.length + 1), next: index + 1 };
  if (arg === name) {
    const value = args[index + 1];
    if (value === undefined) return null;
    return { value, next: index + 2 };
  }
  return null;
}

const SKIP_DIRS = new Set(['.git', 'node_modules']);

/** True when `target` is `root` itself or lives underneath it. */
function isWithinRoot(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Recursively list files, following symlinks while tracking real paths so
 * symlink loops terminate. Traversal is confined to the input root: an entry
 * whose real path escapes it (e.g. a junction to an outside directory) is
 * skipped. Entries are ordered by code point, not locale.
 */
export async function listAllFiles(dir: string, visited = new Set<string>()): Promise<string[]> {
  let root: string;
  try {
    root = await realpath(dir);
  } catch {
    root = resolve(dir);
  }
  return listFilesWithin(dir, root, visited);
}

async function listFilesWithin(dir: string, root: string, visited: Set<string>): Promise<string[]> {
  let realDir: string;
  try {
    realDir = await realpath(dir);
  } catch {
    realDir = resolve(dir);
  }
  if (!isWithinRoot(root, realDir)) return [];
  if (visited.has(realDir)) return [];
  visited.add(realDir);

  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of [...entries].sort((a, b) => compareCodePoints(a.name, b.name))) {
    const full = join(dir, entry.name);
    let isDirectory = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      try {
        // Reject links that point outside the scan root before following them.
        if (!isWithinRoot(root, await realpath(full))) continue;
        const info = await fsStat(full);
        isDirectory = info.isDirectory();
        isFile = info.isFile();
      } catch {
        continue;
      }
    }
    if (isDirectory) {
      if (SKIP_DIRS.has(entry.name)) continue;
      files.push(...(await listFilesWithin(full, root, visited)));
    } else if (isFile) {
      files.push(full);
    }
  }
  return files;
}

export async function listSqlFiles(dir: string): Promise<string[]> {
  return (await listAllFiles(dir)).filter(isSqlFile);
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

export async function expandInputs(inputs: string[], cwd?: string): Promise<string[]> {
  const files: string[] = [];
  for (const input of inputs) {
    if (input === '-') {
      files.push(input);
      continue;
    }
    if (hasGlobChars(input)) {
      const base = globBaseDir(input);
      const rootDir = cwd ? resolve(cwd, base) : base;
      let info;
      try {
        info = await fsStat(rootDir);
      } catch {
        continue;
      }
      if (!info.isDirectory()) continue;
      const candidates = await listAllFiles(rootDir);
      const pattern = input.replace(/\\/g, '/').replace(/^\.\//, '');
      const absoluteInput = isAbsolute(input);
      for (const candidate of candidates) {
        const target = cwd && !absoluteInput ? relative(cwd, candidate) : candidate;
        if (matchPattern(target, pattern)) files.push(target);
      }
      continue;
    }
    const target = cwd ? resolve(cwd, input) : input;
    let info;
    try {
      info = await fsStat(target);
    } catch {
      throw new Error(`Not found: ${input}`);
    }
    if (info.isDirectory()) {
      const found = await listSqlFiles(target);
      files.push(...found.map((file) => (cwd ? relative(cwd, file) : file)));
    } else {
      files.push(input);
    }
  }
  return [...new Set(files)];
}

/** .sql files changed since a git ref (three-dot diff against the merge base, with two-dot fallback). */
export async function listChangedSql(ref: string, cwd?: string): Promise<string[]> {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error(`Invalid git ref: ${ref}`);
  }
  const runDiff = (range: string) =>
    execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '--name-only', '--relative', '--diff-filter=ACMR', range, '--', '*.sql'],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );

  let output: string;
  try {
    output = runDiff(`${trimmed}...HEAD`);
  } catch {
    try {
      output = runDiff(`${trimmed}..HEAD`);
    } catch (error) {
      const detail = (error as { stderr?: string; message?: string }).stderr?.trim() || (error as Error).message;
      throw new Error(`${detail} (hint: ensure "${trimmed}" is fetched, e.g. actions/checkout with fetch-depth: 0)`);
    }
  }
  return output.split(/\r?\n/).filter(Boolean);
}

/** Filter changed file paths by optional directory, file, or glob inputs. */
export function filterChangedByInputs(changed: string[], inputs: string[], cwd = process.cwd()): string[] {
  if (inputs.length === 0) return changed;

  const normalize = (value: string): string => {
    if (isAbsolute(value)) return relative(cwd, value).replace(/\\/g, '/').replace(/^\.\//, '');
    return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  };

  const normalizedInputs = inputs.map(normalize);
  if (normalizedInputs.some((prefix) => prefix === '' || prefix === '.')) return changed;
  return changed.filter((file) => {
    const target = normalize(file);
    return normalizedInputs.some((prefix) =>
      hasGlobChars(prefix) ? matchPattern(target, prefix) : target === prefix || target.startsWith(`${prefix}/`),
    );
  });
}

function pretty(report: AnalysisReport, fix: boolean): string {
  const s = report.summary;
  const lines: string[] = [];
  lines.push(`LockLint ${report.engineVersion}  ·  score ${s.score}/100 (${s.grade})  ·  ${s.estimatedRisk} risk`);
  lines.push(
    `${s.statements} statements · ${report.findings.length} findings (${s.counts.critical} critical, ${s.counts.high} high, ${s.counts.medium} medium, ${s.counts.low} low)`,
  );
  lines.push(`Policy: ${s.passesPolicy ? 'PASS' : `FAIL (${s.policyViolations.join(', ')})`}`);
  if (report.findings.length === 0) {
    lines.push('', 'No findings. Looks safe to review.');
    return lines.join('\n');
  }
  lines.push('');
  for (const finding of report.findings) {
    const location = finding.table ? ` · ${finding.table}${finding.column ? `.${finding.column}` : ''}` : '';
    lines.push(`${finding.severity.toUpperCase().padEnd(8)} ${finding.ruleId}  line ${finding.line}${location}`);
    lines.push(`  ${finding.message}`);
    if (finding.lock) {
      lines.push(`  Lock: ${finding.lock.level} (${finding.lock.duration})`);
    }
    lines.push(`  Fix: ${finding.suggestion}`);
    if (fix && finding.rewrite) {
      for (const line of finding.rewrite.split('\n')) lines.push(`    ${line}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

/**
 * GitHub Actions workflow commands: inline annotations on the PR diff.
 * https://docs.github.com/actions/reference/workflow-commands-for-github-actions
 */
export function githubAnnotations(report: AnalysisReport, file: string): string[] {
  const escapeData = (value: string) =>
    value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const escapeProperty = (value: string) => escapeData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
  const normalizedFile = file.replace(/\\/g, '/').replace(/^\.\//, '');
  const level = (severity: Severity, policyAction?: 'warn' | 'error') => {
    if (policyAction === 'error') return 'error';
    if (policyAction === 'warn') return 'warning';
    return severity === 'critical' || severity === 'high' ? 'error' : severity === 'medium' ? 'warning' : 'notice';
  };

  return report.findings.map((finding) => {
    const message = [
      finding.message,
      finding.lock ? `Lock: ${finding.lock.level} (${finding.lock.duration}).` : '',
      finding.suggestion ? `Fix: ${finding.suggestion}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return `::${level(finding.severity, finding.policyAction)} file=${escapeProperty(normalizedFile)},line=${finding.line},title=${escapeProperty(`${finding.ruleId}: ${finding.title}`)}::${escapeData(message)}`;
  });
}

function notice(report: AnalysisReport): string {
  const s = report.summary;
  return `::notice title=LockLint::Score ${s.score}/100 (${s.grade}) · ${report.findings.length} findings · policy ${s.passesPolicy ? 'PASS' : 'FAIL'}`;
}

function github(report: AnalysisReport, file: string): string {
  return [...githubAnnotations(report, file), notice(report)].join('\n');
}

/**
 * Character range of each parsed statement inside the original SQL, derived
 * directly from the lexer offsets recorded by `parseSql`.
 */
export function statementSpans(_sql: string, statements: SqlStatement[]): Map<number, { start: number; end: number }> {
  const spans = new Map<number, { start: number; end: number }>();
  for (const statement of statements) {
    spans.set(statement.index, { start: statement.startOffset, end: statement.endOffset });
  }
  return spans;
}

/**
 * Replace each statement that has a generated rewrite with the safe SQL by
 * splicing its exact character range. Every other byte (including comments,
 * spacing and CRLF/LF line endings) is preserved, and two statements on one
 * line never clobber each other.
 */
export function applyRewrites(
  sql: string,
  report: AnalysisReport,
): { sql: string; applied: number; remaining: number } {
  const statements = parseSql(sql);
  const spans = statementSpans(sql, statements);
  const eol = sql.includes('\r\n') ? '\r\n' : '\n';
  const replacements: Array<{ start: number; end: number; text: string }> = [];
  const used = new Set<number>();

  for (const finding of report.findings) {
    if (!finding.rewrite) continue;
    if (used.has(finding.statementIndex)) continue;
    const span = spans.get(finding.statementIndex);
    if (!span) continue;
    used.add(finding.statementIndex);
    // Already applied (idempotence when the same report is replayed).
    const rewriteText = eol === '\n' ? finding.rewrite : finding.rewrite.replace(/\r?\n/g, eol);
    const rewriteCodeOffset = firstCodeOffset(rewriteText);
    const alreadyApplied =
      sql.slice(span.start, span.end).trim() === finding.rewrite.trim() ||
      (span.start >= rewriteCodeOffset && sql.startsWith(rewriteText, span.start - rewriteCodeOffset));
    if (alreadyApplied) continue;
    replacements.push({ start: span.start, end: span.end, text: rewriteText });
  }

  let output = sql;
  for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
    output = output.slice(0, replacement.start) + replacement.text + output.slice(replacement.end);
  }

  return {
    sql: output,
    applied: replacements.length,
    remaining: Math.max(0, report.findings.length - replacements.length),
  };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXml(value: string): string {
  return escapeHtml(value).replace(/'/g, '&apos;');
}

/** JUnit XML for CI dashboards (GitLab, Jenkins, Azure DevOps). */
function junit(results: FileReport[]): string {
  const suites = results.map(({ file, report }) => {
    const cases = report.findings.map((finding) => {
      const details = [
        finding.message,
        finding.lock ? `Lock: ${finding.lock.level} (${finding.lock.duration})` : '',
        finding.suggestion ? `Fix: ${finding.suggestion}` : '',
        finding.rewrite ?? '',
      ]
        .filter(Boolean)
        .join('\n');
      return `    <testcase classname="${escapeXml(file)}" name="${escapeXml(`${finding.ruleId} ${finding.title}`)}"><failure message="${escapeXml(finding.message)}" type="${finding.severity}">${escapeXml(details)}</failure></testcase>`;
    });
    if (cases.length === 0) cases.push(`    <testcase classname="${escapeXml(file)}" name="no findings" />`);
    return `  <testsuite name="${escapeXml(file)}" tests="${cases.length}" failures="${report.findings.length}">\n${cases.join('\n')}\n  </testsuite>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${suites.join('\n')}\n</testsuites>`;
}

const SEVERITY_COLOR: Record<Severity, string> = {
  critical: '#ff7a7a',
  high: '#ffb066',
  medium: '#ffd85e',
  low: '#7cc7ff',
  info: '#9aa5b4',
};

/** Single-file HTML report for build artifacts and sharing. */
function htmlReport(results: FileReport[]): string {
  const total = results.reduce((sum, { report }) => sum + report.findings.length, 0);
  const sections = results
    .map(({ file, report }) => {
      const findings = report.findings
        .map((finding) => {
          const lock = finding.lock
            ? `<p class="muted">Lock: ${escapeHtml(finding.lock.level)} (${escapeHtml(finding.lock.duration)})</p>`
            : '';
          const rewrite = finding.rewrite ? `<pre>${escapeHtml(finding.rewrite)}</pre>` : '';
          const suggestion = finding.suggestion
            ? `<p class="muted">Fix: ${escapeHtml(finding.suggestion)}</p>`
            : '';
          return `<article class="finding" style="--sev:${SEVERITY_COLOR[finding.severity]}">
  <header><span class="sev">${finding.severity}</span> <strong>${escapeHtml(finding.ruleId)}</strong> <span class="muted">line ${finding.line}${finding.table ? ` · ${escapeHtml(finding.table)}` : ''}</span></header>
  <p>${escapeHtml(finding.message)}</p>
  ${lock}
  ${suggestion}
  ${rewrite}
</article>`;
        })
        .join('');
      return `<section><h2>${escapeHtml(file)} <span class="muted">score ${report.summary.score}/100 (${report.summary.grade}) · ${report.findings.length} findings</span></h2>${findings || '<p class="muted">No findings.</p>'}</section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>LockLint report</title>
<style>
:root{color-scheme:dark}
body{margin:0;background:#07080a;color:#e9edf2;font:15px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:880px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:28px;letter-spacing:-.02em;margin:0 0 4px}
h2{font-size:16px;margin:32px 0 10px}
.muted{color:#98a3b2;font-weight:400}
.finding{border:1px solid #222933;border-left:3px solid var(--sev);border-radius:10px;background:#0d1014;padding:12px 14px;margin:10px 0}
.finding header{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sev{color:var(--sev);font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
.finding p{margin:6px 0 0;font-size:13px}
pre{overflow:auto;background:#0a0c0f;border:1px solid #222933;border-radius:8px;padding:10px;font:12px/1.6 ui-monospace,Menlo,Consolas,monospace;color:#d7dee7}
</style>
</head>
<body>
<main>
<h1>LockLint report</h1>
<p class="muted">${results.length} file${results.length === 1 ? '' : 's'} · ${total} finding${total === 1 ? '' : 's'}</p>
${sections}
</main>
</body>
</html>`;
}

/** Render a valid empty report for any format when 0 files were analyzed. */
export function formatEmpty(format: Format, message = 'No migration files checked.'): string {
  if (format === 'json') return JSON.stringify({ schemaVersion: 1, files: [] }, null, 2);
  if (format === 'sarif') return formatSarifBatch([], ENGINE_VERSION);
  if (format === 'junit') return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n</testsuites>';
  if (format === 'html') return htmlReport([]);
  if (format === 'markdown') return `# LockLint report\n\n${message}\n`;
  if (format === 'github') return `::notice title=LockLint::${message}`;
  return message;
}

export function formatReports(results: FileReport[], format: Format, fix: boolean): string {
  if (results.length === 0) return formatEmpty(format);
  const single = results.length === 1;
  const first = results[0]!;

  if (format === 'json') {
    return single
      ? JSON.stringify(first.report, null, 2)
      : JSON.stringify(
          { schemaVersion: 1, files: results.map(({ file, report }) => ({ file, report })) },
          null,
          2,
        );
  }

  if (format === 'markdown') {
    if (single) return formatMarkdown(first.report);
    const total = results.reduce((sum, { report }) => sum + report.findings.length, 0);
    const worst = Math.min(...results.map(({ report }) => report.summary.score));
    const passed = results.every(({ report }) => report.summary.passesPolicy);
    const header = `# LockLint report\n\n**${results.length} files** · ${total} finding${total === 1 ? '' : 's'} · worst score **${worst}/100** · Policy: **${passed ? 'PASS' : 'FAIL'}**\n\n`;
    const sections = results
      .map(({ file, report }) => {
        const body = formatMarkdown(report)
          .replace(/^# LockLint report\n+/, '')
          .replace(/^## /gm, '### ');
        return `## \`${file}\`\n\n${body}`;
      })
      .join('\n');
    return `${header}${sections}`;
  }

  if (format === 'sarif') {
    // GitHub code scanning resolves artifact URIs against repo-relative paths;
    // normalize absolute inputs and give stdin a stable synthetic name.
    const entries = results.map(({ file, report }) => ({ file: displayPath(file), report }));
    return formatSarifBatch(entries, ENGINE_VERSION);
  }

  if (format === 'github') {
    if (single) return github(first.report, first.file);
    const lines = results.flatMap(({ file, report }) => githubAnnotations(report, file));
    const failed = results.filter(({ report }) => !report.summary.passesPolicy).length;
    const total = results.reduce((sum, { report }) => sum + report.findings.length, 0);
    lines.push(
      `::notice title=LockLint::${failed ? `${failed} of ${results.length} files fail policy` : 'policy PASS'} · ${total} findings`,
    );
    return lines.join('\n');
  }

  if (format === 'junit') return junit(results);
  if (format === 'html') return htmlReport(results);

  return results
    .map(({ file, report }) => (single ? pretty(report, fix) : `── ${file} ──\n${pretty(report, fix)}`))
    .join('\n\n');
}

function printReports(results: FileReport[], format: Format, fix: boolean, io: CliIO): void {
  io.out(formatReports(results, format, fix));
}

/**
 * CLI entry point. Pure enough to test: inject IO and a file reader.
 * Returns the process exit code.
 */
export async function main(argv: string[], io: CliIO): Promise<number> {
  const read = io.readFile ?? ((path: string) => fsReadFile(path, 'utf8'));
  const write = io.writeFile ?? ((path: string, text: string) => fsWriteFile(path, text, 'utf8'));
  const tryRead = async (path: string): Promise<string | null> => {
    try {
      return await read(path);
    } catch {
      return null;
    }
  };

  if (argv.length === 0 || argv.includes('-h') || argv.includes('--help') || argv[0] === 'help') {
    io.out(HELP);
    return 0;
  }
  if (argv[0] === '-v' || argv[0] === '--version') {
    io.out(CLI_VERSION);
    return 0;
  }
  if (argv[0] === 'rules') {
    let rulesFormat: string | undefined = 'text';
    for (let i = 1; i < argv.length; ) {
      const arg = argv[i]!;
      const flag = parseFlagValue(argv, i, '--format');
      if (flag) {
        rulesFormat = flag.value;
        i = flag.next;
        continue;
      }
      if (arg === '--format') {
        io.err('Missing value for --format. Use text or json.');
        return 2;
      }
      io.err(`Unknown option: ${arg}`);
      return 2;
    }
    if (rulesFormat === 'json') {
      io.out(JSON.stringify(RULES, null, 2));
      return 0;
    }
    if (rulesFormat !== 'text') {
      io.err(`Invalid rules format: ${rulesFormat}. Use text or json.`);
      return 2;
    }
    for (const rule of RULES) {
      io.out(`${rule.id}  ${rule.severity.padEnd(8)}  ${rule.title}`);
    }
    return 0;
  }
  if (argv[0] === 'explain') {
    const id = argv[1]?.toUpperCase();
    if (!id) {
      io.err('Usage: locklint explain <RULE_ID>');
      return 2;
    }
    const rule = RULES.find((item) => item.id === id);
    if (!rule) {
      io.err(`Unknown rule: ${id}. Run "locklint rules" to list them.`);
      return 2;
    }
    io.out(
      [
        `${rule.id} · ${rule.title}`,
        `Severity: ${rule.severity} · Category: ${rule.category}`,
        '',
        rule.summary,
        '',
        'Why it matters:',
        rule.why,
        '',
        'Lock:',
        rule.lock,
        '',
        'Dangerous:',
        ...rule.badExample.split('\n').map((line) => `  ${line}`),
        '',
        'Safer:',
        ...rule.goodExample.split('\n').map((line) => `  ${line}`),
      ].join('\n'),
    );
    return 0;
  }
  if (argv[0] === 'doctor') {
    const doctorArgs = argv.slice(1);
    let doctorConfig: string | undefined;
    let doctorNoConfig = false;
    const targets: string[] = [];
    for (let i = 0; i < doctorArgs.length; i++) {
      const arg = doctorArgs[i]!;
      if (arg === '--no-config') {
        doctorNoConfig = true;
      } else if (arg === '--config') {
        const value = doctorArgs[++i];
        if (value === undefined) {
          io.err('Missing value for --config.');
          return 2;
        }
        doctorConfig = value;
      } else if (arg.startsWith('--config=')) {
        doctorConfig = arg.slice('--config='.length);
      } else if (arg.startsWith('-')) {
        io.err(`Unknown option: ${arg}`);
        return 2;
      } else {
        targets.push(arg);
      }
    }

    const lines: string[] = [];
    const ok = (text: string) => lines.push(`✓ ${text}`);
    const warn = (text: string) => lines.push(`! ${text}`);
    const bad = (text: string) => lines.push(`✗ ${text}`);

    const nodeMajor = Number(process.versions.node.split('.')[0]);
    if (nodeMajor >= 20) ok(`Node ${process.version}`);
    else bad(`Node ${process.version} (LockLint needs Node 20+)`);

    let project: ProjectConfig = {};
    if (!doctorNoConfig) {
      const path = doctorConfig ?? '.locklint.json';
      const text = await tryRead(path);
      if (text === null) {
        if (doctorConfig) bad(`Config ${path} is not readable`);
        else warn('No .locklint.json found (using defaults)');
      } else {
        try {
          project = await loadConfig(path, read);
          ok(`Config ${path} (failOn: ${project.failOn ?? 'high'})`);
        } catch (error) {
          bad(`Config ${path}: ${(error as Error).message}`);
        }
      }
    }

    if (project.baseline) {
      const text = await tryRead(project.baseline);
      if (text === null) {
        warn(`Baseline ${project.baseline} not found`);
      } else {
        try {
          const entries = Object.values(parseBaseline(text).files).flat();
          ok(`Baseline ${project.baseline} (${entries.length} acknowledged findings)`);
        } catch (error) {
          bad(`Baseline ${project.baseline}: ${(error as Error).message}`);
        }
      }
    }

    if (project.plugins?.length) {
      try {
        const loaded = await loadPlugins(project.plugins);
        ok(`Plugins: ${loaded.map((plugin) => plugin.id).join(', ')}`);
      } catch (error) {
        bad((error as Error).message);
      }
    }

    try {
      execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { stdio: 'ignore' });
      ok('Git repository (needed for --changed-from)');
    } catch {
      warn('Not a git repository (--changed-from unavailable)');
    }

    if (targets.length > 0) {
      try {
        const found = await expandInputs(targets);
        if (found.length > 0) ok(`${found.length} migration file${found.length === 1 ? '' : 's'} found`);
        else warn('No .sql migration files found');
      } catch (error) {
        bad((error as Error).message);
      }
    }

    io.out(['LockLint doctor', ...lines].join('\n'));
    return lines.some((line) => line.startsWith('✗')) ? 1 : 0;
  }
  if (argv[0] === 'init') {
    const rest = argv.slice(1);
    const force = rest.includes('--force');
    const dir = rest.find((arg) => !arg.startsWith('-')) ?? '.';
    const path = dir === '.' ? '.locklint.json' : join(dir, '.locklint.json');
    if (!force && (await tryRead(path)) !== null) {
      io.err(`${path} already exists. Use --force to overwrite.`);
      return 2;
    }
    const config = {
      $schema: 'https://raw.githubusercontent.com/RadToMe/LockLint/main/locklint.schema.json',
      failOn: 'high',
      postgresVersion: 15,
      tableSizeHint: 'medium',
      baseline: '.locklint-baseline.json',
    };
    try {
      await write(path, `${JSON.stringify(config, null, 2)}\n`);
    } catch {
      io.err(`Could not write ${path}.`);
      return 2;
    }
    io.out(`Wrote ${path}.`);
    io.out('Next: locklint check <dir> --write-baseline .locklint-baseline.json');
    return 0;
  }
  if (argv[0] !== 'check') {
    io.err(`Unknown command: ${argv[0]}`);
    io.err('Run "locklint --help" for usage.');
    return 2;
  }

  const args = argv.slice(1);
  const inputs: string[] = [];
  let format: Format = 'pretty';
  let failOn: Severity | 'never' | undefined;
  let pg: number | undefined;
  let size: TableSizeHint | undefined;
  let tableStatsFile: string | undefined;
  let framework: MigrationFramework | undefined;
  let configFile: string | undefined;
  let noConfig = false;
  let policyFile: string | undefined;
  let baselineFile: string | undefined;
  let writeBaselineFile: string | undefined;
  let includeInfo = true;
  let fix = false;
  let fixOut: string | undefined;
  let quiet = false;
  let changedFrom: string | undefined;
  const pluginPaths: string[] = [];

  const VALUE_FLAGS = new Set([
    '--fix-out',
    '--format',
    '--fail-on',
    '--pg',
    '--size',
    '--table-stats',
    '--framework',
    '--changed-from',
    '--plugin',
    '--config',
    '--policy',
    '--baseline',
    '--write-baseline',
  ]);
  let endOfOptions = false;

  for (let i = 0; i < args.length; ) {
    const arg = args[i]!;
    if (endOfOptions || !arg.startsWith('-') || arg === '-') {
      inputs.push(arg);
      i++;
      continue;
    }
    if (arg === '--') {
      endOfOptions = true;
      i++;
      continue;
    }
    if (arg === '--no-info') {
      includeInfo = false;
      i++;
      continue;
    }
    if (arg === '--no-config') {
      noConfig = true;
      i++;
      continue;
    }
    if (arg === '--fix') {
      fix = true;
      i++;
      continue;
    }
    const fixOutFlag = parseFlagValue(args, i, '--fix-out');
    if (fixOutFlag) {
      fixOut = fixOutFlag.value;
      i = fixOutFlag.next;
      continue;
    }
    if (arg === '--quiet') {
      quiet = true;
      i++;
      continue;
    }
    const formatFlag = parseFlagValue(args, i, '--format');
    if (formatFlag) {
      if (!FORMATS.includes(formatFlag.value as Format)) {
        io.err(`Invalid format: ${formatFlag.value}`);
        return 2;
      }
      format = formatFlag.value as Format;
      i = formatFlag.next;
      continue;
    }
    const failFlag = parseFlagValue(args, i, '--fail-on');
    if (failFlag) {
      if (failFlag.value !== 'never' && !SEVERITIES.includes(failFlag.value as Severity)) {
        io.err(`Invalid severity: ${failFlag.value}`);
        return 2;
      }
      failOn = failFlag.value as Severity | 'never';
      i = failFlag.next;
      continue;
    }
    const pgFlag = parseFlagValue(args, i, '--pg');
    if (pgFlag) {
      const value = Number(pgFlag.value);
      if (!Number.isInteger(value) || value < 9 || value > 18) {
        io.err('--pg must be an integer between 9 and 18.');
        return 2;
      }
      pg = value;
      i = pgFlag.next;
      continue;
    }
    const sizeFlag = parseFlagValue(args, i, '--size');
    if (sizeFlag) {
      if (!SIZES.includes(sizeFlag.value as TableSizeHint)) {
        io.err('--size must be small, medium, large or huge.');
        return 2;
      }
      size = sizeFlag.value as TableSizeHint;
      i = sizeFlag.next;
      continue;
    }
    const tableStatsFlag = parseFlagValue(args, i, '--table-stats');
    if (tableStatsFlag) {
      tableStatsFile = tableStatsFlag.value;
      i = tableStatsFlag.next;
      continue;
    }
    const frameworkFlag = parseFlagValue(args, i, '--framework');
    if (frameworkFlag) {
      const value = frameworkFlag.value.toLowerCase();
      if (!FRAMEWORKS.includes(value as MigrationFramework)) {
        io.err(`--framework must be one of: ${FRAMEWORKS.join(', ')}.`);
        return 2;
      }
      framework = value as MigrationFramework;
      i = frameworkFlag.next;
      continue;
    }
    const changedFlag = parseFlagValue(args, i, '--changed-from');
    if (changedFlag) {
      changedFrom = changedFlag.value;
      i = changedFlag.next;
      continue;
    }
    const pluginFlag = parseFlagValue(args, i, '--plugin');
    if (pluginFlag) {
      pluginPaths.push(pluginFlag.value);
      i = pluginFlag.next;
      continue;
    }
    const configFlag = parseFlagValue(args, i, '--config');
    if (configFlag) {
      configFile = configFlag.value;
      i = configFlag.next;
      continue;
    }
    const policyFlag = parseFlagValue(args, i, '--policy');
    if (policyFlag) {
      policyFile = policyFlag.value;
      i = policyFlag.next;
      continue;
    }
    const baselineFlag = parseFlagValue(args, i, '--baseline');
    if (baselineFlag) {
      baselineFile = baselineFlag.value;
      i = baselineFlag.next;
      continue;
    }
    const writeBaselineFlag = parseFlagValue(args, i, '--write-baseline');
    if (writeBaselineFlag) {
      writeBaselineFile = writeBaselineFlag.value;
      i = writeBaselineFlag.next;
      continue;
    }
    if (VALUE_FLAGS.has(arg)) {
      io.err(`Missing value for ${arg}.`);
      return 2;
    }
    io.err(`Unknown option: ${arg}`);
    return 2;
  }

  if (inputs.length === 0 && !changedFrom) {
    io.err('Missing migration file. Usage: locklint check <file.sql | directory> [...]');
    return 2;
  }

  // Project config: explicit --config, or .locklint.json in the current directory.
  let config: ProjectConfig = {};
  if (!noConfig) {
    const path = configFile ?? '.locklint.json';
    const text = await tryRead(path);
    if (text === null) {
      if (configFile) {
        io.err(`Could not read ${path}.`);
        return 2;
      }
    } else {
      try {
        config = await loadConfig(path, read);
      } catch (error) {
        io.err((error as Error).message);
        return 2;
      }
    }
  }

  if (policyFile) {
    const text = await tryRead(policyFile);
    if (text === null) {
      io.err(`Could not read ${policyFile}.`);
      return 2;
    }
    try {
      const loaded = await loadConfig(policyFile, read);
      const { baseline: _ignored, ...override } = loaded;
      config = mergeConfig(config, override);
    } catch (error) {
      io.err((error as Error).message);
      return 2;
    }
  }

  const policy: PolicyConfig = {
    failOn: config.failOn,
    postgresVersion: config.postgresVersion,
    tableSizeHint: config.tableSizeHint,
    ...(config.tableStats ? { tableStats: { ...config.tableStats } } : {}),
    ...(config.framework ? { framework: config.framework } : {}),
    rules: config.rules ? { ...config.rules } : undefined,
  };
  if (tableStatsFile) {
    const text = await tryRead(tableStatsFile);
    if (text === null) {
      io.err(`Could not read table stats ${tableStatsFile}.`);
      return 2;
    }
    try {
      const stats = parseTableStats(text, tableStatsFile);
      policy.tableStats = { ...(policy.tableStats ?? {}), ...stats };
    } catch (error) {
      io.err((error as Error).message);
      return 2;
    }
  }
  if (failOn) policy.failOn = failOn;
  if (pg) policy.postgresVersion = pg;
  if (size) policy.tableSizeHint = size;
  if (framework) policy.framework = framework;

  let files: string[];
  if (changedFrom) {
    let changed: string[];
    try {
      changed = await (io.listChangedSql ?? listChangedSql)(changedFrom);
    } catch (error) {
      io.err(`Could not list changed files: ${(error as Error).message}`);
      return 2;
    }
    files = filterChangedByInputs(changed, inputs);
  } else {
    try {
      files = await expandInputs(inputs);
    } catch (error) {
      io.err((error as Error).message);
      return 2;
    }
  }

  const excluded = config.exclude ?? [];
  if (excluded.length > 0) {
    files = files.filter((file) => !excluded.some((pattern) => matchesPathPattern(file, pattern)));
  }

  if (files.length === 0) {
    // Contract: an empty result set is a clean pass (exit 0), never a tool
    // error. Callers that want emptiness to fail opt in (action fail-on-empty).
    const message = changedFrom ? 'No changed migration files.' : 'No .sql migration files found.';
    io.err(message);
    if (!quiet) io.out(formatEmpty(format, message));
    return 0;
  }

  const baselinePath = writeBaselineFile ?? baselineFile ?? config.baseline;
  let baseline: BaselineFile = { version: 1, files: {} };
  if (baselinePath) {
    const text = await tryRead(baselinePath);
    if (text === null) {
      if (!writeBaselineFile) {
        io.err(`Could not read baseline ${baselinePath}.`);
        return 2;
      }
    } else {
      try {
        baseline = parseBaseline(text);
      } catch (error) {
        io.err(`${baselinePath}: ${(error as Error).message}`);
        return 2;
      }
    }
  }

  let plugins: RulePlugin[];
  let pluginIssues: string[];
  try {
    plugins = await loadPlugins([...(config.plugins ?? []), ...pluginPaths]);
    const guarded = guardPluginFindings(plugins);
    plugins = guarded.plugins;
    pluginIssues = guarded.issues;
  } catch (error) {
    io.err((error as Error).message);
    return 2;
  }

  const results: FileReport[] = [];
  const sources = new Map<string, string>();
  for (const file of files) {
    let sql: string;
    try {
      sql = file === '-' ? await (io.readStdin ?? readStdinText)() : await read(file);
    } catch {
      io.err(`Could not read ${file === '-' ? 'stdin' : file}.`);
      return 2;
    }
    const encodingIssue = detectUnsupportedEncoding(sql);
    if (encodingIssue) {
      io.err(`${file === '-' ? 'stdin' : file}: ${encodingIssue}. Re-save the migration as UTF-8.`);
      return 2;
    }
    const sizeIssue = sqlSizeLimitError(file === '-' ? 'stdin' : file, sql);
    if (sizeIssue) {
      io.err(sizeIssue);
      return 2;
    }
    sources.set(file, sql);
    let report: AnalysisReport;
    try {
      report = analyzeSql(sql, {
        policy: policyForFile(policy, config.overrides, file),
        includeInfo,
        suppress: writeBaselineFile || !baselinePath ? [] : suppressionsFor(baseline, file),
        plugins,
      });
    } catch (error) {
      io.err(`Could not analyze ${file === '-' ? 'stdin' : file}: ${(error as Error).message}`);
      return 2;
    }
    if (pluginIssues.length > 0) {
      io.err(pluginIssues[0]!);
      return 2;
    }
    results.push({ file, report });
  }

  if (fixOut) {
    if (results.length !== 1) {
      io.err('--fix-out needs exactly one migration file.');
      return 2;
    }
    const { file, report } = results[0]!;
    const sourceSql = sources.get(file) ?? '';
    const fixed = applyRewrites(sourceSql, report);
    const eol = sourceSql.includes('\r\n') ? '\r\n' : '\n';
    const header = [
      `-- LockLint-safe migration generated from ${file}`,
      `-- ${fixed.applied} rewrite${fixed.applied === 1 ? '' : 's'} applied · review before applying.`,
      '',
      '',
    ].join(eol);
    try {
      await write(fixOut, `${header}${fixed.sql}`);
    } catch {
      io.err(`Could not write ${fixOut}.`);
      return 2;
    }
    io.out(
      `Wrote ${fixOut} (${fixed.applied} rewrites applied, ${fixed.remaining} findings without an automatic fix).`,
    );
    return 0;
  }

  if (writeBaselineFile) {
    let updated = baseline;
    let count = 0;
    for (const { file, report } of results) {
      updated = withFileEntries(updated, file, report.findings);
      count += report.findings.length;
    }
    try {
      await write(writeBaselineFile, serializeBaseline(updated));
    } catch {
      io.err(`Could not write ${writeBaselineFile}.`);
      return 2;
    }
    io.out(`Baseline written to ${writeBaselineFile} (${count} findings across ${files.length} files).`);
    return 0;
  }

  if (quiet) {
    if (results.length === 1) {
      const { report } = results[0]!;
      io.out(
        `${report.summary.passesPolicy ? 'PASS' : 'FAIL'} · score ${report.summary.score}/100 · ${report.findings.length} findings`,
      );
    } else {
      const failed = results.filter(({ report }) => !report.summary.passesPolicy).length;
      const total = results.reduce((sum, { report }) => sum + report.findings.length, 0);
      const worst = Math.min(...results.map(({ report }) => report.summary.score));
      io.out(
        `${failed ? 'FAIL' : 'PASS'} · ${results.length} files · ${total} findings · worst score ${worst}/100`,
      );
    }
  } else {
    printReports(results, format, fix, io);
  }

  return results.some(({ report }) => !report.summary.passesPolicy) ? 1 : 0;
}

export { HELP, ENGINE_VERSION };
