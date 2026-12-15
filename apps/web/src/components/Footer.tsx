import { Link } from 'react-router-dom';
import { Logo } from './Logo';

const COLUMNS = [
  {
    title: 'Product',
    links: [
      { to: '/analyzer', label: 'Migration analyzer' },
      { to: '/rules', label: 'Rule catalog' },
      { to: '/pricing', label: 'Pricing' },
      { to: '/account', label: 'Account' },
    ],
  },
  {
    title: 'Developers',
    links: [
      { to: '/docs', label: 'API & CLI docs' },
      { to: '/docs#github-action', label: 'GitHub Action' },
      { to: '/docs#policy', label: 'Policy config' },
      { to: '/rules', label: 'Lock reference' },
    ],
  },
  {
    title: 'Company',
    links: [
      { to: '/privacy', label: 'Privacy' },
      { to: '/terms', label: 'Terms' },
      { to: '/docs#support', label: 'Support' },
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
            Lock-aware static analysis for Postgres migrations. Your SQL stays in your browser unless you
            choose the CI API.
          </p>
          <p className="mt-5 text-xs text-faint">No database connection. No customer SQL stored.</p>
        </div>
        {COLUMNS.map((column) => (
          <div key={column.title}>
            <h2 className="text-xs font-bold uppercase tracking-wider text-fg">{column.title}</h2>
            <ul className="mt-4 space-y-2.5">
              {column.links.map((link) => (
                <li key={link.label}>
                  <Link to={link.to} className="text-sm text-muted transition hover:text-fg">
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-line/70">
        <div className="container-page flex flex-col gap-2 py-5 text-xs text-faint sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} MigraSafe. Built for people who are on call.</p>
          <p className="font-mono">Postgres 12–18 · deterministic · zero infrastructure</p>
        </div>
      </div>
    </footer>
  );
}
