// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RULES } from '@locklint/engine';
import { RulesPage } from '../src/pages/RulesPage';

afterEach(cleanup);

function renderRules() {
  return render(
    <MemoryRouter>
      <RulesPage />
    </MemoryRouter>,
  );
}

describe('rules catalog page', () => {
  it(`lists all ${RULES.length} rules`, () => {
    renderRules();
    expect(screen.getByText(`Showing ${RULES.length} of ${RULES.length} rules`)).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(RULES.length);
  });

  it('filters by search query', () => {
    renderRules();
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'foreign key' } });
    expect(screen.getByText(new RegExp(`Showing \\d+ of ${RULES.length} rules`))).toBeInTheDocument();
    expect(screen.getAllByRole('link').length).toBeLessThan(RULES.length);
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });

  it('filters by severity and clears with the empty state', () => {
    renderRules();
    fireEvent.click(screen.getByRole('button', { name: /^critical/ }));
    expect(screen.getByRole('button', { name: /^critical/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'zzzz-no-match' } });
    expect(screen.getByText('No rules match that search.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText(`Showing ${RULES.length} of ${RULES.length} rules`)).toBeInTheDocument();
  });
});
