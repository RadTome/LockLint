# Launch kit

A checklist and ready-to-post copy for getting LockLint in front of people.
Stars come from a working demo, a good first impression, and showing up where
Postgres people already are.

## Before you post

- [ ] Set the GitHub "About" (repo page → gear icon):
  - Description: `Catch dangerous Postgres migrations before they lock production. Lock-aware SQL linter with safe rewrites, SARIF, and a browser playground.`
  - Website: `https://radtome.github.io/LockLint/`
  - Topics (20): `postgresql`, `postgres`, `database-migrations`, `migration`, `linter`, `static-analysis`, `sql`, `ddl`, `github-actions`, `ci`, `cli`, `typescript`, `developer-tools`, `devops`, `database`, `sarif`, `lsp`, `vscode-extension`, `code-quality`, `schema-migrations`
  - With `gh`:
    ```bash
    gh repo edit RadToMe/LockLint --homepage "https://radtome.github.io/LockLint/" --description "Catch dangerous Postgres migrations before they lock production. Lock-aware SQL linter with safe rewrites, SARIF, and a browser playground."
    gh repo edit RadToMe/LockLint --add-topic postgresql --add-topic postgres --add-topic database-migrations --add-topic migration --add-topic linter --add-topic static-analysis --add-topic sql --add-topic ddl --add-topic github-actions --add-topic ci --add-topic cli --add-topic typescript --add-topic developer-tools --add-topic devops --add-topic database --add-topic sarif --add-topic lsp --add-topic vscode-extension --add-topic code-quality --add-topic schema-migrations
    ```
- [ ] Enable Discussions (Settings → General → Features → Discussions) so "false positive / rule request" has a home.
- [ ] Confirm Pages is publishing from GitHub Actions and the playground loads on mobile.
- [ ] Packages are live on npm (`locklint`, `@locklint/engine`, `@locklint/lsp`). For the next release: bump versions, then `git tag vX.Y.Z && git push origin vX.Y.Z` (`release.yml` publishes on `v*.*.*` and verifies tag == package version). Keep `v1` pointed at the latest release commit if you want a moving Action alias.
- [ ] In the GitHub Release, tick "Publish this Action to the GitHub Marketplace" (unique name required).
- [ ] Upload the social preview image (Settings → General → Social preview) as `apps/web/public/og.png` (1200×630). The OG/Twitter meta tags already point at `${SITE_URL}/og.png`; editable source: `docs/og-card.svg`.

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
   - npx locklint check db/migrate (or Docker / from source)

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
