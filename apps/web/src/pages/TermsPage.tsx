import { Link } from 'react-router-dom';
import { useMeta } from '../lib/useMeta';

export function TermsPage() {
  useMeta('Terms — MigraSafe', 'Terms of service for the MigraSafe migration analyzer and CI API.');
  return (
    <div className="container-page py-10">
      <div className="mx-auto max-w-3xl">
        <p className="eyebrow">Legal</p>
        <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-fg">Terms of service</h1>
        <p className="mt-2 text-xs text-faint">Last updated: December 14, 2026</p>

        <div className="prose-migra mt-8 space-y-6">
          <section>
            <h2 className="text-lg font-bold text-fg">1. The service</h2>
            <p className="mt-2">
              MigraSafe provides static analysis of SQL migrations, a browser workbench, a CLI and a hosted API.
              It produces advisory reports. It does not connect to your database and does not execute SQL.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">2. No warranty</h2>
            <p className="mt-2">
              The service is provided “as is” and “as available”, without warranties of any kind. Static analysis
              cannot prove a migration is safe, and lock estimates are heuristic. You remain responsible for
              testing migrations, backups, rollback plans, and production changes.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">3. Accounts, keys and plans</h2>
            <p className="mt-2">
              Paid access is delivered as an API key tied to a Stripe subscription. Keep keys secret. You are
              responsible for activity under your key. Plans renew automatically until canceled in the billing
              portal. Quotas are described on the pricing page and may be enforced on a best-effort basis.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">4. Acceptable use</h2>
            <p className="mt-2">
              Do not attempt to break authentication, exceed quotas by creating abusive numbers of keys, attack
              the service, resell access without permission, or submit unlawful content. We may suspend keys for
              abuse or non-payment.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">5. Limitation of liability</h2>
            <p className="mt-2">
              To the maximum extent permitted by law, MigraSafe is not liable for indirect, incidental, special,
              consequential, or punitive damages, or for lost profits, data, or business interruption arising
              from use of the service. Our total liability is limited to the amount you paid in the twelve
              months before the claim.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">6. Changes</h2>
            <p className="mt-2">
              We may update these terms or the service. Material changes will be reflected by the date above.
              Continued use after changes constitutes acceptance.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">7. Contact</h2>
            <p className="mt-2">
              <a href="mailto:support@migrasafe.dev">support@migrasafe.dev</a>. See our{' '}
              <Link to="/privacy">privacy policy</Link> for data handling.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
