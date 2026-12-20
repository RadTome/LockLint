# Launch kit

A checklist and ready-to-post copy for getting LockLint in front of people.
Stars come from a working demo, a good first impression, and showing up where
Postgres people already are.

## Before you post

- [ ] Replace placeholders: `REPO_URL`/`SITE_URL` (`apps/web/src/lib/site.ts`), badges and repo links (`README.md`), `repository` in every `package.json`, and the `$id` in `locklint.schema.json`.
- [ ] Confirm the public GitHub description and topics: `postgres`, `postgresql`, `migration`, `database`, `devops`, `ci`, `linter`, `ddl`, `typescript`.
- [ ] Enable Pages (Source: GitHub Actions) and let `deploy.yml` publish the playground.
- [ ] Publish the packages: `@locklint/engine` (needs the npm scope), `locklint` (CLI) and `@locklint/lsp`. Set the `NPM_TOKEN` secret. Re-add the npm badge to the README afterwards, and only then flip the npm/npx instructions from "pending" to current.
- [ ] Tag a semver release so `release.yml` runs: `git tag v1.0.0 && git push origin v1.0.0`, then review the GitHub release. Re-tag `v1` at the same commit only if you want a moving major alias. Tick "Publish this Action to the GitHub Marketplace" (unique name required).
- [ ] Sanity-check the demo on a phone-sized viewport and the README rendering.
- [ ] Set the GitHub social preview image (Settings → General → Social preview) to `apps/web/public/og.png` (1200×630). The OG/Twitter meta tags already point at `${SITE_URL}/og.png`; the editable source artwork is `docs/og-card.svg`.

## Show HN

Title (pick one, under 80 chars):

- `Show HN: LockLint – catch Postgres migrations that lock production`
- `Show HN: A linter that flags lock-unsafe Postgres migrations`

Body:

```text
Hi HN! I built LockLint, a free static analyzer for Postgres migrations.

The failure it targets: someone merges ALTER TABLE ... ADD COLUMN ... NOT NULL
(or a non-concurrent CREATE INDEX), the migration runs against a big table,
holds ACCESS EXCLUSIVE, and the whole database queues behind it. It usually
survives code review because the SQL looks fine.

What it does:
- Parses the migration and maps each statement to Postgres lock modes
- 34 rules for rewrites, locking, data loss, constraints, indexes, partitions
- Generates safe multi-step rewrite SQL (expand/backfill/contract)
- Runs in the browser (nothing uploaded), as a CLI, or as a GitHub Action
- SARIF output for GitHub code scanning

It is MIT licensed. The engine is pure TypeScript with no database connection.

Happy to answer questions about the lock model or the rules.
```

Tips: post between 8 and 10am US Eastern on a weekday, add the playground link
and the repo link in the first comment, and answer every comment.

## Reddit

`r/PostgreSQL` (link post to the repo):

Title: `I made a free lock-aware migration linter for Postgres (LockLint)`

```text
We kept seeing the same class of incident: a migration that looks harmless
grabs ACCESS EXCLUSIVE and everything queues behind it. strong_migrations is
Rails-only, squawk is CLI-only, and none of them generate the fix.

LockLint is MIT licensed and runs three ways: a browser playground (no SQL
uploaded), a Node CLI, and a GitHub Action with SARIF upload. It covers 34
rules and emits expand/backfill/contract rewrites for the dangerous ones.

Would love feedback from people who run migrations at scale, especially rule
ideas or false positives.
```

`r/devops`, `r/Database`, `r/SideProject` similar. Check each subreddit's
self-promotion rules first; comment in the subreddit before posting.

## X / Twitter thread

```text
1/ Postgres migrations are where "looks fine in review" meets
   ACCESS EXCLUSIVE and a 2 a.m. page.

   I built LockLint to catch that before merge. It is free and MIT licensed.

2/ Paste a migration and it shows the lock mode, whether reads/writes block,
   and how long the lock can be held.

   ALTER TABLE users ADD COLUMN plan text NOT NULL;
   → CRITICAL: full-table check under ACCESS EXCLUSIVE

3/ It also generates the safe version: add nullable, backfill in batches,
   validate a CHECK, then SET NOT NULL. No database connection, ever.

4/ Ways to use it:
   - browser playground (nothing uploaded)
   - GitHub Action with SARIF for code scanning
   - Docker or a source checkout today; npx locklint check db/migrate after the first npm release

5/ Repo + playground here: <link>
   Stars, rule ideas and false-positive reports are welcome.
```

## Postgres Weekly / newsletters

Submit the repo or the playground link at <https://postgresweekly.com/> (they
have a submission form), and mention it in any Postgres community Discord or
Slack you are part of. A short note beats a press release.

## After launch

- Triage issues fast and label a few `good first issue`.
- Reply to anyone who reports a false positive with a fix, not just a "thanks".
- Add a rule or two from community suggestions, crediting the reporter in
  `CHANGELOG.md`.
- Re-post the guide pages when a specific incident pattern goes viral.
