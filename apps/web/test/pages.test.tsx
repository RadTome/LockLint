// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { App } from '../src/App';
import { Footer } from '../src/components/Footer';
import { Layout } from '../src/components/Layout';
import { DocsPage } from '../src/pages/DocsPage';
import { NotFoundPage } from '../src/pages/NotFoundPage';
import { PrivacyPage } from '../src/pages/PrivacyPage';
import { TermsPage } from '../src/pages/TermsPage';

afterEach(cleanup);

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('pages and chrome', () => {
  it('renders the footer with repository links', () => {
    render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    );
    expect(screen.getByText(/MIT licensed/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'MIT license' })).toHaveAttribute(
      'href',
      expect.stringContaining('LICENSE'),
    );
    expect(screen.getByRole('link', { name: 'Contributing' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Policy config' })).toHaveAttribute('href', '/docs#config');
  });

  it('renders the layout around a page', () => {
    renderAt('/privacy');
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy' })).toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
  });

  it('renders the terms page', () => {
    renderAt('/terms');
    expect(screen.getByRole('heading', { level: 1, name: 'Terms & license' })).toBeInTheDocument();
  });

  it('renders the docs page with its sections', () => {
    renderAt('/docs');
    expect(screen.getByRole('heading', { level: 1, name: 'Everything, in one page.' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Install' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'GitHub Action' })).toBeInTheDocument();
  });

  it('renders the not-found page for unknown routes', () => {
    renderAt('/nope');
    expect(screen.getByRole('heading', { name: 'This page rolled back.' })).toBeInTheDocument();
  });

  it('boots the app router on the landing page', () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: /Ship Postgres migrations/ })).toBeInTheDocument();
  });
});
