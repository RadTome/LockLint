import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile as fsReadFile, stat as fsStat, writeFile as fsWriteFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { analyzeSql } from '@locklint/engine';
import type { AnalysisReport, PolicyConfig, RulePlugin, Severity, TableSizeHint } from '@locklint/engine';
import { parseBaseline, suppressionsFor } from './baseline.js';
import type { BaselineFile } from './baseline.js';
import { hasGlobChars, matchPattern } from './glob.js';
import {
  detectUnsupportedEncoding,
  expandInputs,
  filterChangedByInputs,
  FORMATS,
  formatEmpty,
  formatReports,
  githubAnnotations,
  guardPluginFindings,
  listChangedSql,
  loadConfig,
  loadPlugins,
  mergeConfig,
  mergePolicy,
  SEVERITIES,
  SIZES,
  sqlSizeLimitError,
} from './run.js';
import type { FileReport, Format, ProjectConfig } from './run.js';

export const COMMENT_MARKER = '<!-- locklint-report -->';
export const COMMENT_FOOTER =
  '\n\n---\n_Checked by [LockLint](https://github.com/RadToMe/LockLint) · [Playground](https://radtome.github.io/LockLint/analyzer) · [Rules](https://radtome.github.io/LockLint/rules)_';
const DEFAULT_PATH = 'db/migrate/**/*.sql';
const MAX_COMMENT_CHARS = 60_000;
const MAX_SUMMARY_CHARS = 900_000;

export interface ActionIO {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  out?: (text: string) => void;
  err?: (text: string) => void;
  readFile?: (path: string) => Promise<string>;
  writeFile?: (path: string, text: string) => Promise<void>;
  appendFile?: (path: string, text: string) => Promise<void>;
  mkdir?: (path: string, options?: { recursive?: boolean }) => Promise<string | undefined>;
  listChangedSql?: (ref: string, cwd?: string) => Promise<string[]>;
  fetch?: typeof globalThis.fetch;
}

export interface ActionResult {
  exitCode: number;
  outputs: Record<string, string>;
}

function escapeCommandData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function workflowCommand(level: 'error' | 'warning' | 'notice', message: string): string {
  return `::${level} title=LockLint::${escapeCommandData(message)}`;
}

/** Read a GitHub Action input (supports both GitHub's hyphenated INPUT_FAIL-ON and underscored INPUT_FAIL_ON). */
export function getInput(env: NodeJS.ProcessEnv, name: string): string {
  const hyphenKey = `INPUT_${name.toUpperCase()}`;
  const underscoreKey = `INPUT_${name.replace(/-/g, '_').toUpperCase()}`;
  const raw = env[hyphenKey] ?? env[underscoreKey] ?? '';
  return raw.trim();
}

export function parseBoolInput(env: NodeJS.ProcessEnv, name: string, defaultValue: boolean): boolean {
  const raw = getInput(env, name).toLowerCase();
  if (!raw) return defaultValue;
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  throw new Error(`Invalid boolean for input "${name}": "${raw}". Use true or false.`);
}

/** Split newline- or comma-separated path/plugin lists without mangling paths that exist literally. */
export async function parseListInput(raw: string, baseDir: string): Promise<string[]> {
  if (!raw.trim()) return [];
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const items: string[] = [];
  for (const line of lines) {
    if (!line.includes(',')) {
      items.push(line);
      continue;
    }
    try {
      await fsStat(resolve(baseDir, line));
      items.push(line);
    } catch {
      for (const part of line.split(',')) {
        const trimmed = part.trim();
        if (trimmed) items.push(trimmed);
      }
    }
  }
  return items;
}

/**
 * Truncate Markdown safely at a line boundary and close any open fenced code block
 * so GitHub PR comments never render broken code fences.
 */
export function truncateMarkdown(markdown: string, maxChars: number): string {
  if (markdown.length <= maxChars) return markdown;
  const suffix = '\n\n_Report truncated._';
  const budget = Math.max(0, maxChars - suffix.length - 10);
  let cut = markdown.slice(0, budget);
  const lastNewline = cut.lastIndexOf('\n');
  if (lastNewline > budget * 0.5) cut = cut.slice(0, lastNewline);

  let openFence = false;
  for (const line of cut.split('\n')) {
    if (/^\s*```/.test(line)) openFence = !openFence;
  }
  if (openFence) cut += '\n```';
  return `${cut}${suffix}`;
}

/** Format key/value pairs for GITHUB_OUTPUT using heredoc delimiters when values contain newlines. */
export function formatGithubOutputs(outputs: Record<string, string>): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(outputs)) {
    if (value.includes('\n') || value.includes('\r')) {
      const delimiter = `LOCKLINT_EOF_${randomBytes(8).toString('hex')}`;
      lines.push(`${key}<<${delimiter}\n${value}\n${delimiter}`);
    } else {
      lines.push(`${key}=${value}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

interface EventPayload {
  before?: string;
  pull_request?: {
    number?: number;
    base?: { sha?: string; ref?: string };
  };
}

async function readEventPayload(
  env: NodeJS.ProcessEnv,
  read: (path: string) => Promise<string>,
): Promise<EventPayload | null> {
  const eventPath = env.GITHUB_EVENT_PATH;
  if (!eventPath) return null;
  try {
    return JSON.parse(await read(eventPath)) as EventPayload;
  } catch {
    return null;
  }
}

function parseNextLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(',')) {
    const match = /<([^>]+)>;\s*rel="next"/.exec(part);
    if (match?.[1]) return match[1];
  }
  return null;
}

interface GithubComment {
  id: number;
  body?: string;
}

async function upsertPrComment(options: {
  apiUrl: string;
  repository: string;
  prNumber: number;
  token: string;
  body: string;
  updateOnlyIfExisting: boolean;
  fetchImpl: typeof globalThis.fetch;
  out: (text: string) => void;
}): Promise<void> {
  const { apiUrl, repository, prNumber, token, body, updateOnlyIfExisting, fetchImpl, out } = options;
  const base = apiUrl.replace(/\/$/, '');
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'locklint-action',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  let nextUrl: string | null = `${base}/repos/${repository}/issues/${prNumber}/comments?per_page=100`;
  let existingId: number | undefined;
  let pages = 0;

  while (nextUrl && pages < 20) {
    pages++;
    const response = await fetchImpl(nextUrl, { headers });
    if (!response.ok) {
      if (response.status === 403) {
        out(
          workflowCommand(
            'warning',
            'Could not list PR comments (HTTP 403). Grant "pull-requests: write" or disable comment on fork PRs.',
          ),
        );
        return;
      }
      out(workflowCommand('warning', `Could not list PR comments (HTTP ${response.status}).`));
      return;
    }
    const comments = (await response.json()) as GithubComment[];
    const match = comments.find((comment) => comment.body?.includes(COMMENT_MARKER));
    if (match) {
      existingId = match.id;
      break;
    }
    nextUrl = parseNextLink(response.headers.get('link'));
  }

  if (existingId === undefined && updateOnlyIfExisting) return;

  const targetUrl =
    existingId !== undefined
      ? `${base}/repos/${repository}/issues/comments/${existingId}`
      : `${base}/repos/${repository}/issues/${prNumber}/comments`;
  const method = existingId !== undefined ? 'PATCH' : 'POST';

  const writeResponse = await fetchImpl(targetUrl, {
    method,
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });

  if (!writeResponse.ok) {
    if (writeResponse.status === 403) {
      out(
        workflowCommand(
          'warning',
          'Could not post PR comment (HTTP 403). Add "pull-requests: write" permission, or skip comments on read-only fork PRs.',
        ),
      );
      return;
    }
    const detail = (await writeResponse.text().catch(() => '')).slice(0, 200);
    out(workflowCommand('warning', `Could not post PR comment (HTTP ${writeResponse.status})${detail ? `: ${detail}` : ''}.`));
  }
}

function toRepoRelative(absPath: string, workspaceRoot: string, workDir: string): string {
  const fromRoot = relative(workspaceRoot, absPath).replace(/\\/g, '/');
  if (fromRoot && !fromRoot.startsWith('..') && !isAbsolute(fromRoot)) return fromRoot;
  return relative(workDir, absPath).replace(/\\/g, '/').replace(/^\.\//, '');
}

async function resolveChangedWithFallback(
  ref: string,
  fallbackRef: string | undefined,
  workDir: string,
  listChanged: (ref: string, cwd?: string) => Promise<string[]>,
): Promise<string[]> {
  try {
    return await listChanged(ref, workDir);
  } catch (primaryError) {
    if (fallbackRef && fallbackRef !== ref) {
      try {
        return await listChanged(fallbackRef, workDir);
      } catch {
        // Fall through and surface the primary error.
      }
    }
    throw primaryError;
  }
}

/**
 * Execute the LockLint GitHub Action.
 *
 * Pure enough to test end-to-end: pass `io` overrides for env, fs, git, and fetch.
 */
export async function runAction(io: ActionIO = {}): Promise<ActionResult> {
  const env = io.env ?? process.env;
  const out = io.out ?? ((text: string) => console.log(text));
  const read = io.readFile ?? ((path: string) => fsReadFile(path, 'utf8'));
  const write = io.writeFile ?? ((path: string, text: string) => fsWriteFile(path, text, 'utf8'));
  const append = io.appendFile ?? ((path: string, text: string) => appendFile(path, text, 'utf8'));
  const makeDir = io.mkdir ?? ((path: string, options?: { recursive?: boolean }) => mkdir(path, options));
  const listChanged = io.listChangedSql ?? listChangedSql;
  const fetchImpl = io.fetch ?? globalThis.fetch;

  const tryRead = async (path: string): Promise<string | null> => {
    try {
      return await read(path);
    } catch {
      return null;
    }
  };

  const emitOutputs = async (outputs: Record<string, string>): Promise<void> => {
    const outputFile = env.GITHUB_OUTPUT;
    if (outputFile) await append(outputFile, formatGithubOutputs(outputs));
  };

  const failUsage = async (message: string): Promise<ActionResult> => {
    out(workflowCommand('error', message));
    const outputs = {
      'exit-code': '2',
      report: '',
      passed: 'false',
      score: '0',
      findings: '0',
      'files-checked': '0',
    };
    try {
      await emitOutputs(outputs);
    } catch {
      // The output file itself is unwritable; the exit code still reports the failure.
    }
    return { exitCode: 2, outputs };
  };

  let noConfig: boolean;
  let annotations: boolean;
  let summary: boolean;
  let comment: boolean;
  let noInfo: boolean;
  let fix: boolean;
  let failOnEmpty: boolean;
  try {
    noConfig = parseBoolInput(env, 'no-config', false);
    annotations = parseBoolInput(env, 'annotations', true);
    summary = parseBoolInput(env, 'summary', true);
    comment = parseBoolInput(env, 'comment', false);
    noInfo = parseBoolInput(env, 'no-info', false);
    fix = parseBoolInput(env, 'fix', false);
    failOnEmpty = parseBoolInput(env, 'fail-on-empty', false);
  } catch (error) {
    return failUsage((error as Error).message);
  }

  const rawPath = getInput(env, 'path');
  const rawFailOn = getInput(env, 'fail-on');
  const rawPg = getInput(env, 'postgres-version');
  const rawSize = getInput(env, 'table-size');
  const rawConfig = getInput(env, 'config');
  const rawPolicy = getInput(env, 'policy');
  const rawBaseline = getInput(env, 'baseline');
  const rawPlugins = getInput(env, 'plugins');
  const rawChangedFrom = getInput(env, 'changed-from');
  const rawFormat = getInput(env, 'format') || 'pretty';
  const rawOutput = getInput(env, 'output');
  const rawWorkDir = getInput(env, 'working-directory');
  const token = getInput(env, 'github-token') || env.GITHUB_TOKEN || '';

  if (!FORMATS.includes(rawFormat as Format)) {
    return failUsage(`Invalid format "${rawFormat}". Use one of: ${FORMATS.join(', ')}.`);
  }
  const format = rawFormat as Format;

  let failOn: Severity | 'never' | undefined;
  if (rawFailOn) {
    if (rawFailOn !== 'never' && !SEVERITIES.includes(rawFailOn as Severity)) {
      return failUsage(`Invalid fail-on severity "${rawFailOn}". Use one of: ${[...SEVERITIES, 'never'].join(', ')}.`);
    }
    failOn = rawFailOn as Severity | 'never';
  }

  let pg: number | undefined;
  if (rawPg) {
    const parsed = Number(rawPg);
    if (!Number.isInteger(parsed) || parsed < 9 || parsed > 18) {
      return failUsage(`Invalid postgres-version "${rawPg}". Must be an integer between 9 and 18.`);
    }
    pg = parsed;
  }

  let size: TableSizeHint | undefined;
  if (rawSize) {
    if (!SIZES.includes(rawSize as TableSizeHint)) {
      return failUsage(`Invalid table-size "${rawSize}". Use one of: ${SIZES.join(', ')}.`);
    }
    size = rawSize as TableSizeHint;
  }

  const workspaceRoot = resolve(env.GITHUB_WORKSPACE || io.cwd || process.cwd());
  const workDir = rawWorkDir ? resolve(workspaceRoot, rawWorkDir) : workspaceRoot;
  try {
    const info = await fsStat(workDir);
    if (!info.isDirectory()) return failUsage(`working-directory is not a directory: ${rawWorkDir}`);
  } catch {
    return failUsage(`working-directory not found: ${rawWorkDir}`);
  }

  // Project config: explicit `config` input, or `.locklint.json` in working-directory.
  let config: ProjectConfig = {};
  if (!noConfig) {
    const configPath = rawConfig ? resolve(workDir, rawConfig) : resolve(workDir, '.locklint.json');
    const text = await tryRead(configPath);
    if (text === null) {
      if (rawConfig) return failUsage(`Could not read config file: ${rawConfig}`);
    } else {
      try {
        config = await loadConfig(configPath, read);
      } catch (error) {
        return failUsage((error as Error).message);
      }
    }
  }

  if (rawPolicy) {
    let policyPath = resolve(workDir, rawPolicy);
    let text = await tryRead(policyPath);
    if (text === null && workDir !== workspaceRoot) {
      policyPath = resolve(workspaceRoot, rawPolicy);
      text = await tryRead(policyPath);
    }
    if (text === null) return failUsage(`Could not read policy file: ${rawPolicy}`);
    try {
      const { baseline: _ignored, ...override } = await loadConfig(policyPath, read);
      config = mergeConfig(config, override);
    } catch (error) {
      return failUsage((error as Error).message);
    }
  }

  const basePolicy: PolicyConfig = {
    failOn: config.failOn,
    postgresVersion: config.postgresVersion,
    tableSizeHint: config.tableSizeHint,
    rules: config.rules ? { ...config.rules } : undefined,
  };
  if (failOn) basePolicy.failOn = failOn;
  if (pg) basePolicy.postgresVersion = pg;
  if (size) basePolicy.tableSizeHint = size;

  const eventPayload = await readEventPayload(env, read);

  // Resolve `changed-from` (supporting `auto` for PRs and pushes).
  let effectiveChangedFrom: string | undefined;
  let fallbackChangedFrom: string | undefined;
  if (rawChangedFrom) {
    if (rawChangedFrom.toLowerCase() === 'auto') {
      const prBaseSha = eventPayload?.pull_request?.base?.sha;
      const prBaseRef = eventPayload?.pull_request?.base?.ref || env.GITHUB_BASE_REF;
      const pushBefore = eventPayload?.before;
      if (prBaseSha) {
        effectiveChangedFrom = prBaseSha;
        if (prBaseRef) fallbackChangedFrom = `origin/${prBaseRef}`;
      } else if (prBaseRef) {
        effectiveChangedFrom = `origin/${prBaseRef}`;
      } else if (pushBefore && !/^0+$/.test(pushBefore)) {
        effectiveChangedFrom = pushBefore;
      } else {
        out(workflowCommand('notice', 'changed-from=auto found no base commit for this event; checking path directly.'));
      }
    } else {
      effectiveChangedFrom = rawChangedFrom;
    }
  }

  const parsedPaths = await parseListInput(rawPath, workDir);
  const targetInputs = parsedPaths.length > 0 ? parsedPaths : effectiveChangedFrom ? [] : [DEFAULT_PATH];

  let matchedLocalFiles: string[];
  if (effectiveChangedFrom) {
    let changed: string[];
    try {
      changed = await resolveChangedWithFallback(effectiveChangedFrom, fallbackChangedFrom, workDir, listChanged);
    } catch (error) {
      return failUsage(`Could not list changed files: ${(error as Error).message}`);
    }
    matchedLocalFiles = filterChangedByInputs(changed, targetInputs, workDir);
  } else {
    try {
      const hasOnlyGlobs = targetInputs.every((item) => hasGlobChars(item));
      if (hasOnlyGlobs) {
        matchedLocalFiles = await expandInputs(targetInputs, workDir);
      } else {
        // For literal directories/files, allow missing default path to be handled as empty rather than hard-crashing
        // when the user left `path` unset; error if an explicit literal path does not exist.
        const collected: string[] = [];
        for (const item of targetInputs) {
          try {
            collected.push(...(await expandInputs([item], workDir)));
          } catch (error) {
            if (!rawPath) continue;
            return failUsage((error as Error).message);
          }
        }
        matchedLocalFiles = [...new Set(collected)];
      }
    } catch (error) {
      return failUsage((error as Error).message);
    }
  }

  // Apply config `exclude` against both workDir-relative and repo-relative paths.
  const excluded = config.exclude ?? [];
  const candidates = matchedLocalFiles
    .map((localFile) => {
      const absPath = resolve(workDir, localFile);
      const localRel = relative(workDir, absPath).replace(/\\/g, '/');
      const repoRel = toRepoRelative(absPath, workspaceRoot, workDir);
      return { absPath, localRel, repoRel };
    })
    .filter(({ localRel, repoRel }) => {
      if (excluded.length === 0) return true;
      return !excluded.some((pattern) => matchPattern(localRel, pattern) || matchPattern(repoRel, pattern));
    });

  const prNumber = eventPayload?.pull_request?.number;
  const repository = env.GITHUB_REPOSITORY ?? '';
  const apiUrl = env.GITHUB_API_URL || 'https://api.github.com';

  const writeReportFile = async (content: string): Promise<string> => {
    if (!rawOutput) return '';
    const resolvedOut = resolve(workspaceRoot, rawOutput);
    await makeDir(dirname(resolvedOut), { recursive: true });
    await write(resolvedOut, content.endsWith('\n') ? content : `${content}\n`);
    return resolvedOut;
  };

  const safeUpsertComment = async (body: string, updateOnlyIfExisting: boolean): Promise<void> => {
    if (!prNumber || !repository) {
      if (!updateOnlyIfExisting) {
        out(workflowCommand('notice', 'Skipping PR comment: current event has no pull_request context.'));
      }
      return;
    }
    if (!token) {
      out(workflowCommand('warning', 'Cannot post PR comment: github-token is empty.'));
      return;
    }
    try {
      await upsertPrComment({
        apiUrl,
        repository,
        prNumber,
        token,
        body,
        updateOnlyIfExisting,
        fetchImpl,
        out,
      });
    } catch (error) {
      out(workflowCommand('warning', `Could not post PR comment: ${(error as Error).message}`));
    }
  };

  if (candidates.length === 0) {
    const emptyMsg = effectiveChangedFrom
      ? `No changed .sql migration files matched since '${effectiveChangedFrom}'.`
      : `No files matched '${rawPath || DEFAULT_PATH}'.`;
    const exitCode = failOnEmpty ? 1 : 0;
    const level = failOnEmpty ? 'error' : effectiveChangedFrom ? 'notice' : 'warning';
    out(annotations || failOnEmpty ? workflowCommand(level, emptyMsg) : emptyMsg);

    const emptyMarkdown = `# LockLint report\n\n${emptyMsg}\n`;
    let writtenReport: string;
    try {
      writtenReport = await writeReportFile(formatEmpty(format, emptyMsg));
      if (summary && env.GITHUB_STEP_SUMMARY) {
        await append(env.GITHUB_STEP_SUMMARY, `${emptyMarkdown}\n`);
      }
    } catch (error) {
      return failUsage(`Could not write report output: ${(error as Error).message}`);
    }
    if (comment) {
      await safeUpsertComment(`${COMMENT_MARKER}\n${emptyMarkdown}`, true);
    }

    const outputs = {
      'exit-code': String(exitCode),
      report: writtenReport,
      passed: exitCode === 0 ? 'true' : 'false',
      // Keep score consistent with the exit code: a fail-on-empty run is not a 100.
      score: exitCode === 0 ? '100' : '0',
      findings: '0',
      'files-checked': '0',
    };
    try {
      await emitOutputs(outputs);
    } catch (error) {
      return failUsage(`Could not write action outputs: ${(error as Error).message}`);
    }
    return { exitCode, outputs };
  }

  // Baseline
  const baselineSetting = rawBaseline || config.baseline;
  let baseline: BaselineFile = { version: 1, files: {} };
  if (baselineSetting) {
    let baselinePath = resolve(workDir, baselineSetting);
    let text = await tryRead(baselinePath);
    if (text === null && workDir !== workspaceRoot) {
      baselinePath = resolve(workspaceRoot, baselineSetting);
      text = await tryRead(baselinePath);
    }
    if (text === null) {
      return failUsage(`Could not read baseline file: ${baselineSetting}`);
    }
    try {
      baseline = parseBaseline(text);
    } catch (error) {
      return failUsage(`${baselineSetting}: ${(error as Error).message}`);
    }
  }

  // Plugins
  const inputPlugins = await parseListInput(rawPlugins, workDir);
  let plugins: RulePlugin[];
  let pluginIssues: string[];
  try {
    plugins = await loadPlugins([...(config.plugins ?? []), ...inputPlugins], workDir);
    const guarded = guardPluginFindings(plugins);
    plugins = guarded.plugins;
    pluginIssues = guarded.issues;
  } catch (error) {
    return failUsage((error as Error).message);
  }

  // Single-pass analysis across every matched migration file.
  const results: FileReport[] = [];
  for (const { absPath, localRel, repoRel } of candidates) {
    let sql: string;
    try {
      sql = await read(absPath);
    } catch {
      return failUsage(`Could not read ${repoRel}.`);
    }
    const encodingIssue = detectUnsupportedEncoding(sql);
    if (encodingIssue) {
      return failUsage(`${repoRel}: ${encodingIssue}. Re-save the migration as UTF-8.`);
    }
    const sizeIssue = sqlSizeLimitError(repoRel, sql);
    if (sizeIssue) {
      return failUsage(sizeIssue);
    }
    let filePolicy = basePolicy;
    for (const override of config.overrides ?? []) {
      if (
        override.files.some(
          (pattern) => matchPattern(localRel, pattern) || (localRel !== repoRel && matchPattern(repoRel, pattern)),
        )
      ) {
        filePolicy = mergePolicy(filePolicy, override);
      }
    }
    const suppress = baselineSetting
      ? [...suppressionsFor(baseline, localRel), ...(localRel !== repoRel ? suppressionsFor(baseline, repoRel) : [])]
      : [];
    let report: AnalysisReport;
    try {
      report = analyzeSql(sql, {
        policy: filePolicy,
        includeInfo: !noInfo,
        suppress,
        plugins,
      });
    } catch (error) {
      return failUsage(`Could not analyze ${repoRel}: ${(error as Error).message}`);
    }
    if (pluginIssues.length > 0) {
      return failUsage(pluginIssues[0]!);
    }
    results.push({ file: repoRel, report });
  }

  const totalFindings = results.reduce((sum, { report }) => sum + report.findings.length, 0);
  const worstScore = Math.min(...results.map(({ report }) => report.summary.score));
  const passed = results.every(({ report }) => report.summary.passesPolicy);
  const exitCode = passed ? 0 : 1;

  // Primary formatted report output.
  const formatted = formatReports(results, format, fix);
  let writtenReport: string;
  try {
    writtenReport = await writeReportFile(formatted);
  } catch (error) {
    return failUsage(`Could not write report output: ${(error as Error).message}`);
  }
  if (!rawOutput || format !== 'sarif') {
    out(formatted);
  } else {
    out(
      `LockLint: checked ${results.length} file${results.length === 1 ? '' : 's'} · ${totalFindings} finding${totalFindings === 1 ? '' : 's'} · worst score ${worstScore}/100 · policy ${passed ? 'PASS' : 'FAIL'} · wrote ${writtenReport}`,
    );
  }

  // Emit inline GitHub annotations unless `format: github` already emitted them.
  if (annotations && format !== 'github') {
    const lines = results.flatMap(({ file, report }) => githubAnnotations(report, file));
    if (lines.length > 0) out(lines.join('\n'));
  }

  // Markdown report shared by Job Summary and PR comment.
  const markdownReport =
    format === 'markdown' ? formatted : formatReports(results, 'markdown', fix);

  if (summary && env.GITHUB_STEP_SUMMARY) {
    try {
      await append(env.GITHUB_STEP_SUMMARY, `${truncateMarkdown(markdownReport, MAX_SUMMARY_CHARS)}\n`);
    } catch (error) {
      return failUsage(`Could not write job summary: ${(error as Error).message}`);
    }
  }

  if (comment) {
    const truncatedBody = truncateMarkdown(
      `${COMMENT_MARKER}\n${markdownReport}`,
      MAX_COMMENT_CHARS - COMMENT_FOOTER.length,
    );
    await safeUpsertComment(`${truncatedBody}${COMMENT_FOOTER}`, false);
  }

  const outputs = {
    'exit-code': String(exitCode),
    report: writtenReport,
    passed: passed ? 'true' : 'false',
    score: String(worstScore),
    findings: String(totalFindings),
    'files-checked': String(results.length),
  };
  try {
    await emitOutputs(outputs);
  } catch (error) {
    return failUsage(`Could not write action outputs: ${(error as Error).message}`);
  }

  return { exitCode, outputs };
}
