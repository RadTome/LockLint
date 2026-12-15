# STATE

Last updated: 2026-12-14
Phase: **5 of 5 — launch-ready** (autonomous build complete; operator actions remain)

## Current status

| Area | Status |
| --- | --- |
| Product | MigraSafe — Postgres migration safety analyzer + paid CI gate |
| Automated tests | **207 passing** across 26 files |
| Typecheck | **4/4 workspaces** pass |
| Production build | **passing** (engine → SEO → web → API typecheck → CLI) |
| End-to-end smoke | **871 checks** against the served production build |
| Acceptance criteria | **55/55** checked (`ACCEPTANCE.md`) |
| Static SEO pages | 60 guides + guides index, 66-URL sitemap |
| Web JS budget | 125.6 KB gzip (budget 220 KB) |
| Deployment | Configured in `apps/api/wrangler.toml`; not deployed (needs Cloudflare/Stripe accounts) |

## Completed milestones

- **M0 · Thesis & spec** — five ideas scored, MigraSafe selected, `VENTURE_THESIS.md` and `SPEC.md` written.
- **M1 · Engine** — SQL state-machine parser, operation extraction, lock model, 30 rules, safe rewrites, policy, scoring, Markdown/SARIF. 100 tests.
- **M2 · API** — Cloudflare Worker router, hashed API-key auth, KV licenses/usage, quotas, Stripe Checkout/portal REST client, HMAC webhook verification with replay + idempotency, CORS/security. 64 tests.
- **M3 · CLI** — pretty/JSON/Markdown/SARIF, policy file, context flags, exit codes 0/1/2. 11 tests.
- **M4 · Web app** — React/Vite/Tailwind SPA: landing with live demo, full analyzer workbench, share links, 30-rule catalog/detail, pricing, docs, account, checkout claim, legal pages. 32 tests.
- **M5 · SEO, QA & handoff** — 60 static guides, sitemap/robots/llms, E2E harness, acceptance audit, operator runbook, launch copy.

## Active sprint

None. The autonomous build backlog is empty.

## Exact next task

**Operator:** follow `HUMAN_ACTIONS.md` § 2–10 (Cloudflare login → KV ids → Stripe prices → secrets → deploy → domain → webhook → billing portal → live purchase test), then § 12–13 for indexing and launch. Re-run `npm run verify` after changing `APP_URL` or KV ids.

## Known limitations / deliberate non-goals

- Lock **durations are heuristic categories** (metadata/scan/rewrite/index build), not measured times. Table-size hints escalate severity. Lock modes themselves are modeled from Postgres behavior.
- The marketing homepage is client-rendered React; the 60 SEO guides are fully static HTML. Core metadata is present in `index.html`.
- KV counters are **best-effort** due to eventual consistency. Stripe subscription state is authoritative for entitlements.
- Stripe, Cloudflare KV and DNS are **not configured** in this local environment; billing flows are covered by tests with mocked Stripe and in-memory KV. See `HUMAN_ACTIONS.md`.
- The CLI is built from the repository (`node packages/cli/dist/cli.js`); it is not published to npm.
- Visual regression/browser automation is not part of the suite: UI behavior is tested with jsdom + Testing Library, and deployment artifacts with an HTTP E2E harness. No Playwright browser install is required.
- No social OG image asset; cards use title/description only.
- No analytics or cookie banner by design (no cookies, no trackers).
- Support is documentation-first; `support@`/`security@` mailboxes must be created by the operator.
