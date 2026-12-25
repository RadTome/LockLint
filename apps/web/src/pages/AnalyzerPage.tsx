import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { Severity, TableSizeHint } from '@locklint/engine';
import { analyzeSql, formatMarkdown, formatSarif } from '@locklint/engine';
import { CodeBlock } from '../components/CodeBlock';
import { FindingCard } from '../components/FindingCard';
import { ArrowRight, FileCode, Lock, ShieldCheck } from '../components/Icons';
import { ScoreGauge } from '../components/ScoreGauge';
import { SeverityBadge } from '../components/SeverityBadge';
import { SqlEditor } from '../components/SqlEditor';
import { copyText } from '../lib/clipboard';
import { downloadText } from '../lib/download';
import { fitsSqlLimit, MAX_SQL_KB, MAX_SQL_SIZE, sqlByteLength } from '../lib/limits';
import { SAMPLES } from '../lib/samples';
import { decodeState, DEFAULT_STATE, encodeState } from '../lib/share';
import type { AnalyzerState } from '../lib/share';
import { useMeta } from '../lib/useMeta';

type OutputTab = 'findings' | 'fixes' | 'markdown' | 'json' | 'sarif';
type SeverityFilter = Severity | 'all';

// Matches the CLI, Action and JSON schema: Postgres 9-18.
const PG_VERSIONS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const SIZES: TableSizeHint[] = ['small', 'medium', 'large', 'huge'];
const FAIL_ONS = ['critical', 'high', 'medium', 'low', 'info', 'never'] as const;
const SEVERITY_FILTERS: SeverityFilter[] = ['all', 'critical', 'high', 'medium', 'low', 'info'];
const OUTPUT_TABS: OutputTab[] = ['findings', 'fixes', 'markdown', 'json', 'sarif'];
const CI_PATH_PRESETS = [
  { id: 'default', label: 'SQL / Rails', path: 'db/migrate/**/*.sql' },
  { id: 'prisma', label: 'Prisma', path: 'prisma/migrations/**/*.sql' },
  { id: 'drizzle', label: 'Drizzle', path: 'drizzle/**/*.sql' },
  { id: 'supabase', label: 'Supabase', path: 'supabase/migrations/**/*.sql' },
] as const;
type CiPresetId = (typeof CI_PATH_PRESETS)[number]['id'];
const INVALID_SHARE_MESSAGE =
  `This share link is invalid or its migration is over the ${MAX_SQL_KB} KB limit. Paste your SQL or pick a sample instead.`;

function readHash(hash: string): { state: AnalyzerState | null; error: string | null } {
  if (!hash.startsWith('#s=')) return { state: null, error: null };
  const decoded = decodeState(hash.slice(3));
  if (!decoded) return { state: null, error: INVALID_SHARE_MESSAGE };
  return { state: decoded, error: null };
}

export function AnalyzerPage() {
  useMeta(
    'Migration Analyzer — LockLint',
    'Paste a Postgres migration and get lock-aware findings, a risk score, safe rewrites, and JSON/Markdown/SARIF reports. Runs entirely in your browser.',
  );
  const location = useLocation();
  const [initialHash] = useState(() => readHash(location.hash));
  const [state, setState] = useState<AnalyzerState>(
    () =>
      initialHash.state ??
      (initialHash.error ? { ...DEFAULT_STATE } : { ...DEFAULT_STATE, sql: SAMPLES[0]!.sql }),
  );
  const [tab, setTab] = useState<OutputTab>('findings');
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('all');
  const [activeSample, setActiveSample] = useState<string | null>(
    initialHash.state || initialHash.error ? null : (SAMPLES[0]?.id ?? null),
  );
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [ciPreset, setCiPreset] = useState<CiPresetId>('default');
  const [copiedWorkflow, setCopiedWorkflow] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [inputError, setInputError] = useState<string | null>(initialHash.error);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Partial<Record<OutputTab, HTMLButtonElement | null>>>({});

  async function loadFile(file: File): Promise<void> {
    if (file.size > MAX_SQL_SIZE) {
      setInputError(`${file.name} is larger than the ${MAX_SQL_KB} KB limit.`);
      return;
    }
    setInputError(null);
    setActiveSample(null);
    setShareUrl(null);
    update({ sql: await file.text() });
  }

  useEffect(() => {
    if (!location.hash.startsWith('#s=')) return;
    const decoded = decodeState(location.hash.slice(3));
    if (decoded) {
      setState(decoded);
      setInputError(null);
    } else {
      setInputError(INVALID_SHARE_MESSAGE);
    }
  }, [location.hash]);

  const { sql, pg, size, failOn, includeInfo } = state;

  function update(patch: Partial<AnalyzerState>) {
    setState((current) => ({ ...current, ...patch }));
  }

  const report = useMemo(
    () =>
      analyzeSql(sql, {
        postgresVersion: pg,
        tableSizeHint: size,
        includeInfo,
        policy: { failOn },
      }),
    [sql, pg, size, includeInfo, failOn],
  );

  const filteredFindings = useMemo(
    () => (severityFilter === 'all' ? report.findings : report.findings.filter((f) => f.severity === severityFilter)),
    [report.findings, severityFilter],
  );
  const fixable = report.findings.filter((finding) => Boolean(finding.rewrite));

  const markdown = useMemo(() => formatMarkdown(report), [report]);
  const sarif = useMemo(() => formatSarif(report), [report]);
  const json = useMemo(() => JSON.stringify(report, null, 2), [report]);
  const selectedCiPath =
    CI_PATH_PRESETS.find((preset) => preset.id === ciPreset)?.path ?? CI_PATH_PRESETS[0].path;
  const actionYaml = useMemo(
    () =>
      [
        '- uses: RadToMe/LockLint@v1',
        '  with:',
        `    path: ${selectedCiPath}`,
        '    changed-from: auto',
        `    postgres-version: ${pg}`,
        `    table-size: ${size}`,
        `    fail-on: ${failOn}`,
        '    comment: on-findings',
        '    suggest-fixes: true',
      ].join('\n'),
    [selectedCiPath, pg, size, failOn],
  );

  async function handleCopyWorkflow() {
    const ok = await copyText(actionYaml);
    setCopiedWorkflow(ok);
    if (ok) setTimeout(() => setCopiedWorkflow(false), 1800);
  }

  async function handleShare() {
    let token: string;
    try {
      token = encodeState(state);
    } catch (error) {
      setShareUrl(null);
      setInputError(error instanceof Error ? error.message : `This report is too large for a share link (${MAX_SQL_KB} KB limit).`);
      return;
    }
    setInputError(null);
    const base = import.meta.env.BASE_URL.replace(/\/$/, '');
    const url = `${window.location.origin}${base}/analyzer#s=${token}`;
    setShareUrl(url);
    const ok = await copyText(url);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 1800);
  }

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, id: OutputTab) {
    const index = OUTPUT_TABS.indexOf(id);
    let next: OutputTab | undefined;
    if (event.key === 'ArrowRight') next = OUTPUT_TABS[(index + 1) % OUTPUT_TABS.length];
    else if (event.key === 'ArrowLeft') next = OUTPUT_TABS[(index - 1 + OUTPUT_TABS.length) % OUTPUT_TABS.length];
    else if (event.key === 'Home') next = OUTPUT_TABS[0];
    else if (event.key === 'End') next = OUTPUT_TABS[OUTPUT_TABS.length - 1];
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  function handleDownload() {
    if (tab === 'json') downloadText('locklint-report.json', json, 'application/json');
    else if (tab === 'sarif') downloadText('locklint-report.sarif', sarif, 'application/json');
    else downloadText('locklint-report.md', markdown, 'text/markdown');
  }

  const bytes = sqlByteLength(sql);

  return (
    <div className="container-page py-8 sm:py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Workbench</p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-fg sm:text-3xl">Migration analyzer</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
            Paste a migration, choose your context, and read the lock report. Everything runs locally in
            this tab.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost !py-2 !text-xs" onClick={handleShare}>
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="18" cy="5" r="2.5" />
              <circle cx="6" cy="12" r="2.5" />
              <circle cx="18" cy="19" r="2.5" />
              <path d="m8.2 10.8 7.6-4.4M8.2 13.2l7.6 4.4" />
            </svg>
            {copied ? 'Link copied' : 'Share report'}
          </button>
          <button
            type="button"
            className="btn-ghost !py-2 !text-xs"
            onClick={() => {
              setState({ ...DEFAULT_STATE, sql: SAMPLES[0]!.sql });
              setActiveSample(SAMPLES[0]!.id);
              setShareUrl(null);
              setInputError(null);
            }}
          >
            Reset
          </button>
        </div>
      </div>

      {shareUrl ? (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-2 pl-3">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-faint">Share link</span>
          <input
            readOnly
            value={shareUrl}
            aria-label="Shareable report URL"
            className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-muted outline-none"
            onFocus={(event) => event.currentTarget.select()}
          />
          <button
            type="button"
            className="btn-quiet"
            onClick={async () => {
              const ok = await copyText(shareUrl);
              setCopied(ok);
            }}
          >
            Copy
          </button>
        </div>
      ) : null}

      {inputError ? (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-critical/30 bg-critical/10 px-3 py-2 text-[11px] leading-5 text-critical"
        >
          <span>{inputError}</span>
          <button
            type="button"
            className="font-semibold underline-offset-2 hover:underline"
            onClick={() => setInputError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <div className="mt-6 grid gap-5 xl:grid-cols-[1.18fr_0.82fr]">
        <div
          className={`card p-4 transition ${dragging ? 'ring-2 ring-accent/60' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file) void loadFile(file);
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-fg">SQL input</span>
            <span className="text-[11px] text-faint">Local · never uploaded</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {SAMPLES.map((sample) => (
              <button
                key={sample.id}
                type="button"
                onClick={() => {
                  setActiveSample(sample.id);
                  setInputError(null);
                  update({ sql: sample.sql });
                }}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                  activeSample === sample.id
                    ? 'bg-accent/15 text-accent'
                    : 'bg-surface-2 text-muted hover:text-fg'
                }`}
                aria-pressed={activeSample === sample.id}
                title={sample.description}
              >
                {sample.name}
              </button>
            ))}
            <button
              type="button"
              className="ml-auto rounded-md bg-surface-2 px-2 py-1 text-[11px] font-semibold text-muted transition hover:text-fg"
              onClick={() => fileInputRef.current?.click()}
            >
              Upload .sql
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".sql,text/plain"
              className="sr-only"
              aria-label="Upload a migration file"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void loadFile(file);
                event.target.value = '';
              }}
            />
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <label>
              <span className="label">Postgres</span>
              <select
                className="input !py-2"
                value={pg}
                onChange={(event) => update({ pg: Number(event.target.value) })}
                aria-label="Postgres version"
              >
                {PG_VERSIONS.map((version) => (
                  <option key={version} value={version}>
                    {version}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">Table size</span>
              <select
                className="input !py-2 capitalize"
                value={size}
                onChange={(event) => update({ size: event.target.value as TableSizeHint })}
                aria-label="Table size hint"
              >
                {SIZES.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="label">Fail on</span>
              <select
                className="input !py-2"
                value={failOn}
                onChange={(event) => update({ failOn: event.target.value as AnalyzerState['failOn'] })}
                aria-label="Policy fail threshold"
              >
                {FAIL_ONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-end pb-1">
              <span className="flex items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={includeInfo}
                  onChange={(event) => update({ includeInfo: event.target.checked })}
                  className="h-4 w-4 rounded border-line bg-canvas accent-accent"
                />
                Include info
              </span>
            </label>
          </div>

          <div className="mt-3">
            <SqlEditor
              value={sql}
              onChange={(value) => {
                if (!fitsSqlLimit(value)) {
                  setInputError(`SQL is larger than the ${MAX_SQL_KB} KB limit; the change was not applied.`);
                  return;
                }
                setInputError(null);
                setActiveSample(null);
                update({ sql: value });
              }}
              height="360px"
            />
          </div>
          <div className="mt-2 flex items-center justify-between px-1 text-[11px] text-faint">
            <span>{sql.split('\n').length} lines · {bytes} bytes</span>
            <span>Live analysis · no submit button</span>
          </div>
        </div>

        <div className="space-y-4">
          <div className="card p-5">
            <div className="flex items-center gap-4">
              <ScoreGauge score={report.summary.score} grade={report.summary.grade} size={128} strokeWidth={8} />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-faint">Estimated risk</p>
                <p className="mt-0.5 text-lg font-bold capitalize text-fg">{report.summary.estimatedRisk}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className={`chip ${report.summary.passesPolicy ? '!border-ok/30 !text-ok' : '!border-critical/30 !text-critical'}`}>
                    Policy {report.summary.passesPolicy ? 'pass' : 'fail'}
                  </span>
                  <span className="chip">{report.summary.statements} stmts</span>
                  <span className="chip">{report.summary.operations} ops</span>
                </div>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-5 gap-1.5">
              {(['critical', 'high', 'medium', 'low', 'info'] as const).map((severity) => (
                <div key={severity} className="rounded-lg border border-line bg-canvas/60 p-1.5 text-center">
                  <p className="text-base font-bold tabular-nums text-fg">{report.summary.counts[severity]}</p>
                  <p className="text-[9px] font-semibold uppercase tracking-wide text-faint">{severity.slice(0, 4)}</p>
                </div>
              ))}
            </div>

            <dl className="mt-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-faint">Riskiest lock</dt>
                <dd className="flex items-center gap-1.5 font-mono text-[11px] text-fg">
                  <Lock className="h-3 w-3 text-high" />
                  {report.summary.riskiestLock ?? 'none'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-faint">Blocking DDL</dt>
                <dd className={report.summary.hasBlockingDdl ? 'text-critical' : 'text-ok'}>
                  {report.summary.hasBlockingDdl ? 'detected' : 'none'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-faint">Policy violations</dt>
                <dd className="font-mono text-[11px] text-fg">
                  {report.summary.policyViolations.length ? report.summary.policyViolations.join(', ') : '—'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="card p-5">
            <div className="flex items-center gap-2 text-accent">
              <ShieldCheck className="h-4 w-4" />
              <span className="text-xs font-bold uppercase tracking-wider">Put this in CI</span>
            </div>
            <p className="mt-2 text-xs leading-6 text-muted">
              Run these exact settings on every pull request with the zero-dependency GitHub Action.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Migration folder preset">
              {CI_PATH_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setCiPreset(preset.id)}
                  aria-pressed={ciPreset === preset.id}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                    ciPreset === preset.id
                      ? 'bg-accent/15 text-accent'
                      : 'bg-surface-2 text-muted hover:text-fg'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <pre
              aria-label="GitHub Action workflow snippet"
              className="mt-3 overflow-x-auto rounded-lg border border-line bg-canvas p-3 font-mono text-[11px] leading-5 text-fg/90"
            >
              {actionYaml}
            </pre>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn-primary !py-2 !text-xs" onClick={handleCopyWorkflow}>
                {copiedWorkflow ? 'Copied workflow' : 'Copy GitHub Action'}
              </button>
              <Link to="/docs#github-action" className="btn-ghost !py-2 !text-xs">
                Integration docs
              </Link>
            </div>
          </div>

          {sql.trim() === '' ? (
            <div className="rounded-xl border border-dashed border-line bg-surface/40 p-4 text-xs text-muted">
              Paste a migration or pick a sample to start. Comments-only input is ignored.
            </div>
          ) : null}
        </div>
      </div>

      <div className="card mt-6 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2/40 px-3 py-2">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Report output">
            {(
              [
                ['findings', `Findings (${report.findings.length})`],
                ['fixes', `Fixes (${fixable.length})`],
                ['markdown', 'Markdown'],
                ['json', 'JSON'],
                ['sarif', 'SARIF'],
              ] as Array<[OutputTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                ref={(node) => {
                  tabRefs.current[id] = node;
                }}
                id={`tab-${id}`}
                type="button"
                role="tab"
                aria-selected={tab === id}
                aria-controls="report-panel"
                tabIndex={tab === id ? 0 : -1}
                onClick={() => setTab(id)}
                onKeyDown={(event) => handleTabKeyDown(event, id)}
                className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                  tab === id ? 'bg-surface-2 text-fg' : 'text-muted hover:text-fg'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="btn-quiet" onClick={handleDownload}>
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Download
          </button>
        </div>

        <div id="report-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} tabIndex={0} className="p-4">
          {tab === 'findings' ? (
            <div>
              <div className="flex flex-wrap gap-1.5">
                {SEVERITY_FILTERS.map((severity) => {
                  const count =
                    severity === 'all'
                      ? report.findings.length
                      : report.findings.filter((finding) => finding.severity === severity).length;
                  return (
                    <button
                      key={severity}
                      type="button"
                      onClick={() => setSeverityFilter(severity)}
                      aria-pressed={severityFilter === severity}
                      className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider transition ${
                        severityFilter === severity
                          ? 'border-accent/40 bg-accent/15 text-accent'
                          : 'border-line bg-surface-2 text-muted hover:text-fg'
                      }`}
                    >
                      {severity} · {count}
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 space-y-2.5">
                {filteredFindings.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-canvas/40 px-4 py-10 text-center">
                    <ShieldCheck className="h-6 w-6 text-ok" />
                    <p className="text-sm font-semibold text-fg">No findings in this filter.</p>
                    <p className="max-w-sm text-xs leading-6 text-muted">
                      {report.findings.length === 0
                        ? 'This migration looks clean under the current rules and options. Review the plan and keep lock_timeout in mind.'
                        : 'Try a different severity filter.'}
                    </p>
                  </div>
                ) : (
                  filteredFindings.map((finding, index) => (
                    <FindingCard
                      key={`${finding.ruleId}-${finding.statementIndex}-${finding.line}-${index}`}
                      finding={finding}
                      defaultOpen={index === 0}
                    />
                  ))
                )}
              </div>
            </div>
          ) : null}

          {tab === 'fixes' ? (
            <div className="space-y-3">
              {fixable.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line bg-canvas/40 px-4 py-8 text-center text-xs text-muted">
                  No generated rewrites for these findings. Read each finding’s guidance in the Findings tab.
                </p>
              ) : (
                fixable.map((finding) => (
                  <div key={`${finding.ruleId}-${finding.statementIndex}-${finding.line}`} className="rounded-xl border border-line bg-surface/60 p-3">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={finding.severity} />
                      <span className="font-mono text-[11px] text-faint">{finding.ruleId}</span>
                      <span className="text-xs font-semibold text-fg">{finding.title}</span>
                    </div>
                    <CodeBlock code={finding.rewrite!} title="Suggested migration" maxHeight="280px" />
                  </div>
                ))
              )}
            </div>
          ) : null}

          {tab === 'markdown' ? <CodeBlock code={markdown} title="locklint-report.md" maxHeight="560px" /> : null}
          {tab === 'json' ? <CodeBlock code={json} title="locklint-report.json" language="json" maxHeight="560px" /> : null}
          {tab === 'sarif' ? <CodeBlock code={sarif} title="locklint-report.sarif" language="json" maxHeight="560px" /> : null}
        </div>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface/60 p-5">
        <div className="flex items-start gap-3">
          <FileCode className="mt-0.5 h-5 w-5 text-accent" />
          <div>
            <p className="text-sm font-bold text-fg">Want this on every pull request?</p>
            <p className="mt-1 text-xs leading-5 text-muted">
              The CLI returns the same report, with policy exit codes and SARIF.
            </p>
          </div>
        </div>
        <Link to="/docs" className="btn-ghost !py-2 !text-xs">
          Read the integration guide
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
