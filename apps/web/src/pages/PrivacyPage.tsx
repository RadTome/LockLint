import { Link } from 'react-router-dom';
import { useMeta } from '../lib/useMeta';

export function PrivacyPage() {
  useMeta('Privacy — LockLint', 'LockLint runs entirely in your browser: no accounts, no cookies, no analytics, no SQL upload.');
  return (
    <div className="container-page py-10">
      <div className="mx-auto max-w-3xl">
        <p className="eyebrow">Legal</p>
        <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-fg">Privacy</h1>
        <p className="mt-2 text-xs text-faint">Last updated: December 17, 2026</p>

        <div className="prose-migra mt-8 space-y-6">
          <section>
            <h2 className="text-lg font-bold text-fg">The short version</h2>
            <p className="mt-2">
              The analyzer runs entirely in your browser. Your SQL never leaves the page. There is no account,
              no backend, no cookie, and no analytics or advertising tracker in this app.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">SQL and analysis</h2>
            <p className="mt-2">
              Analysis is performed locally by the LockLint engine shipped with the website. No request
              contains your migration SQL.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">Cookies and local storage</h2>
            <p className="mt-2">
              No cookies are set by the app. Shared analyzer links encode the SQL in the URL fragment, which is
              never sent to a server; it stays in your browser history until you clear it.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">Hosting</h2>
            <p className="mt-2">
              The site is served as static files. Like any web server, the hosting provider may process
              standard request metadata (IP address, time, requested path) to deliver the page and protect
              against abuse. That metadata never includes your migration SQL.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">Contact</h2>
            <p className="mt-2">
              Questions or concerns: open an issue in the repository. See also the{' '}
              <Link to="/terms">terms and license</Link>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
