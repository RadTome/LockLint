import { readFile as fsReadFile } from 'node:fs/promises';
import {
  analyzeSql,
  ENGINE_VERSION,
  formatMarkdown,
  formatSarif,
  RULES,
} from '@migrasafe/engine';
import type { AnalysisReport, AnalyzeOptions, PolicyConfig, Severity, TableSizeHint } from '@migrasafe/engine';

export interface CliIO {
  out: (text: string) => void;
  err: (text: string) => void;
  readFile?: (path: string) => Promise<string>;
}

export const CLI_VERSION = '0.1.0';

const HELP = `MigraSafe ${CLI_VERSION} - catch dangerous Postgres migrations before they lock production.

Usage:
  migrasafe check <file.sql> [options]
  migrasafe rules
  migrasafe --help

Check options:
  --format <pretty|json|markdown|sarif>  Output format (default: pretty)
  --fail-on <severity|never>             Lowest severity that fails (default: high)
  --pg <9-18>                           Postgres major version (default: 15)
  --size <small|medium|large|huge>       Table size hint (default: medium)
  --policy <file.json>                  Policy config (failOn, rules, postgresVersion)
  --no-info                             Hide informational findings
  --fix                                 Print suggested SQL rewrites
  --quiet                               Only print the summary line
  -h, --help                            Show help
  -v, --version                         Show version

Exit codes:
  0  passed policy        1  policy failure        2  usage or IO error

Examples:
  migrasafe check db/migrate/add_plan.sql
  migrasafe check migration.sql --format sarif > migrasafe.sarif
  migrasafe check migration.sql --fail-on critical --size large
`;

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];
const SIZES: TableSizeHint[] = ['small', 'medium', 'large', 'huge'];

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

function pretty(report: AnalysisReport, fix: boolean): string {
  const s = report.summary;
  const lines: string[] = [];
  lines.push(`MigraSafe ${report.engineVersion}  ·  score ${s.score}/100 (${s.grade})  ·  ${s.estimatedRisk} risk`);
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
 * CLI entry point. Pure enough to test: inject IO and a file reader.
 * Returns the process exit code.
 */
export async function main(argv: string[], io: CliIO): Promise<number> {
  const read = io.readFile ?? ((path: string) => fsReadFile(path, 'utf8'));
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
  if (argv[0] !== 'check') {
    io.err(`Unknown command: ${argv[0]}`);
    io.err('Run "migrasafe --help" for usage.');
    return 2;
  }

  const args = argv.slice(1);
  let file: string | undefined;
  type Format = 'pretty' | 'json' | 'markdown' | 'sarif';
  let format: Format = 'pretty';
  let failOn: Severity | 'never' | undefined;
  let pg: number | undefined;
  let size: TableSizeHint | undefined;
  let policyFile: string | undefined;
  let includeInfo = true;
  let fix = false;
  let quiet = false;

  for (let i = 0; i < args.length; ) {
    const arg = args[i]!;
    if (!arg.startsWith('-')) {
      if (file) {
        io.err('Only one migration file can be checked at a time.');
        return 2;
      }
      file = arg;
      i++;
      continue;
    }
    if (arg === '--no-info') {
      includeInfo = false;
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
      if (!['pretty', 'json', 'markdown', 'sarif'].includes(formatFlag.value)) {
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
    const policyFlag = parseFlagValue(args, i, '--policy');
    if (policyFlag) {
      policyFile = policyFlag.value;
      i = policyFlag.next;
      continue;
    }
    io.err(`Unknown option: ${arg}`);
    return 2;
  }

  if (!file) {
    io.err('Missing migration file. Usage: migrasafe check <file.sql>');
    return 2;
  }

  let sql: string;
  try {
    sql = await read(file);
  } catch {
    io.err(`Could not read ${file}.`);
    return 2;
  }

  let policy: PolicyConfig = {};
  if (policyFile) {
    try {
      const raw = JSON.parse(await read(policyFile)) as unknown;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an object');
      policy = raw as PolicyConfig;
    } catch {
      io.err(`Could not parse policy file ${policyFile}. Expected a JSON object.`);
      return 2;
    }
  }
  if (failOn) policy.failOn = failOn;
  if (pg) policy.postgresVersion = pg;
  if (size) policy.tableSizeHint = size;

  const options: AnalyzeOptions = { policy, includeInfo };
  const report = analyzeSql(sql, options);

  if (quiet) {
    io.out(
      `${report.summary.passesPolicy ? 'PASS' : 'FAIL'} · score ${report.summary.score}/100 · ${report.findings.length} findings`,
    );
  } else if (format === 'json') {
    io.out(JSON.stringify(report, null, 2));
  } else if (format === 'markdown') {
    io.out(formatMarkdown(report));
  } else if (format === 'sarif') {
    io.out(formatSarif(report));
  } else {
    io.out(pretty(report, fix));
  }

  return report.summary.passesPolicy ? 0 : 1;
}

export { HELP, ENGINE_VERSION };
