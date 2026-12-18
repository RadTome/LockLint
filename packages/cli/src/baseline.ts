import type { Finding, Suppression } from '@locklint/engine';

/**
 * Baseline files let a project adopt LockLint without fixing every existing
 * finding first: acknowledged findings are recorded per file and suppressed on
 * later runs. Entries are keyed by rule id and line, so regenerating the
 * baseline after an edit is expected.
 */

export interface BaselineEntry {
  ruleId: string;
  line: number;
}

export interface BaselineFile {
  version: 1;
  /** File path (forward slashes) to the findings acknowledged in it. */
  files: Record<string, BaselineEntry[]>;
}

export function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

function fail(message: string): never {
  throw new Error(message);
}

export function parseBaseline(text: string): BaselineFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail('Baseline is not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('Baseline must be a JSON object.');
  const data = raw as { version?: unknown; files?: unknown };
  if (data.version !== 1) fail('Unsupported baseline version (expected 1).');
  if (!data.files || typeof data.files !== 'object' || Array.isArray(data.files)) {
    fail('Baseline "files" must be an object mapping paths to entries.');
  }

  const files: Record<string, BaselineEntry[]> = {};
  for (const [file, entries] of Object.entries(data.files as Record<string, unknown>)) {
    if (!Array.isArray(entries)) fail(`Baseline entries for ${file} must be an array.`);
    files[normalizePath(file)] = entries.map((entry) => {
      const { ruleId, line } = (entry ?? {}) as { ruleId?: unknown; line?: unknown };
      if (typeof ruleId !== 'string' || !Number.isInteger(line)) {
        fail(`Baseline entry for ${file} must have a string "ruleId" and an integer "line".`);
      }
      return { ruleId, line: line as number };
    });
  }
  return { version: 1, files };
}

export function serializeBaseline(baseline: BaselineFile): string {
  const files: Record<string, BaselineEntry[]> = {};
  for (const key of Object.keys(baseline.files).sort()) files[key] = baseline.files[key]!;
  return `${JSON.stringify({ version: 1, files }, null, 2)}\n`;
}

/** Suppressions to pass into the engine for one file. */
export function suppressionsFor(baseline: BaselineFile, file: string): Suppression[] {
  return (baseline.files[normalizePath(file)] ?? []).map(({ ruleId, line }) => ({ ruleId, line }));
}

/** Replace one file's entries with the current findings (deduplicated). */
export function withFileEntries(baseline: BaselineFile, file: string, findings: Finding[]): BaselineFile {
  const unique = new Map<string, BaselineEntry>();
  for (const { ruleId, line } of findings) unique.set(`${ruleId}:${line}`, { ruleId, line });
  const entries = [...unique.values()].sort((a, b) => a.line - b.line || a.ruleId.localeCompare(b.ruleId));

  const files = { ...baseline.files };
  const key = normalizePath(file);
  if (entries.length === 0) delete files[key];
  else files[key] = entries;
  return { version: 1, files };
}
