import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { RULES } from '@locklint/engine';
import { AppRoutes } from './App';
import { FAQS } from './pages/DocsPage';
import {
  docsArticle,
  docsFaqPage,
  ruleBreadcrumb,
  rulesItemList,
  softwareApplication,
  webSite,
} from './lib/structuredData';
import type { JsonLdNode } from './lib/structuredData';

/**
 * Build-time prerender entry.
 *
 * Every route is rendered to static HTML so GitHub Pages (and crawlers that do
 * not execute JavaScript) get real content and per-route metadata. The SPA
 * boots on top of the markup; it does not hydrate it.
 */

export interface PrerenderRoute {
  path: string;
  title: string;
  description: string;
}

const STATIC_ROUTES: PrerenderRoute[] = [
  {
    path: '/',
    title: 'LockLint — Catch dangerous Postgres migrations before they lock production',
    description:
      'Free, open-source, private Postgres migration analyzer. Detect ACCESS EXCLUSIVE locks, table rewrites, and unsafe DDL, get safe rewrites, and gate CI with the CLI or GitHub Action.',
  },
  {
    path: '/analyzer',
    title: 'Migration Analyzer — LockLint',
    description:
      'Paste a Postgres migration and get lock-aware findings, a risk score, safe rewrites, and JSON/Markdown/SARIF reports. Runs entirely in your browser.',
  },
  {
    path: '/rules',
    title: 'Postgres migration rule catalog — LockLint',
    description:
      'Every lock-aware rule for Postgres migrations: table rewrites, ACCESS EXCLUSIVE locks, foreign keys, indexes, backfills, renames, and more.',
  },
  {
    path: '/docs',
    title: 'Documentation — LockLint CLI, GitHub Action, engine and configuration',
    description:
      'Install LockLint, run the CLI, wire the GitHub Action with SARIF uploads, configure policy and baselines, suppress findings, and use the engine as a TypeScript library.',
  },
  {
    path: '/privacy',
    title: 'Privacy — LockLint',
    description: 'LockLint runs entirely in your browser: no accounts, no cookies, no analytics, no SQL upload.',
  },
  {
    path: '/terms',
    title: 'Terms & license — LockLint',
    description: 'LockLint is MIT licensed and provided as-is. Static analysis is advisory, not a guarantee.',
  },
];

export const PRERENDER_ROUTES: PrerenderRoute[] = [
  ...STATIC_ROUTES,
  ...RULES.map((rule) => ({
    path: `/rules/${rule.slug}`,
    title: `${rule.id} ${rule.title} — LockLint`,
    description: rule.summary,
  })),
];

/** JSON-LD for a SPA route; injected into the prerendered HTML by scripts/prerender.mjs. */
export function jsonLdForRoute(path: string, site: string): JsonLdNode[] {
  if (path === '/') return [softwareApplication(site), webSite(site)];
  if (path === '/docs') return [docsArticle(site), docsFaqPage(FAQS)];
  if (path === '/rules') return [rulesItemList(site)];
  const match = /^\/rules\/([^/]+)$/.exec(path);
  if (match) {
    const breadcrumb = ruleBreadcrumb(site, match[1]!);
    return breadcrumb ? [breadcrumb] : [];
  }
  return [];
}

export function renderRoute(path: string): string {
  const base = (import.meta.env.BASE_URL ?? '/').replace(/\/$/, '');
  const basename = base || '/';
  return renderToString(
    <MemoryRouter basename={basename} initialEntries={[`${base}${path}`]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}
