// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { RuleDetailPage } from '../src/pages/RuleDetailPage';

afterEach(cleanup);

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/rules/:slug" element={<RuleDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('rule detail', () => {
  it('renders a documented rule with lock info and findings', () => {
    renderAt('/rules/add-column-not-null');
    expect(screen.getByRole('heading', { level: 1, name: 'ADD COLUMN NOT NULL without a default' })).toBeInTheDocument();
    expect(screen.getByText('Lock behavior')).toBeInTheDocument();
    expect(screen.getByText('The dangerous pattern')).toBeInTheDocument();
    expect(screen.getAllByText(/ACCESS EXCLUSIVE/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/MS001/).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /Try it in the analyzer/ })).toHaveAttribute(
      'href',
      expect.stringContaining('/analyzer#s='),
    );
  });

  it('shows a not-found state for unknown slugs', () => {
    renderAt('/rules/does-not-exist');
    expect(screen.getByText('That rule does not exist.')).toBeInTheDocument();
  });
});
