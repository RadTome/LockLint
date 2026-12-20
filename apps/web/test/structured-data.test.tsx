// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { softwareApplication, webSite } from '../src/lib/structuredData';
import { useJsonLd } from '../src/lib/useJsonLd';

const SITE = 'https://example.com';

function Home() {
  useJsonLd([softwareApplication(SITE), webSite(SITE)]);
  return (
    <>
      <h1>Home</h1>
      <Link to="/docs">Docs</Link>
    </>
  );
}

function Docs() {
  useJsonLd([{ '@context': 'https://schema.org', '@type': 'TechArticle', headline: 'Docs' }]);
  return (
    <>
      <h1>Docs</h1>
      <Link to="/plain">Plain</Link>
    </>
  );
}

function Plain() {
  return <h1>Plain</h1>;
}

function renderApp() {
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/docs" element={<Docs />} />
        <Route path="/plain" element={<Plain />} />
      </Routes>
    </MemoryRouter>,
  );
}

function jsonLd(): Array<Record<string, unknown>> | null {
  const script = document.getElementById('route-jsonld');
  return script ? (JSON.parse(script.textContent ?? '[]') as Array<Record<string, unknown>>) : null;
}

afterEach(() => {
  cleanup();
  document.getElementById('route-jsonld')?.remove();
});

describe('route JSON-LD', () => {
  it('injects one script per route and replaces it on navigation', () => {
    renderApp();
    expect(document.querySelectorAll('#route-jsonld')).toHaveLength(1);
    expect(jsonLd()?.map((node) => node['@type'])).toEqual(['SoftwareApplication', 'WebSite']);

    fireEvent.click(screen.getByRole('link', { name: 'Docs' }));
    expect(document.querySelectorAll('#route-jsonld')).toHaveLength(1);
    expect(jsonLd()).toEqual([
      { '@context': 'https://schema.org', '@type': 'TechArticle', headline: 'Docs' },
    ]);

    fireEvent.click(screen.getByRole('link', { name: 'Plain' }));
    expect(document.getElementById('route-jsonld')).toBeNull();
  });
});
