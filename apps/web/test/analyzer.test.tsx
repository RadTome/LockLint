// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AnalyzerPage } from '../src/pages/AnalyzerPage';

afterEach(cleanup);

function renderAnalyzer() {
  return render(
    <MemoryRouter initialEntries={['/analyzer']}>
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

  it('filters findings by severity', () => {
    renderAnalyzer();
    fireEvent.change(screen.getByLabelText('Migration SQL'), {
      target: { value: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^info ·/ }));
    expect(screen.queryByText(/ADD COLUMN NOT NULL without a default/)).not.toBeInTheDocument();
  });
});
