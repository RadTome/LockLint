# Changelog

All notable changes to this project are documented here. The format is based
on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project
adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.1.0] - 2026-12-25

### Added
- **Quiet-on-pass PR comments (`comment: on-findings`)**: stays silent on clean PRs with no prior comment, and updates an existing sticky comment to `All clear` once findings are resolved.
- **Collapsible SQL rewrites (`collapsible-rewrites: true`)**: wraps multi-step safe rewrites in `<details>` blocks inside PR comments.
- **Zero-config path & framework auto-detection (`framework: auto`)**: detects `prisma/schema.prisma`, `drizzle.config.*`, `supabase/config.toml`, and `db/schema.rb`, automatically selecting default migration directories when `path` is omitted.
- **1-click GitHub PR review suggestions (`suggest-fixes: true`)**: posts deduplicated inline ```` ```suggestion ```` blocks for safe, zero-placeholder single-line fixes (`CREATE INDEX`, `CREATE UNIQUE INDEX`, `DROP INDEX`, `REINDEX`, `SET lock_timeout`).
- **Same-migration `CREATE TABLE` tracking**: suppresses false-positive lock warnings (`MS001`, `MS002`, `MS003`, `MS004`, `MS005`, `MS008`, `MS009`, `MS021`, `MS022`, `MS024`, `MS027`) on tables created earlier in the same migration (while still flagging FKs to existing tables and `CONCURRENTLY` inside transactions).
- **Per-table size statistics (`tableStats` / `--table-stats` / `table-stats`)**: zero-connection JSON map of approximate row counts or size hints that escalates hot tables and de-escalates tiny tables.
- **Framework-aware transactional `MS006` detection**: flags `CONCURRENTLY` operations when `framework` implies transactions (`prisma`, `drizzle`, `flyway`, `rails`) unless disabled.
- **Three new rules (`MS035`–`MS037`, 37 total)**:
  - `MS035`: `ENABLE ROW LEVEL SECURITY` without a matching `CREATE POLICY`.
  - `MS036`: `CREATE TABLE` without a `PRIMARY KEY`.
  - `MS037`: Unbounded (`0`) or excessive (`> 30s`) `lock_timeout`.
- **Opt-in Playground deep links (`playground-links: true`)**: attaches pre-loaded `#s=` analyzer URLs in PR comments for migrations up to 8 KB.

### Fixed
- Replaced the trailing-semicolon regex in `trimSemicolon` (`packages/engine/src/rewrites.ts`) with a linear-time loop (resolves CodeQL `js/polynomial-redos`).
- Scoped `editors/vscode` npm override for `@vscode/vsce` → `minimatch@11.x` (resolves Dependabot `minimatch` advisories while keeping `vscode-languageclient` on `5.1.9`).

## [1.0.3] - 2026-12-25

### Added
- PR comment attribution footer (`Checked by LockLint · Playground · Rules`) in the GitHub Action.
- Playground → GitHub Action copyable workflow generator with framework presets (`SQL / Rails`, `Prisma`, `Drizzle`, `Supabase`) synced to your Postgres version, table size, and fail threshold.
- Drizzle and Supabase Postgres migration safety SEO guides.
- PR comment preview SVG (`docs/pr-comment-preview.svg`) for the README and Marketplace listing.
- Automated stats tracking workflow and reporting (`STATS.md`).
- Automated moving major-tag (`v1`) updates in `.github/workflows/release.yml` for stable `v*.*.*` releases.

### Changed
- Overhauled `README.md`, `DocsPage`, `LandingPage`, CI examples, and the VS Code extension README for live npm packages (`locklint`, `@locklint/engine`, `@locklint/lsp`) and `RadToMe/LockLint@v1`.

### Fixed
- CLI version reporting now references `ENGINE_VERSION` directly.

## [1.0.2] - 2026-12-20

### Added
- Coverage-gated test suite (v8 provider with enforced thresholds), seeded fuzz/robustness tests for the engine, and unit tests for baselines, the lock model, prerendering and web components.
- Custom rule plugins (`--plugin`, `plugins` config key) with failure isolation, and LSP quick fixes that apply safe rewrites.
- VS Code extension wrapper in `editors/vscode`.
- SBOM generation (`npm run sbom`, CycloneDX) uploaded with releases.
- `--fix-out <file>` writes the rewritten migration (only offending statements are replaced).
- Diff-aware checks (`--changed-from <ref>`), JUnit XML and HTML report formats, and `rules --format json`.
- Config `extends` for shared org policy, `exclude` globs and per-path `overrides`, backed by a small glob matcher.
- CI templates for GitHub, GitLab, Azure Pipelines, Bitbucket and Jenkins in `examples/ci/`.
- npm provenance on releases (`--provenance`) and publishing of `@locklint/lsp`.
- Inline suppression comments: `locklint:ignore`, `ignore-next-line` and `ignore-file` (with `all` or specific rule ids).
- Baseline files (`--baseline`, `--write-baseline`) for adopting LockLint on existing repositories.
- `.locklint.json` project config discovery (`--config`, `--no-config`) with an optional baseline path.
- Multi-file and directory input with combined JSON, Markdown, SARIF (single-run, GitHub Code Scanning compliant) and GitHub annotation output.
- Four new rules (MS031–MS034): explicit `LOCK TABLE`, `REFRESH MATERIALIZED VIEW`, `ALTER TYPE ... ADD VALUE` in a transaction, and `SET LOGGED/UNLOGGED`.
- Zero-dependency Node 24 GitHub Action (`action/index.mjs`) for checking migration globs and changed files, emitting SARIF/annotations, appending Job Summaries, and posting sticky PR comments.
- `github` output format with inline GitHub annotations in the CLI.
- Dockerfile and pre-commit hook.
- `locklint-lsp` Language Server (full document sync, push diagnostics) for editor integration.
- Static prerendering of every route (landing, analyzer, rule catalog, 34 rule pages, docs and legal pages) for GitHub Pages and crawlers that do not run JavaScript.
- `locklint explain <RULE_ID>`, `locklint init [directory]`, and stdin input (`locklint check -`).
- JSON schema for `.locklint.json` and file upload/drag-and-drop in the playground.
- README banner and a launch kit in `docs/`.
- MIT license, contributing guide, security policy and CI workflows.

### Changed
- LockLint is now a free, open-source project: the paid CI API, billing,
  account pages and quotas were removed.
- The playground, CLI, GitHub Action and engine are all free to use and
  self-host.

## [0.1.0]

### Added
- Lock-aware Postgres migration engine with 30 rules, lock model, risk
  scoring, policy, safe rewrites and Markdown/SARIF output.
- CLI with `pretty`, `json`, `markdown` and `sarif` formats, policy files and
  exit codes.
- Browser playground with analyzers, rule catalog, docs and share links.
- 60+ static SEO guides, sitemap, robots.txt and llms.txt.
