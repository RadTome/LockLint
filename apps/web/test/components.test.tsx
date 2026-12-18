// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Finding } from '@locklint/engine';
import { CodeBlock } from '../src/components/CodeBlock';
import { FindingCard } from '../src/components/FindingCard';
import { ScoreGauge } from '../src/components/ScoreGauge';
import { SeverityBadge } from '../src/components/SeverityBadge';
import { SqlEditor } from '../src/components/SqlEditor';

afterEach(cleanup);

const FINDING: Finding = {
  ruleId: 'MS001',
  severity: 'critical',
  title: 'ADD COLUMN NOT NULL without a default',
  message: 'Adding users.plan as NOT NULL forces a full-table check.',
  statementIndex: 0,
  line: 2,
  operationKind: 'add_column',
  table: 'users',
  column: 'plan',
  lock: { level: 'ACCESS EXCLUSIVE', blocksReads: true, blocksWrites: true, duration: 'scan' },
  suggestion: 'Add the column nullable first.',
  rewrite: 'ALTER TABLE users ADD COLUMN plan text;',
  docsSlug: 'add-column-not-null',
};

describe('result components', () => {
  it('renders the score gauge', () => {
    render(<ScoreGauge score={82} grade="B" />);
    expect(screen.getByRole('img', { name: /82 out of 100, grade B/ })).toBeInTheDocument();
    expect(screen.getByText('82')).toBeInTheDocument();
  });

  it('renders a severity badge', () => {
    render(<SeverityBadge severity="high" />);
    expect(screen.getByText('high')).toBeInTheDocument();
  });

  it('expands and collapses a finding with its rewrite and guide', () => {
    render(<FindingCard finding={FINDING} />);
    expect(screen.queryByText(/Add the column nullable first/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByRole('button', { expanded: true })).toBeInTheDocument();
    expect(screen.getByText(/Add the column nullable first/)).toBeInTheDocument();
    expect(screen.getByText(/ALTER TABLE users ADD COLUMN plan text/)).toBeInTheDocument();
    expect(screen.getByText(/ACCESS EXCLUSIVE/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /MS001 guide/ })).toHaveAttribute(
      'href',
      '/guides/add-column-not-null/',
    );
  });

  it('copies code from a code block', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<CodeBlock code="SELECT 1;" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    await waitFor(() => expect(screen.getByText('Copied')).toBeInTheDocument());
    expect(writeText).toHaveBeenCalledWith('SELECT 1;');
  });

  it('edits SQL and inserts two spaces on Tab', () => {
    const onChange = vi.fn();
    render(<SqlEditor value="SELECT 1" onChange={onChange} />);

    fireEvent.change(screen.getByLabelText('Migration SQL'), { target: { value: 'SELECT 2' } });
    expect(onChange).toHaveBeenCalledWith('SELECT 2');

    const textarea = screen.getByLabelText('Migration SQL') as HTMLTextAreaElement;
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => callback(0));
    fireEvent.keyDown(textarea, { key: 'Tab' });
    expect(onChange).toHaveBeenLastCalledWith('SELECT 1  ');
    vi.unstubAllGlobals();
  });
});
