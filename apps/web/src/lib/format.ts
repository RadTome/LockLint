import type { Severity } from '@migrasafe/engine';

export const SEVERITY_TEXT: Record<Severity, string> = {
  critical: 'text-critical',
  high: 'text-high',
  medium: 'text-medium',
  low: 'text-low',
  info: 'text-info',
};

export const SEVERITY_BORDER: Record<Severity, string> = {
  critical: 'border-critical/30 bg-critical/10',
  high: 'border-high/30 bg-high/10',
  medium: 'border-medium/30 bg-medium/10',
  low: 'border-low/30 bg-low/10',
  info: 'border-info/30 bg-info/10',
};

export const SEVERITY_DOT: Record<Severity, string> = {
  critical: 'bg-critical',
  high: 'bg-high',
  medium: 'bg-medium',
  low: 'bg-low',
  info: 'bg-info',
};

export const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value);
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return count === 1 ? singular : plural;
}
