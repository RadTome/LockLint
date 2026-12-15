// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Header } from '../src/components/Header';

afterEach(cleanup);

describe('header', () => {
  it('shows desktop navigation and CTA', () => {
    render(
      <MemoryRouter>
        <Header />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole('link', { name: 'Analyzer' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Scan a migration' })).toHaveAttribute('href', '/analyzer');
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
  });

  it('toggles the mobile menu', () => {
    render(
      <MemoryRouter>
        <Header />
      </MemoryRouter>,
    );
    const button = screen.getByRole('button', { name: 'Open menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('navigation', { name: 'Mobile navigation' })).toBeInTheDocument();
  });
});
