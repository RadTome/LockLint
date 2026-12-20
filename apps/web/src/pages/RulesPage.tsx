import { useMemo, useState } from 'react';
import type { Severity } from '@locklint/engine';
import { RULES } from '@locklint/engine';
import { RuleCard } from '../components/RuleCard';
import { rulesItemList, siteUrl } from '../lib/structuredData';
import { useJsonLd } from '../lib/useJsonLd';
import { useMeta } from '../lib/useMeta';

const SEVERITIES: Array<Severity | 'all'> = ['all', 'critical', 'high', 'medium', 'low', 'info'];

export function RulesPage() {
  useMeta(
    'Postgres migration rule catalog — LockLint',
    `All ${RULES.length} lock-aware rules for Postgres migrations: table rewrites, ACCESS EXCLUSIVE locks, foreign keys, indexes, backfills, renames, and more.`,
  );
  useJsonLd([rulesItemList(siteUrl())]);
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState<Severity | 'all'>('all');

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: RULES.length };
    for (const rule of RULES) result[rule.severity] = (result[rule.severity] ?? 0) + 1;
    return result;
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return RULES.filter((rule) => {
      if (severity !== 'all' && rule.severity !== severity) return false;
      if (!q) return true;
      return (
        rule.id.toLowerCase().includes(q) ||
        rule.title.toLowerCase().includes(q) ||
        rule.summary.toLowerCase().includes(q) ||
        rule.category.toLowerCase().includes(q) ||
        rule.seoKeywords.some((keyword) => keyword.includes(q))
      );
    });
  }, [query, severity]);

  return (
    <div className="container-page py-10">
      <div className="max-w-2xl">
        <p className="eyebrow">Rule catalog</p>
        <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-fg sm:text-4xl">{RULES.length} ways a migration can hurt you.</h1>
        <p className="mt-3 text-sm leading-7 text-muted">
          Every rule is deterministic, documented, and tied to a Postgres lock behavior. Use the search to
          find your exact pattern, or filter by severity.
        </p>
      </div>

      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <span className="sr-only">Search rules</span>
          <svg
            viewBox="0 0 24 24"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" strokeLinecap="round" />
          </svg>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search “foreign key”, “rewrite”, “MS001”…"
            className="input !pl-10"
            type="search"
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {SEVERITIES.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setSeverity(option)}
              aria-pressed={severity === option}
              className={`rounded-full border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition ${
                severity === option
                  ? 'border-accent/40 bg-accent/15 text-accent'
                  : 'border-line bg-surface text-muted hover:text-fg'
              }`}
            >
              {option} {counts[option] ? `· ${counts[option]}` : ''}
            </button>
          ))}
        </div>
      </div>

      <p className="mt-4 text-xs text-faint" role="status">
        Showing {filtered.length} of {RULES.length} rules
      </p>

      <h2 className="sr-only">Rule results</h2>

      {filtered.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-line bg-surface/40 p-10 text-center">
          <p className="text-sm font-semibold text-fg">No rules match that search.</p>
          <button type="button" className="btn-ghost mt-3 !py-2 !text-xs" onClick={() => { setQuery(''); setSeverity('all'); }}>
            Clear filters
          </button>
        </div>
      ) : (
        <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((rule) => (
            <RuleCard key={rule.id} rule={rule} />
          ))}
        </div>
      )}
    </div>
  );
}
