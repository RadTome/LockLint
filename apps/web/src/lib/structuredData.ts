import { RULES } from '@locklint/engine';

/** A schema.org node ready to embed as application/ld+json. */
export type JsonLdNode = Record<string, unknown> & { '@context': 'https://schema.org'; '@type': string };

const REPO_URL = 'https://github.com/RadToMe/LockLint';
const ORGANIZATION = { '@type': 'Organization', name: 'LockLint contributors', url: REPO_URL };
const DEFAULT_SITE = 'https://radtome.github.io/LockLint';

/** Absolute deployment root, including a subpath base when one is configured. */
export function siteUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_SITE;
  return `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}`;
}

export function softwareApplication(site: string): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'LockLint',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Any',
    url: `${site}/`,
    description:
      'Lock-aware static analysis for Postgres migrations: browser analyzer, CLI, GitHub Action and TypeScript engine.',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    isAccessibleForFree: true,
    license: 'https://opensource.org/license/mit',
    author: ORGANIZATION,
  };
}

export function webSite(site: string): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'LockLint',
    url: `${site}/`,
    description:
      'Free, open-source, private Postgres migration analyzer with lock-aware findings and safe rewrites.',
    inLanguage: 'en',
    publisher: ORGANIZATION,
  };
}

export function docsArticle(site: string): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: 'LockLint documentation',
    description:
      'Install LockLint, run the CLI, wire the GitHub Action, configure policy and baselines, and use the engine as a library.',
    url: `${site}/docs`,
    inLanguage: 'en',
    proficiencyLevel: 'Beginner',
    author: ORGANIZATION,
    publisher: ORGANIZATION,
  };
}

export function docsFaqPage(faqs: ReadonlyArray<readonly [string, string]>): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(([question, answer]) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
}

export function rulesItemList(site: string): JsonLdNode {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'LockLint Postgres migration rules',
    numberOfItems: RULES.length,
    itemListElement: RULES.map((rule, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: `${rule.id} ${rule.title}`,
      url: `${site}/rules/${rule.slug}`,
    })),
  };
}

export function ruleBreadcrumb(site: string, ruleSlug: string): JsonLdNode | null {
  const rule = RULES.find((item) => item.slug === ruleSlug);
  if (!rule) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${site}/` },
      { '@type': 'ListItem', position: 2, name: 'Rules', item: `${site}/rules` },
      { '@type': 'ListItem', position: 3, name: `${rule.id} ${rule.title}`, item: `${site}/rules/${rule.slug}` },
    ],
  };
}
