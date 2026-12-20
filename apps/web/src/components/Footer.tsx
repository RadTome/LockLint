import { Link } from 'react-router-dom';
import { Logo } from './Logo';
import { REPO_URL } from '../lib/site';

interface FooterLink {
  label: string;
  to?: string;
  href?: string;
}

const COLUMNS: Array<{ title: string; links: FooterLink[] }> = [
  {
    title: 'Product',
    links: [
      { to: '/analyzer', label: 'Migration analyzer' },
      { to: '/rules', label: 'Rule catalog' },
      { href: `${import.meta.env.BASE_URL}guides/`, label: 'Guides' },
      { to: '/docs', label: 'Documentation' },
    ],
  },
  {
    title: 'Developers',
    links: [
      { to: '/docs#cli', label: 'CLI' },
      { to: '/docs#github-action', label: 'GitHub Action' },
      { to: '/docs#config', label: 'Policy config' },
      { to: '/rules', label: 'Lock reference' },
    ],
  },
  {
    title: 'Project',
    links: [
      { to: '/privacy', label: 'Privacy' },
      { to: '/terms', label: 'Terms' },
      { href: `${REPO_URL}/blob/main/LICENSE`, label: 'MIT license' },
      { href: `${REPO_URL}/blob/main/CONTRIBUTING.md`, label: 'Contributing' },
    ],
  },
];

export function Footer() {
  return (
    <footer className="mt-24 border-t border-line/80 bg-surface/40">
      <div className="container-page grid gap-10 py-12 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm leading-6 text-muted">
            Free, open-source, lock-aware static analysis for Postgres migrations. MIT licensed.
          </p>
          <p className="mt-5 text-xs text-faint">No database connection. Your SQL never leaves the page.</p>
        </div>
        {COLUMNS.map((column) => (
          <div key={column.title}>
            <h2 className="text-xs font-bold uppercase tracking-wider text-fg">{column.title}</h2>
            <ul className="mt-4 space-y-2.5">
              {column.links.map((link) => (
                <li key={link.label}>
                  {link.href ? (
                    <a href={link.href} className="text-sm text-muted transition hover:text-fg">
                      {link.label}
                    </a>
                  ) : (
                    <Link to={link.to!} className="text-sm text-muted transition hover:text-fg">
                      {link.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-line/70">
        <div className="container-page flex flex-col gap-2 py-5 text-xs text-faint sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} LockLint. Built for people who are on call.</p>
          <p className="font-mono">Postgres 9–18 · deterministic · MIT</p>
        </div>
      </div>
    </footer>
  );
}
