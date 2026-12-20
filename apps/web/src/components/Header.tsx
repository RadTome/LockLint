import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Github } from './Icons';
import { Logo } from './Logo';
import { REPO_URL } from '../lib/site';

const NAV = [
  { to: '/analyzer', label: 'Analyzer' },
  { to: '/rules', label: 'Rules' },
  { to: '/docs', label: 'Docs' },
];

// The guide library is static HTML generated outside the SPA router.
const GUIDES_URL = `${import.meta.env.BASE_URL}guides/`;

export function Header() {
  const [open, setOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-canvas/85 backdrop-blur-md">
      <div className="container-page flex h-16 items-center justify-between gap-4">
        <Logo />
        <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `rounded-lg px-3 py-2 text-sm font-medium transition ${
                  isActive ? 'bg-surface-2 text-fg' : 'text-muted hover:bg-surface-2/70 hover:text-fg'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
          <a
            href={GUIDES_URL}
            className="rounded-lg px-3 py-2 text-sm font-medium text-muted transition hover:bg-surface-2/70 hover:text-fg"
          >
            Guides
          </a>
        </nav>
        <div className="hidden items-center gap-2 md:flex">
          <a href={REPO_URL} className="btn-quiet" aria-label="LockLint on GitHub">
            <Github className="h-4 w-4" />
            GitHub
          </a>
          <Link to="/analyzer" className="btn-primary !py-2 !text-xs">
            Scan a migration
          </Link>
        </div>
        <button
          type="button"
          className="btn-ghost !p-2 md:hidden"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="mobile-nav"
          onClick={() => setOpen((value) => !value)}
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            {open ? (
              <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
            ) : (
              <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
            )}
          </svg>
        </button>
      </div>
      {open ? (
        <div id="mobile-nav" className="border-t border-line bg-canvas md:hidden">
          <nav className="container-page flex flex-col gap-1 py-3" aria-label="Mobile navigation">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `rounded-lg px-3 py-2.5 text-sm font-medium ${
                    isActive ? 'bg-surface-2 text-fg' : 'text-muted hover:text-fg'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
            <a href={GUIDES_URL} className="rounded-lg px-3 py-2.5 text-sm font-medium text-muted hover:text-fg">
              Guides
            </a>
            <a href={REPO_URL} className="rounded-lg px-3 py-2.5 text-sm font-medium text-muted hover:text-fg">
              GitHub
            </a>
            <Link to="/analyzer" className="btn-primary mt-2">
              Scan a migration
            </Link>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
