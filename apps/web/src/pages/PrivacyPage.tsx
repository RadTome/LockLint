import { Link } from 'react-router-dom';
import { useMeta } from '../lib/useMeta';

export function PrivacyPage() {
  useMeta('Privacy — MigraSafe', 'How MigraSafe handles SQL, API keys and billing data.');
  return (
    <div className="container-page py-10">
      <div className="mx-auto max-w-3xl">
        <p className="eyebrow">Legal</p>
        <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-fg">Privacy</h1>
        <p className="mt-2 text-xs text-faint">Last updated: December 14, 2026</p>

        <div className="prose-migra mt-8 space-y-6">
          <section>
            <h2 className="text-lg font-bold text-fg">The short version</h2>
            <p className="mt-2">
              The free analyzer runs entirely in your browser. Your SQL never leaves the page. If you use the
              hosted API, your SQL is analyzed in memory and is not stored. We do not run advertising
              trackers or sell data.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">SQL and analysis</h2>
            <p className="mt-2">
              <strong>Browser:</strong> analysis is performed locally by the MigraSafe engine shipped with the
              website. No request contains your migration SQL.
            </p>
            <p className="mt-2">
              <strong>API:</strong> authenticated requests are processed in a Cloudflare Worker to produce a
              report. Request bodies are not written to storage. Standard infrastructure logs may briefly
              contain request metadata (time, status, IP) but not the SQL body. Reports are returned to you
              and not retained by us.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">What we store</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>License records: plan, subscription status, a SHA-256 hash of your API key, its short prefix, and Stripe customer/subscription identifiers.</li>
              <li>Monthly scan counters keyed by license.</li>
              <li>Best-effort rate-limit counters for abuse prevention.</li>
              <li>Stripe event identifiers for webhook idempotency (30 days).</li>
            </ul>
            <p className="mt-2">
              We never store your full API key after checkout. If you lose it, it cannot be recovered; rotate it if you still have it saved.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">Cookies and local storage</h2>
            <p className="mt-2">
              No cookies are set by the app. If you click “save key to this browser”, your API key is stored in
              your browser’s <code>localStorage</code> until you remove it. You can clear it from the account page
              at any time.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">Payments</h2>
            <p className="mt-2">
              Payments are processed by Stripe. We do not receive or store card numbers. Stripe’s own privacy
              policy applies to payment data. We receive customer identifiers, subscription status, plan and
              billing dates.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">Processors</h2>
            <p className="mt-2">
              Cloudflare (hosting and edge compute) and Stripe (payments and billing). No analytics, advertising,
              or AI-training processors receive your SQL.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">Contact</h2>
            <p className="mt-2">
              Questions or deletion requests: <a href="mailto:privacy@migrasafe.dev">privacy@migrasafe.dev</a>.
              Include your key prefix, never the full key. See also our <Link to="/terms">terms</Link>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
