import { Link } from 'react-router-dom';
import type { RuleDoc } from '@migrasafe/engine';
import { SeverityBadge } from './SeverityBadge';

export function RuleCard({ rule }: { rule: RuleDoc }) {
  return (
    <Link
      to={`/rules/${rule.slug}`}
      className="card card-hover group flex h-full flex-col p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <SeverityBadge severity={rule.severity} />
        <span className="font-mono text-[11px] font-semibold text-faint">{rule.id}</span>
      </div>
      <h3 className="mt-3 text-sm font-semibold leading-6 text-fg group-hover:text-accent">{rule.title}</h3>
      <p className="mt-1.5 line-clamp-3 text-xs leading-5 text-muted">{rule.summary}</p>
      <div className="mt-auto flex items-center justify-between gap-2 pt-4 text-[10px] uppercase tracking-wider text-faint">
        <span>{rule.category}</span>
        <span className="font-mono normal-case tracking-normal">lock-aware →</span>
      </div>
    </Link>
  );
}
