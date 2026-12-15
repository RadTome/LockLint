// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingPage } from '../src/pages/LandingPage';

afterEach(cleanup);

describe('landing page', () => {
  it('renders the hero, live demo and key sections', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: /Ship Postgres migrations/ })).toBeInTheDocument();
    expect(screen.getByText('Live analyzer')).toBeInTheDocument();
    expect(screen.getByText('The dangerous part isn’t the SQL. It’s the lock.')).toBeInTheDocument();
    expect(screen.getByText('Thirty ways a migration can hurt you.')).toBeInTheDocument();
    expect(screen.getByText('Free to check. Paid to enforce.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Scan your migration/ })).toHaveAttribute('href', '/analyzer');
  });

  it('analyzes the default dangerous sample without crashing', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('img', { name: /Migration risk score/ })).toBeInTheDocument();
    expect(screen.getAllByText(/ADD COLUMN NOT NULL without a default/).length).toBeGreaterThan(0);
  });
});
