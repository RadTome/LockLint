# HUMAN_ACTIONS — launch runbook

Everything the build could not do from this machine: Cloudflare, Stripe, DNS and go-to-market.
Steps are ordered. Each one is copy-pasteable. Replace placeholders (`REPLACE_ME`, `migrasafe.dev`) with your real values.

> **Never commit secrets.** Use Wrangler secrets. `.env.example` contains placeholders only.

---

## 0. Prerequisites

- [ ] Cloudflare account with `migrasafe.dev` (or your domain) added as a zone
- [ ] Stripe account (test mode first)
- [ ] GitHub repository for the code (for CI secrets)
- [ ] Node 20+ and npm
- [ ] Optional: Stripe CLI (`stripe`) for webhook testing

---

## 1. Verify the build locally

```bash
npm ci
npm test          # 207 tests
npm run typecheck
npm run build     # engine → 60 SEO guides → web → API typecheck → CLI
npm run e2e       # serves apps/web/dist and checks 800+ invariants
```

Expected: all commands exit `0`. If `npm` skips install scripts for `workerd`/`esbuild` (npm 11 security prompt), run:

```bash
npm install-scripts approve workerd esbuild
```

---

## 2. Cloudflare login

```bash
cd apps/api
npx wrangler login
npx wrangler whoami
```

- [ ] Browser login completes; account id is shown

---

## 3. Create the two KV namespaces

```bash
cd apps/api
npx wrangler kv namespace create LICENSES
npx wrangler kv namespace create RATE_LIMIT
```

Each command prints an `id`. Paste them into `apps/api/wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "LICENSES"
id = "REPLACE_WITH_LICENSES_KV_ID"

[[kv_namespaces]]
binding = "RATE_LIMIT"
id = "REPLACE_WITH_RATE_LIMIT_ID"
```

- [ ] Both ids replaced
- [ ] `npx wrangler deployments list` works without config errors

---

## 4. Create Stripe products and prices

Stripe Dashboard → **Product catalog → Add product** (test mode first):

| Product | Monthly price | Annual price |
| --- | --- | --- |
| MigraSafe Pro | $29 | $290 |
| MigraSafe Team | $99 | $990 |

For each product: add the monthly recurring price, then **Add another price** for the annual one. Copy all four `price_...` IDs.

- [ ] `STRIPE_PRICE_PRO`
- [ ] `STRIPE_PRICE_TEAM`
- [ ] `STRIPE_PRICE_PRO_ANNUAL`
- [ ] `STRIPE_PRICE_TEAM_ANNUAL`

---

## 5. Configure the Worker

Set the public URL first (`apps/api/wrangler.toml`):

```toml
[vars]
APP_URL = "https://migrasafe.dev"
ENVIRONMENT = "production"
```

Then set secrets from `apps/api`:

```bash
npx wrangler secret put STRIPE_SECRET_KEY          # sk_live_... or sk_test_...
npx wrangler secret put STRIPE_WEBHOOK_SECRET      # whsec_... (step 8)
npx wrangler secret put STRIPE_PRICE_PRO
npx wrangler secret put STRIPE_PRICE_TEAM
npx wrangler secret put STRIPE_PRICE_PRO_ANNUAL
npx wrangler secret put STRIPE_PRICE_TEAM_ANNUAL
```

- [ ] `APP_URL` is the final domain
- [ ] All secrets set (`npx wrangler secret list`)

---

## 6. Deploy

```bash
# from the repository root
npm run build

# deploy Worker + static assets
cd apps/api
npx wrangler deploy
```

You should get a `*.workers.dev` URL. Test it:

```bash
curl -s https://<workers-dev-subdomain>.workers.dev/api/health
# {"ok":true,"service":"migrasafe-api","engineVersion":"0.1.0","schemaVersion":1}
```

- [ ] Health endpoint returns JSON
- [ ] Static homepage loads at the workers.dev URL

---

## 7. Attach the custom domain

Cloudflare Dashboard → **Workers & Pages → migrasafe → Settings → Domains & Routes → Add → Custom domain** → `migrasafe.dev`.

If the zone is on the same Cloudflare account, the DNS record is created automatically. Also add `www` (choose a redirect rule or add it as a second custom domain).

```bash
curl -s https://migrasafe.dev/api/health
```

- [ ] HTTPS works on the apex domain
- [ ] `www` redirects or resolves
- [ ] `https://migrasafe.dev/guides/` loads

If you change the domain, update `APP_URL` in `wrangler.toml` and redeploy.

---

## 8. Stripe webhook

Stripe Dashboard → **Developers → Webhooks → Add endpoint**:

- Endpoint URL: `https://migrasafe.dev/api/stripe/webhook`
- Events:
  - `checkout.session.completed`
  - `customer.subscription.updated`
  - `customer.subscription.deleted`
  - `invoice.payment_failed`

Copy the signing secret (`whsec_...`), then:

```bash
cd apps/api
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler deploy
```

Local forwarding alternative (needs the Stripe CLI):

```bash
stripe login
stripe listen --forward-to http://localhost:8787/api/stripe/webhook
```

- [ ] Webhook endpoint shows successful deliveries in Stripe after a test checkout

---

## 9. Enable the Stripe billing portal

Stripe Dashboard → **Settings → Billing → Customer portal**:
- [ ] Enable cancellation, payment method updates and invoice history
- [ ] Save the configuration

Portal links are opened from `/account` via `POST /api/checkout/portal`.

---

## 10. End-to-end billing smoke test

1. Open `https://migrasafe.dev/pricing`.
2. Buy Pro with card `4242 4242 4242 4242`, any future expiry, any CVC, any country.
3. You are redirected to `/checkout/success?session_id=...`.
4. Copy the `msafe_...` key shown once.
5. Open `/account`, paste it, verify plan and usage.
6. Call the API:

```bash
export MIGRASAFE_API_KEY="msafe_..."
curl -s https://migrasafe.dev/api/scan \
  -H "Authorization: Bearer $MIGRASAFE_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"sql":"ALTER TABLE users ADD COLUMN plan text NOT NULL;"}'
```

Windows PowerShell: use `curl.exe` or `Invoke-RestMethod`.

- [ ] Checkout completes and webhook fires
- [ ] Claim page returns the key
- [ ] `/api/scan` returns a report with `MS001`
- [ ] Billing portal opens from `/account`
- [ ] Cancel the test subscription and confirm `status: canceled` stops API access
- [ ] Refund/delete the test customer in Stripe

---

## 11. CI integration

GitHub → **Settings → Secrets and variables → Actions → New repository secret**:

- `MIGRASAFE_API_KEY` = a Pro/Team key

Workflow recipe: `apps/web/src/pages/DocsPage.tsx` § GitHub Action, or the same snippet in `SPEC.md` § 10. For a hosted gate, `curl` `/api/scan` and fail when `summary.passesPolicy` is false.

- [ ] Secret added
- [ ] Pull-request workflow required in branch protection
- [ ] A deliberately dangerous test migration fails the check

---

## 12. SEO and indexing

- [ ] Google Search Console → add a **Domain property** → verify with a Cloudflare DNS TXT record → submit `https://migrasafe.dev/sitemap.xml`
- [ ] Bing Webmaster Tools → same sitemap
- [ ] Validate one guide in the Rich Results Test: `https://migrasafe.dev/guides/add-column-not-null/`
- [ ] Check `https://migrasafe.dev/robots.txt` and `/llms.txt`
- [ ] Optional: Cloudflare Web Analytics (no third-party script needed)

Canonical host: choose apex or `www` and redirect the other. All canonical URLs in the generated guides use `https://migrasafe.dev`.

---

## 13. Launch distribution (5 channels, ready-to-post copy)

### A. Show HN

**Title:** Show HN: MigraSafe – catch Postgres migrations that lock production

**Body:**
> I kept seeing the same incident: a tiny ALTER TABLE waits behind a long query, everything queues behind it, and the site goes down while the migration looks idle.
>
> MigraSafe is a static analyzer for Postgres migrations. Paste SQL and it reports the lock mode, whether it blocks reads/writes, rewrites/scans/index builds, and a safe multi-step rewrite. It runs entirely in the browser for the free version; no DB connection and no upload.
>
> 30 rules today (ADD COLUMN NOT NULL, non-concurrent indexes, FK validation, type rewrites, unbatched backfills, lock_timeout hygiene...). There is also a CLI with SARIF output and a paid hosted API for CI.
>
> I would love feedback on missed patterns or false positives. Try a real migration you are scared of: https://migrasafe.dev/analyzer

### B. r/PostgreSQL

**Title:** Free Postgres migration lock analyzer (30 rules, generates safe rewrites)

**Body:**
> Hey folks. I built a static analyzer specifically for Postgres migration safety. No database connection: it parses the SQL, models the lock mode and duration class, and reports findings with safe rewrites.
>
> It covers the usual suspects: ACCESS EXCLUSIVE scans/rewrites, non-concurrent CREATE/DROP INDEX, CONCURRENTLY-inside-a-transaction, FK/CHECK/UNIQUE validation, renames, unbatched backfills, missing lock_timeout, VACUUM FULL, partition attach/detach, and more.
>
> The browser analyzer is free and local: https://migrasafe.dev/analyzer
> CLI: `node packages/cli/dist/cli.js check file.sql` (exit 1 on policy failure, SARIF/JSON/Markdown).
>
> I would especially appreciate corrections on lock modes or Postgres version differences from people who know the internals better than I do.

### C. Postgres Weekly (newsletter submission)

Submit via the Postgres Weekly submission form/link on postgresweekly.com.

**Blurb:**
> MigraSafe: a free, browser-based Postgres migration analyzer. Paste a migration and get the lock mode, severity, score and safe multi-step rewrites; 30 rules covering exclusive locks, rewrites, index builds, constraint validation, backfills and lock_timeout hygiene. CLI with SARIF output and a hosted CI API. https://migrasafe.dev/analyzer

### D. X / Twitter thread

1. Postgres DDL looks instant and behaves like a maintenance window.
2. `ALTER TABLE ... ADD COLUMN ... NOT NULL` can scan a billion rows under ACCESS EXCLUSIVE. A plain `CREATE INDEX` blocks writes for the whole build. One queued ALTER blocks every query behind it.
3. I built MigraSafe: paste a migration, get the lock mode, whether it blocks reads/writes, a risk score, and a safe rewrite. Free, in-browser, no DB connection. 30 rules.
4. Also a CLI with SARIF for GitHub code scanning, and a hosted API for CI gates with policy.
5. Try it on the migration you are scared of: https://migrasafe.dev/analyzer

### E. Dev.to / Hashnode technical post

**Title:** The Postgres migration that took down production (and the checklist that prevents it)

**Outline:** the FIFO lock queue story → why `lock_timeout` is the highest-leverage line → the rewrite/index/FK patterns → how to gate it in CI with SARIF → CTA to the free analyzer. Publish at dev.to or your Hashnode blog, then link the guide cluster.

### Optional sixth: LinkedIn

> Most Postgres outages I have seen from schema changes were not slow SQL. They were fast SQL waiting for a lock. Wrote up the patterns and built a free analyzer: https://migrasafe.dev

---

## 14. Operations and guardrails

- **Logs:** `cd apps/api && npx wrangler tail`
- **Workers free tier:** 100k requests/day. Enough for early scale.
- **KV free tier:** 100k reads + 1k writes/day. At 5k API scans/month this is comfortable; monitor if you sell many Team plans.
- **Stripe:** enable Radar rules, set up failed-payment emails, review disputes.
- **Key rotation:** `/account` → Rotate key. Old key is invalid immediately.
- **No customer SQL is stored.** Do not add logging that prints request bodies.
- **Backups:** KV holds minimal license data. Stripe is the subscription source of truth. Export KV keys monthly if you want a belt-and-braces copy:
  ```bash
  cd apps/api
  npx wrangler kv key list --namespace-id <LICENSES_ID> --remote
  ```
- **Cost alerts:** Cloudflare notifications + Stripe spending alerts.
- **Support:** create `support@migrasafe.dev` and `security@migrasafe.dev` forwarding (these addresses appear in the UI). Documentation-first, no phone support.
- **Incident:** if a key leaks, rotate it; if Stripe is down, the browser analyzer still works (fully static).

---

## 15. Final production checklist

- [ ] `npm run verify` passes
- [ ] `APP_URL` matches the live domain
- [ ] KV ids replaced; secrets set
- [ ] Webhook deliveries are green
- [ ] Test purchase, claim, scan, portal, cancel all verified
- [ ] Sitemap submitted
- [ ] Support/security mailboxes exist
- [ ] Launch posts ready with final domain
