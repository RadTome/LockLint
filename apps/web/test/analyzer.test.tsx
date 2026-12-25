// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MAX_SQL_SIZE } from '../src/lib/limits';
import { AnalyzerPage } from '../src/pages/AnalyzerPage';

afterEach(cleanup);

function renderAnalyzer(entry = '/analyzer') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AnalyzerPage />
    </MemoryRouter>,
  );
}

describe('analyzer workbench', () => {
  it('renders the editor and live summary', () => {
    renderAnalyzer();
    expect(screen.getByLabelText('Migration SQL')).toBeInTheDocument();
    expect(screen.getByText('Migration analyzer')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Migration risk score/ })).toBeInTheDocument();
    expect(screen.getByText('Local · never uploaded')).toBeInTheDocument();
    const versions = Array.from(
      (screen.getByLabelText('Postgres version') as HTMLSelectElement).options,
    ).map((option) => Number(option.value));
    expect(versions).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  });

  it('updates findings when SQL changes', () => {
    renderAnalyzer();
    const editor = screen.getByLabelText('Migration SQL');
    fireEvent.change(editor, { target: { value: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;' } });
    expect(screen.getAllByText(/ADD COLUMN NOT NULL without a default/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('MS001').length).toBeGreaterThan(0);
  });

  it('shows a clean state for a safe migration', () => {
    renderAnalyzer();
    fireEvent.change(screen.getByLabelText('Migration SQL'), {
      target: { value: 'ALTER TABLE users ADD COLUMN bio text;' },
    });
    expect(screen.getByText('No findings in this filter.')).toBeInTheDocument();
    expect(screen.getByText('Policy pass')).toBeInTheDocument();
  });

  it('loads a sample and switches output tabs', () => {
    renderAnalyzer();
    fireEvent.click(screen.getByRole('button', { name: 'Mostly safe' }));
    expect((screen.getByLabelText('Migration SQL') as HTMLTextAreaElement).value).toContain('SET lock_timeout');
    fireEvent.click(screen.getByRole('tab', { name: /Markdown/ }));
    expect(screen.getByText('locklint-report.md')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /JSON/ }));
    expect(screen.getByText('locklint-report.json')).toBeInTheDocument();
  });

  it('creates a share link with encoded state', async () => {
    renderAnalyzer();
    fireEvent.click(screen.getByRole('button', { name: /Share report/ }));
    const input = await screen.findByLabelText('Shareable report URL');
    expect((input as HTMLInputElement).value).toContain('/analyzer#s=');
  });

  it('loads an uploaded SQL file and rejects oversized ones', async () => {
    renderAnalyzer();
    const file = new File(['ALTER TABLE users ADD COLUMN plan text NOT NULL;'], 'migration.sql', {
      type: 'text/plain',
    });
    fireEvent.change(screen.getByLabelText('Upload a migration file'), { target: { files: [file] } });
    await waitFor(() =>
      expect(screen.getByLabelText('Migration SQL')).toHaveValue(
        'ALTER TABLE users ADD COLUMN plan text NOT NULL;',
      ),
    );

    const huge = new File(['x'.repeat(101 * 1024)], 'huge.sql', { type: 'text/plain' });
    fireEvent.change(screen.getByLabelText('Upload a migration file'), { target: { files: [huge] } });
    expect(await screen.findByText(/larger than the 100 KB limit/)).toBeInTheDocument();
  });

  it('rejects input over the shared SQL size limit', () => {
    renderAnalyzer();
    const editor = screen.getByLabelText('Migration SQL') as HTMLTextAreaElement;
    const before = editor.value;
    fireEvent.change(editor, { target: { value: 'x'.repeat(MAX_SQL_SIZE + 1) } });
    expect(screen.getByRole('alert')).toHaveTextContent(/100 KB limit/);
    expect((screen.getByLabelText('Migration SQL') as HTMLTextAreaElement).value).toBe(before);
  });

  it('reports an invalid share hash instead of silently loading the sample', () => {
    renderAnalyzer('/analyzer#s=not-a-valid-token');
    expect(screen.getByRole('alert')).toHaveTextContent(/share link is invalid/i);
    expect((screen.getByLabelText('Migration SQL') as HTMLTextAreaElement).value).toBe('');
  });

  it('filters findings by severity', () => {
    renderAnalyzer();
    fireEvent.change(screen.getByLabelText('Migration SQL'), {
      target: { value: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^info ·/ }));
    expect(screen.queryByText(/ADD COLUMN NOT NULL without a default/)).not.toBeInTheDocument();
  });

  it('generates and copies a GitHub Action snippet matched to playground settings', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderAnalyzer();

    const snippet = screen.getByLabelText('GitHub Action workflow snippet');
    expect(snippet.textContent).toContain('path: db/migrate/**/*.sql');
    expect(snippet.textContent).toContain('uses: RadToMe/LockLint@v1');

    fireEvent.change(screen.getByLabelText('Postgres version'), { target: { value: '16' } });
    fireEvent.change(screen.getByLabelText('Table size hint'), { target: { value: 'huge' } });
    fireEvent.change(screen.getByLabelText('Policy fail threshold'), { target: { value: 'never' } });
    fireEvent.click(screen.getByRole('button', { name: 'Prisma' }));

    expect(snippet.textContent).toContain('path: prisma/migrations/**/*.sql');
    expect(snippet.textContent).toContain('postgres-version: 16');
    expect(snippet.textContent).toContain('table-size: huge');
    expect(snippet.textContent).toContain('fail-on: never');

    fireEvent.click(screen.getByRole('button', { name: 'Drizzle' }));
    expect(snippet.textContent).toContain('path: drizzle/**/*.sql');

    fireEvent.click(screen.getByRole('button', { name: 'Supabase' }));
    expect(snippet.textContent).toContain('path: supabase/migrations/**/*.sql');

    fireEvent.click(screen.getByRole('button', { name: 'Copy GitHub Action' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied workflow' })).toBeInTheDocument());
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('path: supabase/migrations/**/*.sql'));
  });
});
