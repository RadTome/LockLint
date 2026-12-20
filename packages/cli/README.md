# locklint

Catch dangerous Postgres migrations before they lock production. A CI-friendly CLI for the LockLint engine.

**Status:** not yet published to npm. Until the first release, build it from the repository:

```bash
npm install
npm run build:engine && npm run build:cli
node packages/cli/dist/cli.js check db/migrate/042_add_plan.sql
```

After the first npm release:

```bash
npx locklint check db/migrate/042_add_plan.sql
```

```text
LockLint 0.1.0  ·  score 37/100 (F)  ·  severe risk
1 statements · 2 findings (1 critical, 0 high, 1 medium, 0 low)
Policy: FAIL (MS001)

CRITICAL MS001  line 2 · users.plan
  ADD COLUMN NOT NULL without a default scans every row under ACCESS EXCLUSIVE.
  Lock: ACCESS EXCLUSIVE (scan)
  Fix: add the column nullable, backfill, then validate a CHECK before SET NOT NULL.
    ALTER TABLE users ADD COLUMN plan text;
    ...
```

## Options

```bash
locklint check migration.sql --format json       # pretty | json | markdown | sarif | github | junit | html
locklint check migration.sql --format sarif > locklint.sarif
locklint check migration.sql --fail-on critical  # critical | high | medium | low | info | never
locklint check migration.sql --pg 15 --size large
locklint check migration.sql --policy policy.json --fix
locklint rules
```

Exit codes: `0` passed, `1` policy failure, `2` usage or IO error.

The `github` format prints GitHub Actions annotations (`::error file=...,line=...`). The Action in the repository does this and SARIF uploads for you.

MIT licensed. Source and docs: <https://github.com/RadToMe/LockLint>.
