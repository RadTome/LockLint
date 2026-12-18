import { Link } from 'react-router-dom';
import { useMeta } from '../lib/useMeta';

export function TermsPage() {
  useMeta('Terms & license — LockLint', 'LockLint is MIT licensed and provided as-is. Static analysis is advisory, not a guarantee.');
  return (
    <div className="container-page py-10">
      <div className="mx-auto max-w-3xl">
        <p className="eyebrow">Legal</p>
        <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-fg">Terms & license</h1>
        <p className="mt-2 text-xs text-faint">Last updated: December 17, 2026</p>

        <div className="prose-migra mt-8 space-y-6">
          <section>
            <h2 className="text-lg font-bold text-fg">1. MIT license</h2>
            <p className="mt-2">
              LockLint is released under the MIT license. You may use, copy, modify, merge, publish,
              distribute, sublicense and sell copies of the software, provided the copyright notice and
              permission notice are included. The full text is in the <code>LICENSE</code> file of the
              repository.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">2. No warranty</h2>
            <p className="mt-2">
              The software is provided “as is”, without warranty of any kind, express or implied. Static
              analysis is advisory: it cannot prove a migration is safe, and lock durations are heuristic.
              You remain responsible for testing migrations, backups, rollback plans and production changes.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">3. Limitation of liability</h2>
            <p className="mt-2">
              In no event shall the authors or copyright holders be liable for any claim, damages or other
              liability arising from, out of, or in connection with the software or its use.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">4. Contact</h2>
            <p className="mt-2">
              Open an issue in the repository. See the <Link to="/privacy">privacy page</Link> for data
              handling.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
