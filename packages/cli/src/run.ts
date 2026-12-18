import { execFileSync } from 'node:child_process';
import { readFile as fsReadFile, readdir, stat as fsStat, writeFile as fsWriteFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  analyzeSql,
  ENGINE_VERSION,
  formatMarkdown,
  formatSarif,
  parseSql,
  RULES,
} from '@locklint/engine';
import type { AnalysisReport, PolicyConfig, PolicyRuleAction, RulePlugin, Severity, TableSizeHint } from '@locklint/engine';
import { parseBaseline, serializeBaseline, suppressionsFor, withFileEntries } from './baseline.js';
import type { BaselineFile } from './baseline.js';
import { matchPattern } from './glob.js';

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

export const CLI_VERSION = '0.1.0';

const HELP = `LockLint ${CLI_VERSION} - catch dangerous Postgres migrations before they lock production.

Usage:
  locklint check <file.sql | directory | -> [...] [options]
  locklint explain <RULE_ID>
  locklint init [directory] [--force]
  migrasafe help
  locklint doctor [directory] [--config <file> | --no-config]
  locklint rules
  locklint --help

Check options:
  --format <pretty|json|markdown|sarif|github|junit|html>  Output format (default: pretty)
  --fail-on <severity|never>             Lowest severity that fails (default: high)
  --pg <9-18>                           Postgres major version (default: 15)
  --size <small|medium|large|huge>       Table size hint (default: medium)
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

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const SIZES: TableSizeHint[] = ['small', 'medium', 'large', 'huge'];
const FORMATS = ['pretty', 'json', 'markdown', 'sarif', 'github', 'junit', 'html'] as const;
type Format = (typeof FORMATS)[number];

/** Policy plus CLI-only project settings, as stored in .locklint.json. */
export interface PolicyOverride {
  /** Glob patterns of files this override applies to. */
  files: string[];
  failOn?: PolicyConfig['failOn'];
  rules?: Record<string, PolicyRuleAction>;
  postgresVersion?: number;
  tableSizeHint?: TableSizeHint;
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

interface FileReport {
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

function parseConfig(text: string, source: string): ProjectConfig {
  const raw = parseJsonObject(text, source);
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
      const files = (override as { files?: unknown } | null)?.files;
      if (!Array.isArray(files) || files.length === 0 || files.some((item) => typeof item !== 'string')) {
        throw new Error(`${source}: overrides[${index}].files must be a non-empty array of glob strings.`);
      }
    }
  }
  if (raw.plugins !== undefined && (!Array.isArray(raw.plugins) || raw.plugins.some((item) => typeof item !== 'string'))) {
    throw new Error(`${source}: "plugins" must be an array of module paths.`);
  }
  return raw as ProjectConfig;
}

function mergeConfig(base: ProjectConfig, override: ProjectConfig): ProjectConfig {
  return {
    failOn: override.failOn ?? base.failOn,
    postgresVersion: override.postgresVersion ?? base.postgresVersion,
    tableSizeHint: override.tableSizeHint ?? base.tableSizeHint,
    rules: { ...(base.rules ?? {}), ...(override.rules ?? {}) },
    baseline: override.baseline ?? base.baseline,
    exclude: [...(base.exclude ?? []), ...(override.exclude ?? [])],
    overrides: [...(base.overrides ?? []), ...(override.overrides ?? [])],
    plugins: [...(base.plugins ?? []), ...(override.plugins ?? [])],
  };
}

/** Load a config file, following `extends` chains (relative to each file). */
async function loadConfig(
  path: string,
  read: (path: string) => Promise<string>,
  depth = 0,
): Promise<ProjectConfig> {
  if (depth > 5) throw new Error('Config "extends" chain is too deep (max 5).');
  const config = parseConfig(await read(path), path);
  if (!config.extends) return config;
  const base = await loadConfig(join(dirname(path), config.extends), read, depth + 1);
  return mergeConfig(base, config);
}

/** Effective policy for one file, after matching `overrides` in order. */
function policyForFile(base: PolicyConfig, overrides: PolicyOverride[] | undefined, file: string): PolicyConfig {
  let policy = base;
  for (const override of overrides ?? []) {
    if (!override.files.some((pattern) => matchPattern(file, pattern))) continue;
    policy = mergePolicy(policy, override);
  }
  return policy;
}

/** Load rule plugin modules. Each default export is a plugin or an array of them. */
async function loadPlugins(paths: string[]): Promise<RulePlugin[]> {
  const plugins: RulePlugin[] = [];
  for (const path of paths) {
    let module: { default?: unknown };
    try {
      module = (await import(pathToFileURL(resolve(path)).href)) as { default?: unknown };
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

function mergePolicy(base: PolicyConfig, override: PolicyConfig): PolicyConfig {
  return {
    ...base,
    ...override,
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

async function listSqlFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listSqlFiles(full)));
    else if (entry.isFile() && entry.name.endsWith('.sql')) files.push(full);
  }
  return files;
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

async function expandInputs(inputs: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const input of inputs) {
    if (input === '-') {
      files.push(input);
      continue;
    }
    let info;
    try {
      info = await fsStat(input);
    } catch {
      throw new Error(`Not found: ${input}`);
    }
    if (info.isDirectory()) files.push(...(await listSqlFiles(input)));
    else files.push(input);
  }
  return [...new Set(files)];
}

/** .sql files changed since a git ref (three-dot diff against the merge base). */
async function listChangedSql(ref: string): Promise<string[]> {
  const output = execFileSync('git', ['diff', '--name-only', '--diff-filter=AM', `${ref}...HEAD`, '--', '*.sql'], {
    encoding: 'utf8',
  });
  return output.split(/\r?\n/).filter(Boolean);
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
function githubAnnotations(report: AnalysisReport, file: string): string[] {
  const escapeData = (value: string) =>
    value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const escapeProperty = (value: string) => escapeData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
  const level = (severity: Severity) =>
    severity === 'critical' || severity === 'high' ? 'error' : severity === 'medium' ? 'warning' : 'notice';

  return report.findings.map((finding) => {
    const message = [
      finding.message,
      finding.lock ? `Lock: ${finding.lock.level} (${finding.lock.duration}).` : '',
      `Fix: ${finding.suggestion}`,
    ]
      .filter(Boolean)
      .join(' ');
    return `::${level(finding.severity)} file=${escapeProperty(file)},line=${finding.line},title=${escapeProperty(`${finding.ruleId}: ${finding.title}`)}::${escapeData(message)}`;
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
 * Replace each statement that has a generated rewrite with the safe SQL,
 * leaving everything else (comments, formatting, safe statements) untouched.
 */
export function applyRewrites(
  sql: string,
  report: AnalysisReport,
): { sql: string; applied: number; remaining: number } {
  const statements = parseSql(sql);
  const lines = sql.split(/\r?\n/);
  const rewrites = new Map<number, { line: number; endLine: number; text: string }>();

  for (const finding of report.findings) {
    if (!finding.rewrite) continue;
    const statement = statements.find((item) => item.index === finding.statementIndex);
    if (!statement || rewrites.has(statement.index)) continue;
    // First finding wins: the report is sorted by line, then severity.
    rewrites.set(statement.index, {
      line: statement.startLine,
      endLine: statement.endLine,
      text: finding.rewrite,
    });
  }

  for (const rewrite of [...rewrites.values()].sort((a, b) => b.line - a.line)) {
    lines.splice(rewrite.line - 1, rewrite.endLine - rewrite.line + 1, ...rewrite.text.split('\n'));
  }

  return {
    sql: lines.join('\n'),
    applied: rewrites.size,
    remaining: report.findings.filter((finding) => !finding.rewrite).length,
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

function printReports(results: FileReport[], format: Format, fix: boolean, io: CliIO): void {
  const single = results.length === 1;
  const first = results[0]!;

  if (format === 'json') {
    io.out(
      single
        ? JSON.stringify(first.report, null, 2)
        : JSON.stringify(
            { schemaVersion: 1, files: results.map(({ file, report }) => ({ file, report })) },
            null,
            2,
          ),
    );
    return;
  }

  if (format === 'markdown') {
    io.out(
      single
        ? formatMarkdown(first.report)
        : results
            .map(({ file, report }) => {
              const body = formatMarkdown(report).replace(/^# LockLint report\n+/, '');
              return `### \`${file}\`\n\n${body}`;
            })
            .join('\n'),
    );
    return;
  }

  if (format === 'sarif') {
    if (single) {
      io.out(formatSarif(first.report, first.file));
      return;
    }
    const runs = results.flatMap(
      ({ file, report }) => (JSON.parse(formatSarif(report, file)) as { runs: unknown[] }).runs,
    );
    io.out(
      JSON.stringify(
        {
          $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
          version: '2.1.0',
          runs,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (format === 'github') {
    if (single) {
      io.out(github(first.report, first.file));
      return;
    }
    const lines = results.flatMap(({ file, report }) => githubAnnotations(report, file));
    const failed = results.filter(({ report }) => !report.summary.passesPolicy).length;
    const total = results.reduce((sum, { report }) => sum + report.findings.length, 0);
    lines.push(
      `::notice title=LockLint::${failed ? `${failed} of ${results.length} files fail policy` : 'policy PASS'} · ${total} findings`,
    );
    io.out(lines.join('\n'));
    return;
  }

  if (format === 'junit') {
    io.out(junit(results));
    return;
  }

  if (format === 'html') {
    io.out(htmlReport(results));
    return;
  }

  io.out(
    results
      .map(({ file, report }) => (single ? pretty(report, fix) : `── ${file} ──\n${pretty(report, fix)}`))
      .join('\n\n'),
  );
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
    const formatIndex = argv.indexOf('--format');
    const rulesFormat = formatIndex === -1 ? 'text' : argv[formatIndex + 1];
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
        doctorConfig = doctorArgs[++i];
      } else if (arg.startsWith('--config=')) {
        doctorConfig = arg.slice('--config='.length);
      } else if (!arg.startsWith('-')) {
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

  for (let i = 0; i < args.length; ) {
    const arg = args[i]!;
    if (!arg.startsWith('-') || arg === '-') {
      inputs.push(arg);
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
      const { baseline: _ignored, ...override } = parseConfig(text, policyFile);
      config = { ...config, ...mergePolicy(config, override) };
    } catch (error) {
      io.err((error as Error).message);
      return 2;
    }
  }

  const policy: PolicyConfig = {
    ...config,
    rules: config.rules ? { ...config.rules } : undefined,
  };
  delete (policy as ProjectConfig).baseline;
  if (failOn) policy.failOn = failOn;
  if (pg) policy.postgresVersion = pg;
  if (size) policy.tableSizeHint = size;

  let files: string[];
  if (changedFrom) {
    let changed: string[];
    try {
      changed = await (io.listChangedSql ?? listChangedSql)(changedFrom);
    } catch (error) {
      io.err(`Could not list changed files: ${(error as Error).message}`);
      return 2;
    }
    const prefixes = inputs.map((input) => input.replace(/\\/g, '/').replace(/\/$/, ''));
    files = changed.filter((file) => {
      if (prefixes.length === 0) return true;
      const target = file.replace(/\\/g, '/');
      return prefixes.some((prefix) => target === prefix || target.startsWith(`${prefix}/`));
    });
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
    files = files.filter((file) => !excluded.some((pattern) => matchPattern(file, pattern)));
  }

  if (files.length === 0) {
    if (changedFrom) {
      io.out('No changed migration files.');
      return 0;
    }
    io.err('No .sql migration files found.');
    return 2;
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
  try {
    plugins = await loadPlugins([...(config.plugins ?? []), ...pluginPaths]);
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
    sources.set(file, sql);
    results.push({
      file,
      report: analyzeSql(sql, {
        policy: policyForFile(policy, config.overrides, file),
        includeInfo,
        suppress: writeBaselineFile || !baselinePath ? [] : suppressionsFor(baseline, file),
        plugins,
      }),
    });
  }

  if (fixOut) {
    if (results.length !== 1) {
      io.err('--fix-out needs exactly one migration file.');
      return 2;
    }
    const { file, report } = results[0]!;
    const fixed = applyRewrites(sources.get(file) ?? '', report);
    const header = `-- LockLint-safe migration generated from ${file}\n-- ${fixed.applied} rewrite${fixed.applied === 1 ? '' : 's'} applied · review before applying.\n\n`;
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
