import { useState } from 'react';
import type { Finding } from '@locklint/engine';
import { CodeBlock } from './CodeBlock';
import { SeverityBadge } from './SeverityBadge';
import { SEVERITY_DOT } from '../lib/format';

interface FindingCardProps {
  finding: Finding;
  defaultOpen?: boolean;
}

export function FindingCard({ finding, defaultOpen = false }: FindingCardProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <article className="overflow-hidden rounded-xl border border-line bg-surface/70">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-start gap-3 p-4 text-left transition hover:bg-surface-2/60"
      >
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${SEVERITY_DOT[finding.severity]}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={finding.severity} />
            <span className="font-mono text-[11px] font-semibold text-faint">{finding.ruleId}</span>
            <span className="text-[11px] text-faint">line {finding.line}</span>
            {finding.table ? (
              <span className="truncate font-mono text-[11px] text-faint">
                {finding.table}
                {finding.column ? `.${finding.column}` : ''}
              </span>
            ) : null}
          </span>
          <span className="mt-1.5 block text-sm font-semibold leading-6 text-fg">{finding.title}</span>
          {finding.lock ? (
            <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted">
              <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="5" y="11" width="14" height="9" rx="2" />
                <path d="M8 11V8a4 4 0 0 1 8 0v3" />
              </svg>
              {finding.lock.level} · {finding.lock.duration}
            </span>
          ) : null}
        </span>
        <svg
          viewBox="0 0 24 24"
          className={`mt-1 h-4 w-4 shrink-0 text-faint transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div className="space-y-4 border-t border-line/70 bg-canvas/40 p-4">
          <p className="text-sm leading-6 text-muted">{finding.message}</p>
          {finding.suggestion ? (
            <p className="text-sm leading-6 text-muted">
              <span className="font-semibold text-fg">Why it matters: </span>
              {finding.suggestion}
            </p>
          ) : null}
          {finding.rewrite ? (
            <CodeBlock code={finding.rewrite} title="Suggested safer migration" maxHeight="320px" />
          ) : null}
          {finding.docsSlug ? (
            <a href={`${import.meta.env.BASE_URL}guides/${finding.docsSlug}/`} className="link text-xs font-semibold">
              Read the {finding.ruleId} guide →
            </a>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
