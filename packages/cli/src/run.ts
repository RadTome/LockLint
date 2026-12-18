import { readFile as fsReadFile, readdir, stat as fsStat, writeFile as fsWriteFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  analyzeSql,
  ENGINE_VERSION,
  formatMarkdown,
  formatSarif,
  RULES,
} from '@locklint/engine';
import type { AnalysisReport, PolicyConfig, Severity, TableSizeHint } from '@locklint/engine';
import { parseBaseline, serializeBaseline, suppressionsFor, withFileEntries } from './baseline.js';
import type { BaselineFile } from './baseline.js';

export interface CliIO {
  out: (text: string) => void;
  err: (text: string) => void;
  readFile?: (path: string) => Promise<string>;
  writeFile?: (path: string, text: string) => Promise<void>;
  /** Read a migration from stdin (file "-"). */
  readStdin?: () => Promise<string>;
}

export const CLI_VERSION = '0.1.0';

const HELP = `LockLint ${CLI_VERSION} - catch dangerous Postgres migrations before they lock production.

Usage:
  locklint check <file.sql | directory | -> [...] [options]
  locklint explain <RULE_ID>
  locklint init [directory] [--force]
  locklint rules
  locklint --help

Check options:
  --format <pretty|json|markdown|sarif|github>  Output format (default: pretty)
  --fail-on <severity|never>             Lowest severity that fails (default: high)
  --pg <9-18>                           Postgres major version (default: 15)
  --size <small|medium|large|huge>       Table size hint (default: medium)
  --config <file.json>                  Project config (default: .locklint.json if present)
  --no-config                           Ignore .locklint.json
  --policy <file.json>                  Policy overrides on top of the config
  --baseline <file.json>                Suppress findings recorded in a baseline
  --write-baseline <file.json>           Record current findings and exit 0
  --no-info                             Hide informational findings
  --fix                                 Print suggested SQL rewrites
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
const FORMATS = ['pretty', 'json', 'markdown', 'sarif', 'github'] as const;
type Format = (typeof FORMATS)[number];

/** Policy plus CLI-only project settings, as stored in .locklint.json. */
export interface ProjectConfig extends PolicyConfig {
  /** Default baseline path for `check`. */
  baseline?: string;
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
  return raw as ProjectConfig;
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
  let quiet = false;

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

  if (inputs.length === 0) {
    io.err('Missing migration file. Usage: locklint check <file.sql | directory> [...]');
    return 2;
  }

  let files: string[];
  try {
    files = await expandInputs(inputs);
  } catch (error) {
    io.err((error as Error).message);
    return 2;
  }
  if (files.length === 0) {
    io.err('No .sql migration files found.');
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
        config = parseConfig(text, path);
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

  const results: FileReport[] = [];
  for (const file of files) {
    let sql: string;
    try {
      sql = file === '-' ? await (io.readStdin ?? readStdinText)() : await read(file);
    } catch {
      io.err(`Could not read ${file === '-' ? 'stdin' : file}.`);
      return 2;
    }
    results.push({
      file,
      report: analyzeSql(sql, {
        policy,
        includeInfo,
        suppress: writeBaselineFile || !baselinePath ? [] : suppressionsFor(baseline, file),
      }),
    });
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
