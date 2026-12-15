import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { analyzeSql } from '@migrasafe/engine';
import { SAMPLES } from '../lib/samples';
import { encodeState } from '../lib/share';
import { ScoreGauge } from './ScoreGauge';
import { SeverityBadge } from './SeverityBadge';
import { SqlEditor } from './SqlEditor';

export function LiveDemo() {
  const [sampleId, setSampleId] = useState(SAMPLES[0]!.id);
  const [sql, setSql] = useState(SAMPLES[0]!.sql);

  const report = useMemo(
    () =>
      analyzeSql(sql, {
        postgresVersion: 15,
        tableSizeHint: 'medium',
        policy: { failOn: 'high' },
      }),
    [sql],
  );

  const fullState = encodeState({
    v: 1,
    sql,
    pg: 15,
    size: 'medium',
    failOn: 'high',
    includeInfo: true,
  });

  const topFindings = report.findings.filter((finding) => finding.severity !== 'info').slice(0, 3);

  return (
    <div className="card overflow-hidden shadow-2xl shadow-black/40">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2/60 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-accent animate-pulse-dot" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-wider text-fg">Live analyzer</span>
          <span className="hidden text-[11px] text-faint sm:inline">runs in your browser</span>
        </div>
        <div className="flex flex-wrap gap-1">
          {SAMPLES.map((sample) => (
            <button
              key={sample.id}
              type="button"
              onClick={() => {
                setSampleId(sample.id);
                setSql(sample.sql);
              }}
              className={`rounded-md px-2 py-1 text-[11px] font-semibold transition ${
                sampleId === sample.id
                  ? 'bg-accent/15 text-accent'
                  : 'text-muted hover:bg-surface-2 hover:text-fg'
              }`}
              aria-pressed={sampleId === sample.id}
            >
              {sample.name}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-0 lg:grid-cols-[1.25fr_1fr]">
        <div className="border-b border-line p-3 lg:border-b-0 lg:border-r">
          <SqlEditor value={sql} onChange={setSql} height="236px" ariaLabel="Demo migration SQL" />
          <div className="mt-2 flex items-center justify-between px-1 text-[11px] text-faint">
            <span>{sql.split('\n').length} lines · {new TextEncoder().encode(sql).length} bytes</span>
            <span className="font-mono">Postgres 15 · medium table</span>
          </div>
        </div>

        <div className="flex flex-col gap-4 p-4">
          <div className="flex items-center gap-4">
            <ScoreGauge score={report.summary.score} grade={report.summary.grade} size={112} strokeWidth={8} />
            <div className="min-w-0">
              <div className="flex flex-wrap gap-1.5">
                {(['critical', 'high', 'medium', 'low'] as const).map((severity) => (
                  <span
                    key={severity}
                    className="rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted"
                  >
                    {report.summary.counts[severity]} {severity.slice(0, 4)}
                  </span>
                ))}
              </div>
              <p className="mt-2 text-xs leading-5 text-muted">
                {report.summary.riskiestLock ? (
                  <>
                    Riskiest lock: <span className="font-semibold text-fg">{report.summary.riskiestLock}</span>
                  </>
                ) : (
                  'No blocking locks detected.'
                )}
              </p>
              <p className="mt-1 text-[11px] text-faint">
                Policy {report.summary.passesPolicy ? 'passes' : 'fails'} at{' '}
                <span className="font-mono">failOn: high</span>
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {topFindings.length === 0 ? (
              <p className="rounded-lg border border-line bg-canvas/60 p-3 text-xs text-muted">
                No findings. Try the “Dangerous ALTER” sample to see the engine work.
              </p>
            ) : (
              topFindings.map((finding) => (
                <div key={`${finding.ruleId}-${finding.statementIndex}-${finding.line}`} className="rounded-lg border border-line bg-canvas/60 p-2.5">
                  <div className="flex items-center gap-2">
                    <SeverityBadge severity={finding.severity} />
                    <span className="font-mono text-[10px] font-semibold text-faint">{finding.ruleId}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-5 text-fg/90">{finding.title}</p>
                </div>
              ))
            )}
          </div>

          <Link to={`/analyzer#s=${fullState}`} className="btn-ghost mt-auto !py-2 !text-xs">
            Open the full report
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Link>
        </div>
      </div>
    </div>
  );
}
