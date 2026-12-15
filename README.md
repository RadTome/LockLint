# MigraSafe

**Catch the Postgres migration that will lock production before it merges.**

MigraSafe is a lock-aware static analyzer for Postgres migrations. Paste SQL in the browser and get findings with lock modes, severity, a risk score, and safe multi-step rewrites. The same deterministic engine powers a CLI and a paid CI API.

```
┌──────────────── browser (free) ────────────────┐
│ React + Vite + shared engine (runs locally)     │
└────────────────────────────────────────────────┘
┌──────────────── Cloudflare Worker ──────────────┐
│ static assets + /api (licenses, quotas, Stripe) │
│ KV: license hashes, usage, idempotency          │
└────────────────────────────────────────────────┘
```

## What is in the box

| Path | Purpose |
| --- | --- |
| `packages/engine` | Pure TS parser, 30 rules, lock model, policy, scoring, rewrites, Markdown/SARIF |
| `packages/cli` | CI checker with `pretty/json/markdown/sarif` and exit codes |
| `apps/web` | React 19 + Vite + Tailwind SPA, analyzer, pricing, account, docs |
| `apps/api` | Cloudflare Worker: API-key auth, quotas, Stripe Checkout/webhooks, KV |
| `scripts/generate-seo.mjs` | Builds 60 static guides, sitemap, robots and llms.txt |
| `scripts/e2e-smoke.mjs` | Serves the production build and verifies 800+ deployment invariants |

Read the strategy and design: [`VENTURE_THESIS.md`](./VENTURE_THESIS.md), [`SPEC.md`](./SPEC.md), [`ACCEPTANCE.md`](./ACCEPTANCE.md), [`STATE.md`](./STATE.md), [`HUMAN_ACTIONS.md`](./HUMAN_ACTIONS.md).

## Quickstart

```bash
npm install
npm run build:engine   # engine dist is consumed by the CLI and SEO generator
npm run seo            # optional for dev; generates static guides
npm run dev            # http://localhost:5173
```

Everything above needs no database, account or API key.

### Test and verify

```bash
npm test          # 207 tests: engine, API, CLI, web
npm run typecheck # all four workspaces
npm run build     # engine → SEO → web → API typecheck → CLI
npm run e2e       # serves apps/web/dist and checks every deployed page
npm run verify    # all of the above in order
```

### CLI

```bash
npm run build:cli
node packages/cli/dist/cli.js check db/migrate/042_add_plan.sql
node packages/cli/dist/cli.js check migration.sql --format sarif > migrasafe.sarif
node packages/cli/dist/cli.js check migration.sql --size large --fail-on high
node packages/cli/dist/cli.js rules
```

Exit codes: `0` passed, `1` policy failure, `2` usage/IO error.

### API (local mocks included in tests)

The Worker lives in `apps/api`. `wrangler.toml` contains placeholder KV ids; see [`HUMAN_ACTIONS.md`](./HUMAN_ACTIONS.md) for the exact Cloudflare and Stripe setup. The API is fully unit/integration tested against an in-memory KV and mocked Stripe, so product work does not block on external accounts.

```bash
cd apps/api
npx wrangler dev   # requires Cloudflare login for real KV; tests need no account
```

## Design constraints

- **Zero paid infrastructure required to operate:** Cloudflare free tier + Stripe transaction fees. No database server, no email provider, no auth SaaS, no LLM API.
- **Private by construction:** the free analyzer is browser-only; the API never stores customer SQL.
- **No support-heavy onboarding:** API keys are issued at checkout, billing is self-serve via Stripe, docs cover integration.
- **Deterministic:** same SQL + options → same report. No clock or network in the engine.

## Security notes

- The analyzer never executes SQL and never connects to a database.
- API keys are 192-bit random values, stored server-side only as SHA-256 hashes.
- Stripe webhooks are verified with HMAC-SHA256, a 300s replay window and event-id idempotency.
- Secrets belong in Wrangler secrets, never in the repository. `.env` is gitignored; `.env.example` has placeholders.

## License

Proprietary. All rights reserved.
