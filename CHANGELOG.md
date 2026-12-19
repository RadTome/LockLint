# Changelog

All notable changes to this project are documented here. The format is based
on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project
adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
