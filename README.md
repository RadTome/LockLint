# LockLint

**Catch the Postgres migration that will lock production before it merges.**

[![CI](https://github.com/RadToMe/LockLint/actions/workflows/ci.yml/badge.svg)](https://github.com/RadToMe/LockLint/actions/workflows/ci.yml)
[![CodeQL](https://github.com/RadToMe/LockLint/actions/workflows/codeql.yml/badge.svg)](https://github.com/RadToMe/LockLint/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-c8f56a.svg)](LICENSE)
[![Postgres 9–18](https://img.shields.io/badge/postgres-9%E2%80%9318-336791.svg)](#)
[![locklint weekly](https://img.shields.io/npm/dw/locklint?label=locklint%20/wk)](https://www.npmjs.com/package/locklint)
[![@locklint/engine weekly](https://img.shields.io/npm/dw/@locklint/engine?label=engine%20/wk)](https://www.npmjs.com/package/@locklint/engine)
[![@locklint/lsp weekly](https://img.shields.io/npm/dw/@locklint/lsp?label=lsp%20/wk)](https://www.npmjs.com/package/@locklint/lsp)
[![GitHub stars](https://img.shields.io/github/stars/RadToMe/LockLint)](https://github.com/RadToMe/LockLint)

![LockLint](docs/banner.svg?v=2)

**[Try the playground](https://radtome.github.io/LockLint/analyzer)** · **[Browse the rules](https://radtome.github.io/LockLint/rules)** · **[Guides](https://radtome.github.io/LockLint/guides/)** · **[Docs](https://radtome.github.io/LockLint/docs)** · **[Stats](STATS.md)**

LockLint is a free, open-source, lock-aware static analyzer for Postgres migrations. Paste SQL in the browser playground and get findings with lock modes, severity, a risk score, and safe multi-step rewrites. The same deterministic engine powers a CLI, a GitHub Action, and a TypeScript library.

No database connection. No account. Your SQL never leaves your machine.

```console
$ locklint check db/migrate/042_add_plan.sql

LockLint 1.0.0  ·  score 45/100 (D)  ·  high risk
2 statements · 3 findings (1 critical, 1 high, 1 medium, 0 low)
Policy: FAIL (MS001, MS005)

CRITICAL MS001  line 1 · users.plan
  Adding users.plan as NOT NULL without a default forces a full-table check under ACCESS EXCLUSIVE.
  Lock: ACCESS EXCLUSIVE (scan)
  Fix: add the column nullable, backfill in batches, validate a CHECK, then SET NOT NULL.

HIGH     MS005  line 2 · orders
  CREATE INDEX on orders blocks writes for the entire index build.
  Lock: SHARE (index_build)
  Fix: -- Run outside a transaction block:
    CREATE INDEX CONCURRENTLY idx_orders_customer ON orders (customer_id);
```

Abridged output: every finding also includes the full generated rewrite when one exists.

## Why

Postgres DDL is deceptively dangerous:

- `ALTER TABLE ... ADD COLUMN ... NOT NULL` can scan (or rewrite) a huge table while holding `ACCESS EXCLUSIVE`.
- A non-concurrent `CREATE INDEX` blocks writes for the entire build.
- A foreign key takes a lock on *both* tables.

These mistakes survive code review because the SQL looks fine. LockLint models what each statement actually locks, explains why it is dangerous, and generates the expand/backfill/contract SQL that is safe.

### How it compares

- **strong_migrations** is the Rails standard, but it only helps ActiveRecord. LockLint analyzes plain SQL from any ORM or migration tool.
- **squawk** is a fast Postgres migration linter. LockLint adds a browser workbench, generated multi-step rewrites, risk scoring, baselines and SARIF.
- **Atlas** is a declarative schema management platform. LockLint is a check you can add to an existing pipeline without adopting a new migration system.

All are good tools; the difference is the workflow:

| | LockLint | squawk | strong_migrations |
| --- | --- | --- | --- |
| Any SQL migration | ✅ | ✅ | Rails only |
| Browser playground | ✅ | CLI | Rails task |
| Generates the safe rewrite | ✅ | No | Guidance |

The short version: LockLint is the one that hands you the fixed migration, not just the warning.

## Quick start

### Where LockLint runs today

| Channel | Status |
| --- | --- |
| [Browser playground](https://radtome.github.io/LockLint/analyzer) | Works: the analyzer runs entirely in your browser. |
| [GitHub Action](#github-action) | Works: pin a full commit SHA until `v1` is re-tagged. |
| Docker | Works: build the image from this repository. |
| From source | Works: `npm install`, then build the engine and CLI. |
| npm / npx | Pending the first npm release: `locklint`, `@locklint/engine` and `@locklint/lsp` are not published yet. |

### Browser playground

Open the analyzer, paste a migration, and read the report. It runs entirely in your browser. `npm run dev` serves it locally.

### CLI (from source)

The `locklint` npm package is pending the first release. From a checkout:

```bash
npm install
npm run build:engine && npm run build:cli
node packages/cli/dist/cli.js check migration.sql
```

After the first npm release:

```bash
npx locklint check db/migrate/042_add_plan.sql
```

Options (run the `locklint` binary after a build or a global install):

```bash
locklint check db/migrate                          # every .sql file in a directory
locklint check migration.sql --format json         # or markdown, sarif, github, junit, html
locklint check migration.sql --format sarif > locklint.sarif
locklint check --changed-from origin/main          # only files changed since a ref
locklint check migration.sql --fail-on critical    # or never, high, medium, low, info
locklint check migration.sql --pg 15 --size large  # Postgres version and table-size hint
locklint check migration.sql --policy policy.json --fix
locklint check migration.sql --fix-out safe.sql     # write the rewritten migration
locklint check db/migrate --baseline .locklint-baseline.json
locklint check db/migrate --write-baseline .locklint-baseline.json
locklint check db/migrate --plugin ./acme-plugin.mjs   # custom rules
locklint explain MS005                            # rule docs in the terminal
locklint doctor db/migrate                         # diagnose the local setup
locklint init db/migrate                          # write .locklint.json
cat migration.sql | locklint check -               # read from stdin
locklint rules --format json                       # machine-readable rule catalog
```

Exit codes: `0` passed, `1` policy failure, `2` usage or IO error.

### Docker and pre-commit

Docker works today:

```bash
docker build -t locklint .
docker run --rm -v "$PWD:/work" -w /work locklint check db/migrate
```

With [pre-commit](https://pre-commit.com), the hook installs the `locklint` npm package, so it works after the first npm release:

```yaml
repos:
  - repo: https://github.com/RadToMe/LockLint
    rev: v1.0.0   # the latest vX.Y.Z release tag
    hooks:
      - id: locklint
```

### Configuration and suppression

Drop a `.locklint.json` in the directory you run from (or pass `--config`). Generate a starter file with `locklint init [dir]`; editors validate it with [`locklint.schema.json`](locklint.schema.json):

```json
{
  "failOn": "high",
  "postgresVersion": 15,
  "tableSizeHint": "large",
  "rules": { "MS024": "off" },
  "baseline": ".locklint-baseline.json"
}
```

A baseline acknowledges existing findings so you can adopt LockLint without fixing everything first. Regenerate it with `--write-baseline` after intentional changes.

Config files can also `extends` a shared org policy, `exclude` paths, apply per-path `overrides`, and load custom rule `plugins`:

```json
{
  "extends": "./org-policy.json",
  "exclude": ["db/legacy/**"],
  "overrides": [{ "files": ["db/experimental/**"], "failOn": "critical" }],
  "plugins": ["./acme-plugin.mjs"]
}
```

Ready-to-copy pipelines for GitHub, GitLab, Azure Pipelines, Bitbucket and Jenkins live in [`examples/ci/`](examples/ci/).

Silence individual findings in SQL when a rule is a false positive:

```sql
-- locklint:ignore MS005
CREATE INDEX idx_users_email ON users (email);

-- locklint:ignore-next-line MS001, MS019
ALTER TABLE users ADD COLUMN plan text NOT NULL;

-- locklint:ignore-file all
```

### GitHub Action

```yaml
name: Migration safety
on:
  pull_request:
    paths: ["db/**/*.sql"]

permissions:
  contents: read
  security-events: write
  pull-requests: write

jobs:
  locklint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: RadToMe/LockLint@872d4d0b6462148f70360033d7cf26fb4f947239
        with:
          path: "db/migrate/**/*.sql"
          changed-from: auto                # check only migrations changed in this PR
          fail-on: high
          format: sarif
          output: locklint.sarif
          comment: true                     # post/update the Markdown report on the PR
      - uses: github/codeql-action/upload-sarif@v4
        if: always()
        with:
          sarif_file: locklint.sarif
```

The Action lives at the repository root, so any repository can consume it. Pin a full commit SHA until `v1` is re-tagged:

```yaml
- uses: RadToMe/LockLint@872d4d0b6462148f70360033d7cf26fb4f947239
```

Releases use semver tags: [`.github/workflows/release.yml`](.github/workflows/release.yml) triggers on `v*.*.*` (for example `v1.0.0`), so pin `@v1.0.0` once a release exists. The existing `v1` tag points at an older composite action and is not the current code. A Marketplace listing is optional and needs a published release. See [`action.yml`](action.yml) for all inputs (`path`, `changed-from`, `fail-on`, `postgres-version`, `table-size`, `config`, `policy`, `baseline`, `plugins`, `format`, `output`, `annotations`, `summary`, `comment`, `working-directory`, and more).

The Action runs directly on GitHub's built-in `node24` runtime with zero runtime dependencies (sub-second startup, works on Linux, macOS, and Windows), appends the Markdown report to the job summary by default, emits inline PR annotations, and exposes `exit-code`, `report`, `passed`, `score`, `findings`, and `files-checked` outputs.

> **Fork pull requests:** tokens for PRs from forks are read-only, so the SARIF upload and PR comment steps cannot write there. LockLint warns gracefully instead of crashing on HTTP 403; use a separate `pull_request_target` workflow if you want PR comments on fork PRs.

### Engine as a library

After the first npm release you can import `@locklint/engine`; until then import it from `packages/engine` in this repository.

```ts
import { analyzeSql } from '@locklint/engine';

const report = analyzeSql(sql, { policy: { failOn: 'high' } });
console.log(report.summary.score, report.findings);
```

### Editor integration (LSP)

`locklint-lsp` is a dependency-free Language Server: open a migration in Helix, Neovim, VS Code or any LSP client and get the same diagnostics while you type, plus quick fixes that apply the safe rewrite.

```bash
npm install -g @locklint/lsp   # exposes locklint-lsp, after the first npm release
```

Until then, build it from this repository with `npm run build:lsp`. See [`packages/lsp/README.md`](packages/lsp/README.md) for editor configs and [`editors/vscode`](editors/vscode) for the VS Code extension.

## Rules

34 lock-aware rules (`MS001`–`MS034`) cover rewrites, locking, data loss, constraints, indexes, partitions, transactions and more. Every rule has a stable ID, a severity, a lock explanation, a dangerous example and a safe pattern. Browse the catalog at `/rules`, read the full guides at [`/guides/`](https://radtome.github.io/LockLint/guides/), or run `locklint rules`.

## Project layout

| Path | Purpose |
| --- | --- |
| `packages/engine` | Pure TypeScript parser, rules, lock model, policy, scoring, rewrites, Markdown/SARIF |
| `packages/cli` | CI checker with `pretty/json/markdown/sarif/github/junit/html` output and exit codes |
| `packages/lsp` | Language Server (`locklint-lsp`) for live editor diagnostics |
| `editors/vscode` | VS Code extension wrapper around the language server |
| `apps/web` | React + Vite playground, rule catalog, docs and static SEO guides |
| `action.yml` | Zero-dependency Node 24 GitHub Action (SARIF, annotations, job summary, PR comments) |
| `scripts/generate-seo.mjs` | Generates the static guides, sitemap, robots, llms.txt/llms-full.txt and rules.json |
| `scripts/e2e-smoke.mjs` | Serves the production build and verifies the deployment artifacts |
| `docs/` | README banner and the launch kit |

## Development

```bash
npm install
npm run dev        # playground at http://localhost:5173
npm test           # engine, CLI, LSP and web tests
npm run test:coverage  # the same, with the coverage gate enforced
npm run typecheck  # all workspaces
npm run build      # engine → SEO → web → CLI
npm run e2e        # checks the served production build
npm run sbom       # CycloneDX SBOM of the dependency tree
npm run verify     # all of the above in order
```

Requires Node 20+.

## Deployment

The playground is a static site: run `npm run build` and serve `apps/web/dist` from any static host (Cloudflare Pages, Netlify, Vercel, GitHub Pages, S3). The SEO generator reads `SITE_URL` (default `https://radtome.github.io/LockLint`) for canonical URLs, the sitemap and robots.txt:

```bash
SITE_URL=https://example.com npm run build
```

For a subpath deployment (for example `https://you.github.io/locklint/`), set both `VITE_BASE=/locklint/` and `BASE_PATH=/locklint`, and `SITE_URL=https://you.github.io/locklint`. `VITE_SITE_URL` overrides the canonical/OG URL in the SPA shell (defaults to `https://radtome.github.io/LockLint`).

A GitHub Pages workflow is included: enable Pages with **Source: GitHub Actions**, then push to `main`. It computes the base path automatically.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to add a rule, a rewrite, or a guide. If you are preparing a launch, [docs/launch.md](docs/launch.md) has a checklist and ready-to-post copy.

If LockLint saved you from a late-night lockup, a ⭐ on the repository helps other people find it.

## License

[MIT](LICENSE) © LockLint contributors.
