# ACCEPTANCE — MigraSafe

Status: **all criteria verified** on 2026-12-14.

Verification commands (all exit `0`):

```bash
npm test          # 207 tests, 26 files
npm run typecheck # engine, api, cli, web
npm run build     # engine → SEO → web → API typecheck → CLI
npm run e2e       # 871 checks against the served production build
```

Legend: `[x]` verified. Evidence names reference the automated test file or command output.

## Core product utility

- [x] **AC-01 Browser analysis is fully local.** The analyzer imports `@migrasafe/engine` and performs no network call; no API key or server is needed. Evidence: `apps/web/src/pages/AnalyzerPage.tsx`, `apps/web/test/analyzer.test.tsx` (runs with no fetch stub).
- [x] **AC-02 The catalog contains 30 unique rules.** IDs `MS001–MS030`, unique slugs, valid severities, non-empty rationale/examples/keywords. Evidence: `packages/engine/test/catalog.test.ts`.
- [x] **AC-03 Every rule triggers on a representative migration.** Evidence: `packages/engine/test/rules.test.ts` (30 positive cases).
- [x] **AC-04 Safe variants do not trigger their rule.** Evidence: `packages/engine/test/rules.test.ts` (16 negative cases).
- [x] **AC-05 The parser handles real SQL edge cases.** Semicolons in strings/identifiers, doubled quotes, dollar-quoted function bodies, nested block comments, comment-only input, multiple statements per line, CRLF and leading-comment line mapping. Evidence: `packages/engine/test/parser.test.ts`.
- [x] **AC-06 Multi-action ALTER TABLE is analyzed per action.** Evidence: `packages/engine/test/operations.test.ts`, MS030 case.
- [x] **AC-07 Transaction context is tracked.** Statements after `BEGIN` are marked as in-transaction, and `CONCURRENTLY` inside one raises MS006 (including DROP INDEX). Evidence: `parser.test.ts`, `rules.test.ts`.
- [x] **AC-08 Default volatility is classified.** `gen_random_uuid()`, `random()`, `nextval()`, unknown functions → volatile; `now()`, literals, quoted expressions → not volatile. Evidence: `operations.test.ts`.
- [x] **AC-09 Findings are actionable.** Each includes severity, rule id, line, table/column, message, lock metadata, suggestion and (where possible) a generated rewrite. Evidence: `rules.test.ts` “generates a safe rewrite…”, “attaches lock metadata…”.
- [x] **AC-10 Scoring is deterministic and bounded.** 0–100, grades A–F, per-statement diminishing penalties, identical input → identical report. Evidence: `score.test.ts`, `analyze.test.ts`.
- [x] **AC-11 Table-size hints escalate slow operations.** A high finding becomes critical on a large table and the message names the hint. Evidence: `rules.test.ts`.
- [x] **AC-12 Postgres version changes version-specific rulings.** MS024 is critical pre-11 and info on 11+. Evidence: `rules.test.ts`.
- [x] **AC-13 Policy engine is complete.** Default failOn high; `failOn` override; per-rule `off`/`warn`/`error`; `never`; warn never fails; error always fails; violations deduplicated by rule. Evidence: `packages/engine/test/policy.test.ts`.
- [x] **AC-14 Report formats are valid.** Markdown contains score, findings, rewrites, policy; SARIF parses as 2.1.0 with rule metadata and results. Evidence: `packages/engine/test/format.test.ts`.
- [x] **AC-15 Empty and comment-only input is safe.** Score 100/A, no findings, no crash. Evidence: `analyze.test.ts`.

## CLI

- [x] **AC-16 CLI exit codes are correct.** `0` pass, `1` policy failure, `2` usage/IO error. Evidence: `packages/cli/test/cli.test.ts`.
- [x] **AC-17 CLI supports all output modes and flags.** `pretty|json|markdown|sarif`, `--fix`, `--no-info`, `--quiet`, `--policy`, `--fail-on`, `--pg`, `--size`. Evidence: `cli.test.ts`.
- [x] **AC-18 `migrasafe rules` lists all 30 rules.** Evidence: `cli.test.ts`.

## API, billing and security

- [x] **AC-19 Health endpoint works.** `GET /api/health` returns `{ ok: true, engineVersion, schemaVersion }`. Evidence: `apps/api/test/router.test.ts`.
- [x] **AC-20 Scan authentication is enforced.** Missing/invalid key → 401; pending/canceled → 402; past_due gets grace. Evidence: `apps/api/test/scan.test.ts`.
- [x] **AC-21 Quotas are enforced and observable.** 429 at the plan limit, `X-RateLimit-*` headers, usage increments only on success. Evidence: `scan.test.ts`.
- [x] **AC-22 Customer SQL is never persisted.** KV contents after a scan do not contain the submitted table/column. Evidence: `scan.test.ts`.
- [x] **AC-23 API input validation is strict.** Content type, malformed JSON, empty SQL, >100 KB SQL, invalid pg/table-size/policy/includeInfo. Evidence: `scan.test.ts`.
- [x] **AC-24 License retrieval and rotation work.** `GET /api/license` returns plan/usage/features; rotation invalidates the old key immediately and the new key works. Evidence: `apps/api/test/license-routes.test.ts`.
- [x] **AC-25 Checkout sessions are correct.** Subscription mode, right price (monthly/annual), license metadata, success URL, client reference; pending license cleaned up when Stripe fails. Evidence: `apps/api/test/checkout.test.ts`.
- [x] **AC-26 Billing portal is protected and functional.** Requires auth and a Stripe customer; creates a portal session with the correct return URL. Evidence: `checkout.test.ts`.
- [x] **AC-27 Stripe signatures are verified correctly.** Valid accepted; tampered payload, wrong secret, expired timestamp and malformed headers rejected. Evidence: `apps/api/test/stripe.test.ts`.
- [x] **AC-28 Webhook lifecycle and replay protection work.** Checkout activation, subscription update (plan/status/period), cancellation, payment failure, unknown event acknowledgement, duplicate event id, malformed data. Evidence: `apps/api/test/webhook.test.ts`.
- [x] **AC-29 Claim flow is safe.** Validates session id, rejects unpaid/missing/expired claims, activates the license, returns the key idempotently for the same session. Evidence: `apps/api/test/claim.test.ts`.
- [x] **AC-30 API keys are stored hashed.** KV record contains no raw key; only SHA-256 hash and prefix. Evidence: `apps/api/test/licenses.test.ts`.
- [x] **AC-31 HTTP surface is hardened.** CORS allowlist (no arbitrary origin reflection), security headers, JSON 404s, 405 with Allow. Evidence: `router.test.ts`.
- [x] **AC-32 Rate limiting works.** Fixed-window limit blocks abuse and resets; absent KV binding degrades open. Evidence: `licenses.test.ts`.
- [x] **AC-33 No real secrets are tracked.** `.env.example` contains placeholders; tracked test fixtures use obviously fake values only; `.env` is gitignored. Evidence: `.env.example`, `.gitignore`.

## UI, UX and conversion

- [x] **AC-34 Landing page converts.** Hero, real live demo, failure modes, features, rule preview, workflow, pricing, FAQ and CTA render without crashing. Evidence: `apps/web/test/landing.test.tsx`.
- [x] **AC-35 Analyzer workbench is interactive.** Live re-analysis, clean state, sample loading, output tabs, share link, severity filter. Evidence: `apps/web/test/analyzer.test.tsx`.
- [x] **AC-36 Rule catalog is searchable and filterable.** 30 cards, search, severity filters, empty state and clear. Evidence: `apps/web/test/rules.test.tsx`.
- [x] **AC-37 Rule detail is useful and handles unknown slugs.** Lock behavior, before/after SQL, live findings, analyzer deep link, 404 state. Evidence: `apps/web/test/rule-detail.test.tsx`.
- [x] **AC-38 Pricing is complete.** Three plans, monthly/annual toggle, comparison table and FAQ. Evidence: `apps/web/test/pricing.test.tsx`.
- [x] **AC-39 Account page works.** Paste-to-load, auto-load from localStorage, bearer auth, usage display, API errors surfaced. Evidence: `apps/web/test/account.test.tsx`.
- [x] **AC-40 Checkout success flow works.** Claims the session, shows the key once, saves to browser, handles missing session and claim errors. Evidence: `apps/web/test/checkout-success.test.tsx`.
- [x] **AC-41 Mobile navigation is accessible.** Toggle button with `aria-expanded`, mobile nav landmark. Evidence: `apps/web/test/header.test.tsx`.
- [x] **AC-42 Share links are safe and robust.** URL-safe base64url, unicode round-trip, defaults for invalid options, rejects unsupported/oversized tokens. Evidence: `apps/web/test/share.test.ts`.
- [x] **AC-43 The API client is correct.** Posts plan/interval, sends bearer auth, claims sessions, maps error envelopes and network failures. Evidence: `apps/web/test/api.test.ts`.

## SEO, performance, build and operations

- [x] **AC-44 60 static guides are generated.** 30 rule pages + 30 practical guides, each with unique title/description, canonical, h1, TechArticle + FAQPage JSON-LD, internal links, analyzer CTA, substantial HTML, no JS or external CSS. Evidence: `npm run e2e`; `scripts/generate-seo.mjs`.
- [x] **AC-45 Sitemap, robots and llms.txt are correct.** 66 sitemap URLs (all resolve 200), robots references the sitemap and excludes account/checkout, llms.txt lists the guides. Evidence: `npm run e2e`.
- [x] **AC-46 SPA routing fallback works.** `/analyzer` serves the app shell from the built assets configuration. Evidence: `npm run e2e`, `apps/api/wrangler.toml`.
- [x] **AC-47 JavaScript budget is met.** Main bundle is **125.6 KB gzip**, below the 220 KB budget. Evidence: `npm run e2e`; Vite build output.
- [x] **AC-48 The full automated suite passes.** 207 tests across 26 files in engine, API, CLI and web. Evidence: `npm test`.
- [x] **AC-49 All four workspaces typecheck with zero errors.** Evidence: `npm run typecheck`.
- [x] **AC-50 The production build exits 0.** Engine, SEO, web (tsc + Vite), API typecheck and CLI. Evidence: `npm run build`.
- [x] **AC-51 Deployment configuration is complete.** Wrangler config includes Worker entry, static assets + SPA handling, KV bindings and required secrets documentation. Evidence: `apps/api/wrangler.toml`, `HUMAN_ACTIONS.md`.
- [x] **AC-52 Documentation covers the product.** README plus in-app docs for CLI, API, GitHub Action, policy, plans, keys and support. Evidence: `README.md`, `apps/web/src/pages/DocsPage.tsx`.
- [x] **AC-53 Operator handoff is actionable.** Ordered Cloudflare/Stripe/DNS/CI/SEO steps, exact commands, verification, 5 launch channels with ready copy, operations guardrails. Evidence: `HUMAN_ACTIONS.md`.
- [x] **AC-54 No third-party runtime APIs are required.** Client-side engine, own Worker/KV, Stripe for payments only; no LLM, email, auth or analytics vendors. Evidence: `SPEC.md`, dependency manifests.
- [x] **AC-55 Zero-infrastructure-cost architecture.** Static assets + edge API only; no database server, no containers, no paid tiers required at launch scale. Evidence: `SPEC.md` § 2–3, `VENTURE_THESIS.md` § 4.
