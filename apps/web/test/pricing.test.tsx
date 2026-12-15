// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PricingPage } from '../src/pages/PricingPage';

afterEach(cleanup);

describe('pricing page', () => {
  it('shows all three plans and the comparison table', () => {
    render(
      <MemoryRouter>
        <PricingPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Free to check. Paid to enforce.' })).toBeInTheDocument();
    expect(screen.getByText('$0')).toBeInTheDocument();
    expect(screen.getByText('$29')).toBeInTheDocument();
    expect(screen.getByText('$99')).toBeInTheDocument();
    expect(screen.getByText('Hosted CI API')).toBeInTheDocument();
    expect(screen.getByText('Is the free analyzer really unlimited?')).toBeInTheDocument();
  });

  it('switches to annual pricing', () => {
    render(
      <MemoryRouter>
        <PricingPage />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Yearly/ }));
    expect(screen.getByText('$24')).toBeInTheDocument();
    expect(screen.getByText('$83')).toBeInTheDocument();
    expect(screen.getAllByText(/\$290 billed yearly/).length).toBeGreaterThan(0);
  });
});
