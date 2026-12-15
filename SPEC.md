# SPEC — MigraSafe

**Status:** approved for build
**Owner:** autonomous venture build
**Last updated:** 2026-12-14

---

## 1. Goals and non-goals

### Goals
1. Analyze Postgres migration SQL **without connecting to a database** and explain lock, rewrite, and data-loss risk in plain language.
2. Produce actionable, safe multi-step rewrites for the most dangerous patterns.
3. Offer the analysis free in the browser (instant, private, no account).
4. Sell a hosted CI gate with API keys, quotas, policy configuration, and Stripe subscriptions.
5. Rank for 60+ high-intent migration-safety searches with genuinely useful static pages.
6. Operate with **zero paid infrastructure** beyond a domain and Stripe fees.

### Non-goals
- Executing SQL or connecting to a customer database.
- Supporting MySQL/SQL Server in v1 (the parser is dialect-isolated for later).
- A web dashboard requiring social login, email delivery, or human onboarding.
- Auto-fixing a customer's repository or opening pull requests (v1 ships an Action that runs the CLI/API).

---

## 2. Stack decision (and why there is no Java service)

The brief allows Cloudflare Workers/Pages **and/or** a Java/Spring Boot backend. MigraSafe ships an **edge-first TypeScript** system:

- The analysis engine must run **in the browser** for the no-account demo. A TypeScript engine runs unchanged in the browser, a Worker, and Node (CLI). A Java engine would require maintaining a second implementation or a round-trip, adding latency and cost to the free funnel.
- The only server-side responsibilities are license checks, quotas, and Stripe webhooks: small, stateless, latency-sensitive functions that fit Workers perfectly.
- A JVM container adds hosting cost and cold starts for no product benefit; the environment has Java but no Gradle/Maven, and adding a service would violate the zero-infrastructure-cost constraint in spirit.
- The JSON API contract is implementation-agnostic. If a JVM service is ever required (e.g., enterprise deployment), it can implement the same `/api` contract without touching the engine semantics.

**Runtime versions:** Node 26 (build/test), Cloudflare Workers (V8 isolate), modern browsers (ES2022).

---

## 3. Architecture

```
┌──────────────────────────────────────────────────────────────┐
│ Cloudflare Worker (single deployable)                         │
│                                                              │
│  Static asset handler ──► apps/web/dist (React SPA + static  │
│                           SEO guides, sitemap, robots)       │
│                                                              │
│  /api/* router                                               │
│    ├── /api/health          (public)                          │
│    ├── /api/scan            (API key + quota)                 │
│    ├── /api/license         (API key)                         │
│    ├── /api/license/rotate  (API key)                         │
│    ├── /api/license/claim   (Stripe session id)               │
│    ├── /api/checkout        (public, rate-limited)            │
│    ├── /api/checkout/portal (API key)                         │
│    └── /api/stripe/webhook  (HMAC signature)                  │
│                                                              │
│  Bindings: LICENSES (KV), RATE_LIMIT (KV), STRIPE_* secrets   │
└──────────────────────────────────────────────────────────────┘
                    │
                    ▼
              Stripe REST API
      (Checkout Sessions, Subscriptions, Billing Portal)
```

**Local/browser path:** React imports `@migrasafe/engine` and analyzes entirely in memory. The SQL never leaves the browser in the free workbench.

**Edge/backend split:** the engine is shared; the Worker only adds identity, quota, persistence, and billing. There is no database server: KV stores license and usage records keyed by hashes.

---

## 4. Repository layout

```
packages/engine/     pure TS analyzer, rules, rewrites, report formatters, rule catalog
packages/cli/        CI CLI (pretty/json/markdown/sarif, exit codes)
apps/web/            React 19 + Vite + TS + Tailwind, SPA + generated SEO guides
apps/api/            Cloudflare Worker (router, auth, quota, Stripe, KV)
scripts/             SEO generator, E2E smoke test
docs deployed assets: sitemap.xml, robots.txt, llms.txt
```

---

## 5. Engine

### 5.1 Pipeline

```
raw SQL
  → splitStatements()      state machine: quotes, dollar-quotes, line/block comments
  → parseStatement()       command + table/index + transaction context
  → extractOperations()    atomic ALTER TABLE actions, CREATE INDEX, DML, ...
  → runRules()             rule functions over operations + statement context
  → applyPolicy()          off/warn/error overrides, failOn threshold
  → score()                weighted severity → 0–100 + A–F
  → buildRewrites()        safe multi-step SQL per finding
  → AnalysisReport         JSON; formatMarkdown(); formatSarif()
```

### 5.2 Parser requirements
- Statements end at top-level `;` only.
- Correctly skip `'...'` (including `''` escapes), `"..."`, `$tag$...$tag$`, `--` line comments, and nested `/* ... */` block comments.
- Track 1-based start/end line numbers, including comments before a statement.
- Classify `BEGIN`/`START TRANSACTION`/`COMMIT`/`ROLLBACK` and mark statements inside an explicit transaction. Concurrent index operations inside a transaction are a hard failure.
- `ALTER TABLE` may contain multiple comma-separated actions; split at top level respecting parentheses and strings.
- Quoted, schema-qualified identifiers are preserved for display; normalized copies are used for matching.
- Empty statements and comment-only chunks are ignored.

### 5.3 Operation model (abridged)

```ts
interface Operation {
  statementIndex: number;
  line: number;
  kind: 'add_column' | 'drop_column' | 'alter_type' | 'set_not_null' |
        'add_constraint' | 'validate_constraint' | 'create_index' |
        'drop_index' | 'rename' | 'drop_table' | 'truncate' | 'dml' |
        'maintenance' | 'create_table' | 'other';
  table?: string;
  column?: string;
  raw: string;
  inTransaction: boolean;
  details: Record<string, string | boolean | number | undefined>;
}
```

### 5.4 Rule catalog (v1)

`RULES` is the single source of truth exported by the engine; every rule has an ID (`MS###`), severity, slug, rationale, bad/good examples, lock explanation, and SEO keywords. Summary:

| ID | Rule | Severity |
|---|---|---|
| MS001 | ADD COLUMN NOT NULL without default | critical |
| MS002 | ADD COLUMN with volatile default | critical |
| MS003 | Column type change forces rewrite | critical |
| MS004 | SET NOT NULL without validated CHECK | high |
| MS005 | Non-concurrent CREATE INDEX | high |
| MS006 | CONCURRENTLY inside a transaction | critical |
| MS007 | ADD FOREIGN KEY without NOT VALID | high |
| MS008 | ADD CHECK without NOT VALID | high |
| MS009 | ADD UNIQUE/PRIMARY KEY constraint directly | high |
| MS010 | Non-concurrent DROP INDEX | medium |
| MS011 | RENAME column or table | high |
| MS012 | DROP COLUMN | medium |
| MS013 | DROP TABLE | critical |
| MS014 | TRUNCATE | critical |
| MS015 | VACUUM FULL / CLUSTER | critical |
| MS016 | Unbatched backfill UPDATE/DELETE | high |
| MS017 | UPDATE/DELETE without WHERE | critical |
| MS018 | REINDEX without CONCURRENTLY | high |
| MS019 | Missing lock_timeout / statement_timeout preamble | medium |
| MS020 | Multiple blocking DDL in one transaction | medium |
| MS021 | ADD COLUMN with GENERATED expression | high |
| MS022 | VALIDATE CONSTRAINT on large table | medium |
| MS023 | Non-concurrent REINDEX TABLE | high |
| MS024 | ADD COLUMN with NOT NULL and default (version-aware) | info/medium |
| MS025 | ATTACH/DETACH PARTITION locks | high |
| MS026 | CREATE EXTENSION | low |
| MS027 | Non-concurrent CREATE UNIQUE INDEX | high |
| MS028 | ALTER TABLE SET TABLESPACE | high |
| MS029 | DROP CONSTRAINT | low |
| MS030 | Missing explicit transaction boundary for concurrent ops | low |

Exact severities and triggers live in `packages/engine/src/rules/`.

### 5.5 Lock model
Each operation maps to `{ level, blocksReads, blocksWrites, duration }`, with durations `instant | metadata | scan | rewrite | index_build`. Table-size hints (`small|medium|large|huge`) escalate severity for scan/rewrite/index-build operations. This model drives the UI lock badges, the riskiest-lock summary, and the timeline in reports. It is heuristic and explicitly documented as such.

### 5.6 Scoring
Start at 100. For each statement, deduct the highest severity weight once (`critical 35, high 18, medium 8, low 3`), then 2 per additional finding capped at 10 per statement. Clamp 0–100. Grades: A ≥ 90, B ≥ 75, C ≥ 60, D ≥ 40, F < 40.

### 5.7 Policy

```ts
interface PolicyConfig {
  failOn?: 'critical' | 'high' | 'medium' | 'low' | 'info' | 'never'; // default high
  rules?: Record<string, 'off' | 'warn' | 'error'>;
  postgresVersion?: number; // default 15
  tableSizeHint?: 'small' | 'medium' | 'large' | 'huge'; // default medium
}
```

`passesPolicy` is false when any non-`off` finding meets/exceeds `failOn`, or any rule is explicitly `error` and present. CLI exit code: `0` pass, `1` policy failure, `2` usage/IO error.

### 5.8 Report schema (version 1)

```json
{
  "schemaVersion": 1,
  "engineVersion": "0.1.0",
  "statements": [{ "index": 0, "line": 1, "command": "ALTER_TABLE", "table": "users", "inTransaction": false }],
  "findings": [{
    "ruleId": "MS001", "severity": "critical", "title": "ADD COLUMN NOT NULL without default",
    "message": "...", "statementIndex": 0, "line": 1,
    "lock": { "level": "ACCESS EXCLUSIVE", "blocksReads": true, "blocksWrites": true, "duration": "scan" },
    "suggestion": "...", "rewrite": "ALTER TABLE ..."
  }],
  "summary": {
    "score": 65, "grade": "C",
    "counts": { "critical": 1, "high": 0, "medium": 0, "low": 0, "info": 0 },
    "statements": 1, "riskiestLock": "ACCESS EXCLUSIVE",
    "hasBlockingDdl": true, "passesPolicy": false,
    "policyViolations": ["MS001"], "estimatedRisk": "high"
  }
}
```

Formatters: `formatMarkdown(report)`, `formatSarif(report)` (SARIF 2.1.0 for GitHub code scanning), `JSON.stringify(report)`.

---

## 6. API (Cloudflare Worker)

All responses JSON, `Cache-Control: no-store` for authenticated routes. Max body 128 KB.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | none | version/status |
| POST | `/api/scan` | `Authorization: Bearer msafe_…` | analyze SQL, consume quota |
| GET | `/api/license` | API key | plan, status, usage, limits |
| POST | `/api/license/rotate` | API key | rotate key (returns new key once) |
| POST | `/api/license/claim` | Stripe session id | exchange paid session for API key |
| POST | `/api/checkout` | none (rate-limited) | create Stripe Checkout session |
| POST | `/api/checkout/portal` | API key | create Stripe billing portal session |
| POST | `/api/stripe/webhook` | Stripe signature | subscription lifecycle |

### Errors
`{ "error": { "code": "UNAUTHORIZED", "message": "..." } }`
Codes: `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `PAYLOAD_TOO_LARGE`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `PAYMENT_REQUIRED`, `UPSTREAM_ERROR`, `INTERNAL`.

### Scan request
```json
{ "sql": "ALTER TABLE users ADD COLUMN bio text NOT NULL;",
  "options": { "postgresVersion": 15, "tableSizeHint": "large", "failOn": "high" } }
```
Response: `AnalysisReport` plus `meta: { plan, scansUsed, scansLimit, resetsAt }`. Quota headers on every authed response:
`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`.

### Plans
| Plan | Price | Scans/mo | Keys | Features |
|---|---|---|---|---|
| pro | $29/mo | 5,000 | 1 | CI API, policy overrides |
| team | $99/mo | 50,000 | 5 | org policy, priority updates |

No free API tier in v1; the browser workbench is the free tier.

---

## 7. Persistence (KV schema)

```
license:hash:<sha256(key)>  → LicenseRecord { id, plan, status, keyHash, createdAt,
                              stripeCustomerId?, stripeSubscriptionId?, currentPeriodEnd? }
license:id:<id>            → same record (for webhook updates)
pending:<checkoutSessionId>→ { licenseId, plan, interval, rawKey?, createdAt, claimed? }
event:<stripeEventId>      → "1" (TTL 30 days; webhook idempotency)
usage:<licenseId>:<YYYY-MM> → { scans: number }
ratelimit:<bucket>:<window> → { count: number } (best-effort)
```

License keys: `msafe_<base64url(24 random bytes)>`; only SHA-256 hashes are stored for auth. KV writes are eventually consistent; quota is best-effort (documented). Stripe is the entitlement source of truth.

---

## 8. Billing flows

**Checkout:** UI → `POST /api/checkout` → server creates license (pending) + Stripe Checkout Session (subscription mode, metadata `licenseId`, success URL `/checkout/success?session_id={CHECKOUT_SESSION_ID}`) → redirect.
**Claim:** success page → `POST /api/license/claim` with session id → server retrieves session from Stripe, verifies payment/subscription, activates license, returns raw key once.
**Webhook:** `checkout.session.completed` activates; `customer.subscription.updated` syncs plan/status/period; `customer.subscription.deleted` cancels; `invoice.payment_failed` sets `past_due`. Signature verified with HMAC-SHA256 over `${timestamp}.${rawBody}`, constant-time compare, 300s tolerance, event-id idempotency.
**Portal:** `/api/checkout/portal` creates a Stripe Billing Portal session for cancellation/update.

---

## 9. Security

- Never execute SQL; the analyzer is a pure function over text.
- API keys: 192-bit random, only SHA-256 hashes stored, constant-time comparisons where compared.
- Stripe webhook HMAC verification with replay window and idempotency.
- Raw Stripe session ids are treated as one-time claim secrets; keys are shown once.
- CORS allowlist (`APP_URL`), JSON content-type enforcement, 128 KB body cap, strict input validation.
- No customer SQL is persisted by the API; scan responses are generated in memory.
- Secrets only via Wrangler secrets, never committed; `.env.example` contains placeholders.
- Security headers on API (`nosniff`, `no-store`, `frame-ancestors 'none'`).
- Rate limits on public checkout and per-key scan quotas.
- Dependency surface intentionally tiny (no Stripe SDK, no auth SaaS, no email provider).

---

## 10. Frontend and SEO

### SPA routes
`/` landing + live demo · `/analyzer` full workbench · `/pricing` · `/rules` · `/rules/:slug` · `/docs` · `/account` · `/checkout/success` · `/privacy` · `/terms`.

### Static SEO pages
Build-time generator emits `/guides/<slug>/index.html` for 60+ pages derived from the rule catalog plus hand-written search-intent entries. Every page is fully rendered HTML with unique title/description/canonical/OG/Twitter tags, JSON-LD (`TechArticle`, `FAQPage`, `BreadcrumbList`), internal links, and a CTA into the analyzer. `sitemap.xml`, `robots.txt`, and `llms.txt` are generated too. The SPA is served for unknown app routes; guide routes resolve to static HTML first.

### Design system
Dark "database console" aesthetic: ink background, lime accent, amber/red severity tokens, monospace SQL surfaces, card-based findings, accessible focus rings, reduced-motion support. Responsive from 360 px to wide desktop. WCAG AA contrast targets.

### Performance budgets
- Landing JS gzip < 220 KB (engine included, no heavy editor dependency).
- First contentful paint < 1.5 s on a mid-tier device / fast 3G.
- All guide pages render with zero JS.
- No external fonts or third-party scripts.

---

## 11. Testing strategy

- **Engine:** parser state-machine cases, every rule (positive + safe negative), policy, scoring, rewrites, Markdown/SARIF, catalog integrity, fixture migrations.
- **API:** Stripe signature valid/invalid/expired/replay, webhook lifecycle, license auth/expiry/quota, checkout/claim/rotate, malformed input, method/CORS handling.
- **Web:** component tests for landing, analyzer interaction, pricing, rule pages, share encoding, account/checkout flows with mocked fetch.
- **E2E:** build artifacts served over HTTP and asserted for static guide output, sitemap integrity, SPA fallback, metadata, and content depth.
- **Gates:** `npm test && npm run typecheck && npm run build && npm run e2e` must pass with zero errors.

---

## 12. Deployment topology

Single Cloudflare Worker with static assets from `apps/web/dist`, KV bindings `LICENSES` and `RATE_LIMIT`, secrets `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, vars `STRIPE_PRICE_PRO`, `STRIPE_PRICE_TEAM`, `APP_URL`. Domain: `migrasafe.dev` (placeholder; configured by operator). CI deploys on tags via `wrangler deploy`.

---

## 13. Decision log

| Date | Decision | Rationale |
|---|---|---|
| 2026-12-14 | Edge-only TS stack; no Spring Boot service | Engine must run in-browser; billing is tiny/stateless; zero infra cost |
| 2026-12-14 | Postgres migration safety niche | High pain, clear buyer, massive long-tail SEO, deterministic engine |
| 2026-12-14 | API-key auth, no email/magic links | Zero support and zero vendor dependency; key is issued at checkout |
| 2026-12-14 | KV instead of D1 | License/quota records are key-value; no relational queries needed |
| 2026-12-14 | No Stripe SDK | Tiny dependency surface; direct REST + WebCrypto HMAC is portable |
| 2026-12-14 | Free browser analyzer, paid CI API | Maximizes funnel while charging for automation/teams |
