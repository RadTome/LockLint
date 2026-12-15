import type { Severity } from '@migrasafe/engine';
import { SEVERITY_BORDER, SEVERITY_DOT, SEVERITY_TEXT } from '../lib/format';

export function SeverityBadge({ severity, className = '' }: { severity: Severity; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${SEVERITY_BORDER[severity]} ${SEVERITY_TEXT[severity]} ${className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${SEVERITY_DOT[severity]}`} aria-hidden="true" />
      {severity}
    </span>
  );
}
