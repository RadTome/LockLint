// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
  it('lists all 30 rules', () => {
    renderRules();
    expect(screen.getByText('Showing 30 of 30 rules')).toBeInTheDocument();
    expect(screen.getAllByRole('link')).toHaveLength(30);
  });

  it('filters by search query', () => {
    renderRules();
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'foreign key' } });
    expect(screen.getByText(/Showing \d+ of 30 rules/)).toBeInTheDocument();
    expect(screen.getAllByRole('link').length).toBeLessThan(30);
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });

  it('filters by severity and clears with the empty state', () => {
    renderRules();
    fireEvent.click(screen.getByRole('button', { name: /^critical/ }));
    expect(screen.getByRole('button', { name: /^critical/ })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByPlaceholderText(/Search/), { target: { value: 'zzzz-no-match' } });
    expect(screen.getByText('No rules match that search.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Showing 30 of 30 rules')).toBeInTheDocument();
  });
});
