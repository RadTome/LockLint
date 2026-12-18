// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadText } from '../src/lib/download';
import { formatDate, formatNumber, pluralize, SEVERITY_ORDER } from '../src/lib/format';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('format helpers', () => {
  it('formats dates defensively', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate(undefined)).toBe('—');
    expect(formatDate('not a date')).toBe('—');
    expect(formatDate('2026-01-15T00:00:00Z')).toContain('2026');
  });

  it('formats numbers and plurals', () => {
    expect(formatNumber(1234)).toBe((1234).toLocaleString());
    expect(pluralize(1, 'rule')).toBe('rule');
    expect(pluralize(2, 'rule')).toBe('rules');
    expect(pluralize(2, 'index', 'indexes')).toBe('indexes');
  });

  it('orders severities from worst to least', () => {
    expect(SEVERITY_ORDER[0]).toBe('critical');
    expect(SEVERITY_ORDER.at(-1)).toBe('info');
  });
});

describe('downloadText', () => {
  it('clicks a temporary anchor and revokes the object URL', () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => 'blob:test');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadText('report.json', '{}', 'application/json');

    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });
});
