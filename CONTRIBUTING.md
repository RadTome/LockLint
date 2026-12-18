# Contributing to LockLint

Thanks for helping make Postgres migrations boring. This project is MIT
licensed and contributions of all sizes are welcome: rules, rewrites, docs,
guides, bug reports and UI polish.

## Setup

```bash
npm install
npm run build:engine   # the web app, CLI and SEO generator consume the engine dist
npm run dev            # http://localhost:5173
```

Requires Node 20+.

## Before you open a PR

```bash
npm run verify   # tests, typecheck, production build and the E2E smoke test
```

A PR that does not pass `npm run verify` will not be merged. Keep commits
focused and describe the *migration hazard* a change addresses.

## Adding a rule

The engine is the heart of the project, and rules are the easiest way in.

1. **Catalog** (`packages/engine/src/catalog.ts`): add a `RuleDoc` with a stable
   ID (`MS031`, ...), a kebab-case slug, severity, category, summary, lock
   explanation, a dangerous example, a safe example and SEO keywords.
   The catalog is the single source of truth: it powers the UI, the CLI and
   the static guides.
2. **Detector** (`packages/engine/src/rules.ts`): match the parsed operation
   and push a finding. Reuse the lock model in `locks.ts` where possible.
3. **Rewrite** (`packages/engine/src/rewrites.ts`): if there is a safe
   multi-step alternative, generate it.
4. **Tests** (`packages/engine/test/rules.test.ts`): at minimum one dangerous
   SQL sample that triggers the rule and one safe sample that does not.
5. Run `npm run verify`. The SEO generator will automatically emit a guide for
   the new rule.

## Adding a guide

Practical, search-driven pages live in `scripts/seo-data.mjs` as `EXTRA_PAGES`
entries. Each entry needs a slug, title, description, intro, what-happens,
dangerous SQL, safe SQL, rule IDs, a checklist and at least two FAQs.

## Adding a CLI feature

The CLI is intentionally small (`packages/cli/src/run.ts`): argument parsing,
report formatting and exit codes. Keep it dependency-free and test it in
`packages/cli/test/cli.test.ts` by injecting IO and a file reader.

## Style

- TypeScript strict mode; no `any` unless unavoidable.
- The engine must stay deterministic: no clock, no network, no filesystem, no
  randomness.
- Prefer plain functions and small modules over abstractions.
- Match the existing formatting (2 spaces, single quotes, trailing commas).

## Reporting bugs

Include the migration SQL (redact anything sensitive), the CLI or playground
output, and the expected result. Security issues should follow
[SECURITY.md](SECURITY.md), not a public issue.
