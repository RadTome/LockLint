import { Link } from 'react-router-dom';
import { CodeBlock } from '../components/CodeBlock';
import { Github, Terminal } from '../components/Icons';
import { useMeta } from '../lib/useMeta';

const NAV = [
  ['quickstart', 'Quickstart'],
  ['cli', 'CLI'],
  ['github-action', 'GitHub Action'],
  ['api', 'HTTP API'],
  ['policy', 'Policy config'],
  ['plans', 'Plans & keys'],
  ['support', 'Support'],
] as const;

const SCAN_RESPONSE = `{
  "schemaVersion": 1,
  "engineVersion": "0.1.0",
  "summary": {
    "score": 65,
    "grade": "C",
    "counts": { "critical": 1, "high": 0, "medium": 1, "low": 0, "info": 0 },
    "riskiestLock": "ACCESS EXCLUSIVE",
    "passesPolicy": false,
    "policyViolations": ["MS001"],
    "estimatedRisk": "high"
  },
  "findings": [
    {
      "ruleId": "MS001",
      "severity": "critical",
      "title": "ADD COLUMN NOT NULL without a default",
      "line": 1,
      "lock": { "level": "ACCESS EXCLUSIVE", "blocksWrites": true, "duration": "scan" },
      "rewrite": "ALTER TABLE users ADD COLUMN plan text; ..."
    }
  ]
}`;

const POLICY = `{
  "failOn": "high",
  "postgresVersion": 15,
  "tableSizeHint": "large",
  "rules": {
    "MS024": "off",
    "MS019": "warn",
    "MS007": "error"
  }
}`;

const ACTION = `name: Migration safety
on:
  pull_request:
    paths: ["db/**/*.sql"]

jobs:
  migrasafe:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run build:engine && npm run build:cli
      - name: Check every migration
        run: |
          status=0
          for f in db/migrate/*.sql; do
            node packages/cli/dist/cli.js check "$f" \\
              --format sarif > "migrasafe-$(basename "$f").sarif" || status=$?
          done
          exit $status
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: .`;

export function DocsPage() {
  useMeta(
    'Documentation — MigraSafe CLI, API, policy and GitHub Action',
    'Integrate MigraSafe into CI: CLI usage, HTTP API, API keys, quotas, policy configuration, SARIF uploads and the GitHub Action recipe.',
  );

  return (
    <div className="container-page py-10 lg:grid lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-10">
      <aside className="mb-8 lg:mb-0">
        <div className="lg:sticky lg:top-24">
          <p className="text-[11px] font-bold uppercase tracking-wider text-faint">On this page</p>
          <nav className="mt-3 flex flex-wrap gap-1.5 lg:flex-col lg:gap-0.5" aria-label="Docs sections">
            {NAV.map(([id, label]) => (
              <a
                key={id}
                href={`#${id}`}
                className="rounded-lg px-2.5 py-2 text-xs font-medium text-muted transition hover:bg-surface-2 hover:text-fg"
              >
                {label}
              </a>
            ))}
          </nav>
          <div className="mt-5 hidden rounded-xl border border-line bg-surface/60 p-3 lg:block">
            <p className="text-[11px] leading-5 text-muted">Need a key? Start a plan, then claim it from the checkout success page.</p>
            <Link to="/pricing" className="link mt-2 inline-block text-[11px] font-semibold">
              View pricing →
            </Link>
          </div>
        </div>
      </aside>

      <article className="min-w-0 space-y-12">
        <header>
          <p className="eyebrow">Documentation</p>
          <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-fg sm:text-4xl">Build the gate.</h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-muted">
            The browser analyzer needs no setup. Everything below is for automating the same check in CI,
            scripts, or your own tooling.
          </p>
        </header>

        <section id="quickstart" className="scroll-mt-24">
          <h2 className="text-xl font-bold text-fg">Quickstart</h2>
          <p className="prose-migra mt-2">
            Paste a Postgres migration into the <Link to="/analyzer" className="link">analyzer</Link>. It runs
            locally, shows findings with lock modes, and generates safe rewrites. Nothing is uploaded.
          </p>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <CodeBlock code={'ALTER TABLE users ADD COLUMN plan text NOT NULL;'} title="danger.sql" />
            <CodeBlock
              code={`ALTER TABLE users ADD COLUMN plan text;
-- backfill in batches…
ALTER TABLE users ADD CONSTRAINT users_plan_nn
  CHECK (plan IS NOT NULL) NOT VALID;
ALTER TABLE users VALIDATE CONSTRAINT users_plan_nn;
ALTER TABLE users ALTER COLUMN plan SET NOT NULL;`}
              title="safer.sql"
            />
          </div>
        </section>

        <section id="cli" className="scroll-mt-24">
          <h2 className="flex items-center gap-2 text-xl font-bold text-fg">
            <Terminal className="h-5 w-5 text-accent" /> CLI
          </h2>
          <p className="prose-migra mt-2">
            The CLI is part of this repository and runs on Node 20+. Build it once, then use it anywhere:
          </p>
          <CodeBlock
            className="mt-4"
            language="bash"
            title="terminal"
            code={`npm run build:cli

# human-readable report, exit code 1 if policy fails
node packages/cli/dist/cli.js check db/migrate/042_add_plan.sql

# machine outputs
node packages/cli/dist/cli.js check migration.sql --format json
node packages/cli/dist/cli.js check migration.sql --format markdown
node packages/cli/dist/cli.js check migration.sql --format sarif > migrasafe.sarif

# context and policy
node packages/cli/dist/cli.js check migration.sql --pg 15 --size large
node packages/cli/dist/cli.js check migration.sql --fail-on critical
node packages/cli/dist/cli.js check migration.sql --policy policy.json --fix

# list every rule
node packages/cli/dist/cli.js rules`}
          />
          <p className="prose-migra mt-3">
            Exit codes: <code>0</code> passed, <code>1</code> policy failure, <code>2</code> usage or IO error.
            To expose it as <code>migrasafe</code>, run <code>npm link</code> inside <code>packages/cli</code>.
          </p>
        </section>

        <section id="github-action" className="scroll-mt-24">
          <h2 className="flex items-center gap-2 text-xl font-bold text-fg">
            <Github className="h-5 w-5 text-accent" /> GitHub Action
          </h2>
          <p className="prose-migra mt-2">
            Run the CLI on every migration in a pull request and upload SARIF to GitHub code scanning:
          </p>
          <CodeBlock className="mt-4" code={ACTION} language="yaml" title=".github/workflows/migrasafe.yml" />
          <p className="prose-migra mt-3">
            For a hosted gate instead of local CLI, replace the check step with a <code>curl</code> call to{' '}
            <code>/api/scan</code> using a Pro or Team API key and parse <code>summary.passesPolicy</code>.
          </p>
        </section>

        <section id="api" className="scroll-mt-24">
          <h2 className="text-xl font-bold text-fg">HTTP API</h2>
          <p className="prose-migra mt-2">
            Base URL <code>https://migrasafe.dev/api</code>. Authenticated routes use{' '}
            <code>Authorization: Bearer msafe_…</code>. Bodies are JSON, max 128 KB. Customer SQL is analyzed
            in memory and never persisted.
          </p>
          <CodeBlock
            className="mt-4"
            language="bash"
            title="curl"
            code={`curl -sS https://migrasafe.dev/api/scan \\
  -H "Authorization: Bearer $MIGRASAFE_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "sql": "ALTER TABLE users ADD COLUMN plan text NOT NULL;",
    "options": { "postgresVersion": 15, "tableSizeHint": "large", "policy": { "failOn": "high" } }
  }'`}
          />
          <CodeBlock className="mt-3" code={SCAN_RESPONSE} language="json" title="200 response (abridged)" maxHeight="360px" />
          <div className="mt-5 overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="border-b border-line bg-surface-2/60 text-[10px] uppercase tracking-wider text-faint">
                <tr>
                  <th className="px-3 py-2.5">Method</th>
                  <th className="px-3 py-2.5">Path</th>
                  <th className="px-3 py-2.5">Auth</th>
                  <th className="px-3 py-2.5">Purpose</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {[
                  ['GET', '/health', 'none', 'Service status'],
                  ['POST', '/scan', 'API key', 'Analyze SQL, consume quota'],
                  ['GET', '/license', 'API key', 'Plan, status and usage'],
                  ['POST', '/license/rotate', 'API key', 'Rotate the API key'],
                  ['POST', '/license/claim', 'session id', 'Exchange a paid checkout for a key'],
                  ['POST', '/checkout', 'none', 'Create a Stripe Checkout session'],
                  ['POST', '/checkout/portal', 'API key', 'Open the Stripe billing portal'],
                  ['POST', '/stripe/webhook', 'Stripe signature', 'Subscription lifecycle'],
                ].map((row) => (
                  <tr key={`${row[0]}-${row[1]}`}>
                    <td className="px-3 py-2.5 font-mono text-fg">{row[0]}</td>
                    <td className="px-3 py-2.5 font-mono text-muted">{row[1]}</td>
                    <td className="px-3 py-2.5 text-muted">{row[2]}</td>
                    <td className="px-3 py-2.5 text-muted">{row[3]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="prose-migra mt-3">
            Errors use <code>{'{ "error": { "code": "UNAUTHORIZED", "message": "…" } }'}</code>. Common codes:{' '}
            <code>UNAUTHORIZED</code>, <code>PAYMENT_REQUIRED</code>, <code>QUOTA_EXCEEDED</code>,{' '}
            <code>RATE_LIMITED</code>, <code>BAD_REQUEST</code>, <code>PAYLOAD_TOO_LARGE</code>.
          </p>
        </section>

        <section id="policy" className="scroll-mt-24">
          <h2 className="text-xl font-bold text-fg">Policy configuration</h2>
          <p className="prose-migra mt-2">
            Policy is shared by the CLI (<code>--policy policy.json</code>) and the API (<code>options.policy</code>).
            Rule overrides are <code>off</code>, <code>warn</code>, or <code>error</code>. A <code>warn</code>{' '}
            finding stays visible but never fails the gate; <code>error</code> always fails it.
          </p>
          <CodeBlock className="mt-4" code={POLICY} language="json" title="policy.json" />
          <p className="prose-migra mt-3">
            <code>failOn</code> defaults to <code>high</code>. <code>tableSizeHint</code> escalates slow
            operations on large tables, it does not change lock modes.
          </p>
        </section>

        <section id="plans" className="scroll-mt-24">
          <h2 className="text-xl font-bold text-fg">Plans & keys</h2>
          <div className="prose-migra mt-2 space-y-3">
            <p>
              Pro is <strong>$29/mo</strong> with 5,000 scans and one key. Team is <strong>$99/mo</strong>{' '}
              with 50,000 scans and up to five keys. Quotas reset on the first of each month (UTC).
            </p>
            <p>
              Checkout returns a <code>session_id</code> in the success URL; the claim page exchanges it for
              your API key. The key is shown once and stored server-side only as a SHA-256 hash. Keep it in a
              secret manager, not in the repository.
            </p>
            <p>
              Authenticated responses include <code>X-RateLimit-Limit</code>,{' '}
              <code>X-RateLimit-Remaining</code> and <code>X-RateLimit-Reset</code>. Manage billing from the{' '}
              <Link to="/account" className="link">account page</Link>.
            </p>
          </div>
        </section>

        <section id="support" className="scroll-mt-24">
          <h2 className="text-xl font-bold text-fg">Support</h2>
          <p className="prose-migra mt-2">
            Support is documentation-first by design. If something is broken or your account needs help, email{' '}
            <a href="mailto:support@migrasafe.dev" className="link">support@migrasafe.dev</a> with your key prefix
            (never the full key) and the request details. Security reports go to{' '}
            <a href="mailto:security@migrasafe.dev" className="link">security@migrasafe.dev</a>.
          </p>
        </section>
      </article>
    </div>
  );
}
