import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ENGINE_VERSION } from '@locklint/engine';
import { CodeBlock } from '../components/CodeBlock';
import { Terminal } from '../components/Icons';
import { docsArticle, docsFaqPage, siteUrl } from '../lib/structuredData';
import { useJsonLd } from '../lib/useJsonLd';
import { useMeta } from '../lib/useMeta';

const NAV = [
  ['install', 'Install'],
  ['cli', 'CLI'],
  ['github-action', 'GitHub Action'],
  ['other-ci', 'Other CI'],
  ['config', 'Configuration'],
  ['suppression', 'Suppressions'],
  ['engine', 'Engine library'],
  ['editor', 'Editor (LSP)'],
  ['faq', 'FAQ'],
  ['contributing', 'Contributing'],
] as const;

const INSTALL = `# npm / npx
npx locklint check db/migrate
npm install -g locklint

# GitHub Action (zero-dependency Node 24)
# uses: RadToMe/LockLint@v1

# docker
docker build -t locklint .
docker run --rm -v "$PWD:/work" -w /work locklint check db/migrate

# browser playground
# open /analyzer in this site`;

const PRECOMMIT = `# .pre-commit-config.yaml
repos:
  - repo: https://github.com/RadToMe/LockLint
    rev: v${ENGINE_VERSION}   # use the latest vX.Y.Z release tag
    hooks:
      - id: locklint`;

const MINIMAL_ACTION = `- uses: RadToMe/LockLint@v1
  with:
    changed-from: auto     # lint only .sql migrations changed in this PR
    comment: on-findings   # quiet on clean PRs; updates existing comment to "All clear"
    suggest-fixes: true    # 1-click GitHub PR suggestions for safe single-line fixes
    framework: auto        # detects Prisma, Drizzle, Supabase, Rails defaults`;

const ACTION = `name: Migration safety
on:
  pull_request:
    paths: ["**/*.sql"]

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
      - uses: RadToMe/LockLint@v1
        with:
          path: "db/migrate/**/*.sql"
          changed-from: auto
          fail-on: high
          format: sarif
          output: locklint.sarif
          comment: on-findings
          suggest-fixes: true
          framework: auto
      - uses: github/codeql-action/upload-sarif@v4
        if: always()
        with:
          sarif_file: locklint.sarif`;

const GITLAB = `# GitLab CI
# Docs: https://github.com/RadToMe/LockLint
migration-safety:
  image: node:22
  rules:
    - changes: ['db/migrate/**/*.sql']
  script:
    - npx --yes locklint check db/migrate --format junit --fail-on high > locklint.xml
  artifacts:
    when: always
    reports:
      junit: locklint.xml`;

const AZURE = `# Azure Pipelines
# Docs: https://github.com/RadToMe/LockLint
trigger:
  paths:
    include:
      - db/migrate/*

pool:
  vmImage: ubuntu-latest

steps:
  - task: NodeTool@0
    inputs:
      versionSpec: '22.x'
  - script: npx --yes locklint check db/migrate --format junit --fail-on high > locklint.xml
    displayName: LockLint migration safety
    continueOnError: true
  - task: PublishTestResults@2
    condition: always()
    inputs:
      testResultsFormat: JUnit
      testResultsFiles: locklint.xml`;

const BITBUCKET = `# Bitbucket Pipelines
# Docs: https://github.com/RadToMe/LockLint
pipelines:
  pull-requests:
    '**':
      - step:
          name: Migration safety
          image: node:22
          script:
            - npx --yes locklint check db/migrate --format pretty --fail-on high`;

const JENKINS = `// Jenkins declarative pipeline
// Docs: https://github.com/RadToMe/LockLint
pipeline {
  agent any
  stages {
    stage('Migration safety') {
      when { changeset 'db/migrate/**' }
      steps {
        sh 'npx --yes locklint check db/migrate --format junit --fail-on high > locklint.xml'
      }
      post {
        always {
          junit 'locklint.xml'
        }
      }
    }
  }
}`;

const SHELL = `# any CI, any language
npm install -g locklint
locklint check db/migrate --format sarif --fail-on high > locklint.sarif

# exit codes: 0 pass, 1 policy failure, 2 usage/IO error
# feed locklint.sarif to your code-scanning uploader`;

const POLICY = `{
  "failOn": "high",
  "postgresVersion": 15,
  "tableSizeHint": "large",
  "rules": {
    "MS024": "off",
    "MS019": "warn",
    "MS007": "error"
  },
  "baseline": ".locklint-baseline.json"
}`;

const INLINE = `-- locklint:ignore MS005
CREATE INDEX idx_users_email ON users (email);

-- locklint:ignore-next-line MS001, MS019
ALTER TABLE users ADD COLUMN plan text NOT NULL;

-- locklint:ignore-file all`;

const ENGINE = `import { analyzeSql, formatSarif, RULES } from '@locklint/engine';

const report = analyzeSql(sql, {
  policy: { failOn: 'high', postgresVersion: 15, tableSizeHint: 'large' },
});

console.log(report.summary.score, report.summary.grade);
for (const finding of report.findings) {
  console.log(finding.ruleId, finding.line, finding.lock?.level, finding.rewrite);
}

// one SARIF run with the migration's repository-relative path
const sarif = formatSarif(report, 'db/migrate/042_add_plan.sql');`;

const HELIX = `[language-server.locklint]
command = "locklint-lsp"

[[language]]
name = "sql"
language-servers = ["locklint"]`;

const NVIM = `vim.lsp.start({
  name = "locklint",
  cmd = { "locklint-lsp" },
  root_dir = vim.fn.getcwd(),
})`;

const PLUGIN = `// acme-plugin.mjs - load with --plugin or "plugins" in the config
export default {
  id: 'ACME001',
  slug: 'no-drop-table',
  title: 'ACME forbids DROP TABLE',
  severity: 'critical',
  category: 'data-loss',
  summary: 'Company policy: never drop tables in a migration.',
  evaluate: ({ operations }) =>
    operations
      .filter((op) => op.kind === 'drop_table')
      .map((op) => ({ op, message: 'DROP TABLE is banned here; rename and retire it.' })),
};`;

const CLI_COMMANDS: string[][] = [
  ['check <file | dir | ->', 'Analyze one or more migrations; "-" reads stdin.'],
  ['explain <RULE_ID>', 'Print a rule: why it matters, the lock, and safe SQL.'],
  ['init [directory]', 'Write a starter .locklint.json (--force to overwrite).'],
  ['doctor [directory]', 'Check Node, config, baseline, plugins, git and migration files.'],
  ['rules', 'List every rule with its severity (--format json for the catalog).'],
];

const CLI_FLAGS: string[][] = [
  ['--format <fmt>', 'pretty (default), json, markdown, sarif, github, junit, html'],
  ['--fail-on <sev>', 'critical, high (default), medium, low, info, never'],
  ['--pg <9-18>', 'Postgres major version for version-specific rules'],
  ['--size <hint>', 'small, medium (default), large, huge'],
  ['--table-stats <file>', 'JSON file mapping table names to row counts or size hints'],
  ['--framework <name>', 'prisma, drizzle, supabase, flyway, rails (transaction-aware MS006)'],
  ['--changed-from <ref>', 'Only check .sql files changed since a git ref'],
  ['--config <file>', 'Project config (default: .locklint.json)'],
  ['--no-config', 'Ignore .locklint.json'],
  ['--policy <file>', 'Policy overrides on top of the config'],
  ['--plugin <file>', 'Load a custom rule plugin (repeatable)'],
  ['--baseline <file>', 'Suppress findings recorded in a baseline'],
  ['--write-baseline <file>', 'Record current findings and exit 0'],
  ['--fix', 'Print the generated safe rewrites'],
  ['--fix-out <file>', 'Write the rewritten migration to a file (single input)'],
  ['--no-info', 'Hide informational findings'],
  ['--quiet', 'Only print the summary line'],
];

const FRAMEWORK_PATHS: string[][] = [
  ['Prisma', 'prisma/migrations/**/*.sql'],
  ['Drizzle', 'drizzle/**/*.sql'],
  ['Supabase', 'supabase/migrations/**/*.sql'],
  ['Flyway / Liquibase', 'db/migration/**/*.sql'],
  ['Raw SQL / Rails / Go', 'db/migrate/**/*.sql or migrations/**/*.sql'],
];

const ACTION_INPUTS: string[][] = [
  ['path', 'File, directory, glob or list to check (auto-detects Prisma/Drizzle/Supabase/Rails dirs when omitted)'],
  ['changed-from', 'Only check .sql files changed since a git ref, or "auto" for PR base / push parent'],
  ['fail-on', 'Lowest failing severity (defaults to .locklint.json / policy, or high)'],
  ['postgres-version', 'Postgres major version 9-18 (defaults to config / policy, or 15)'],
  ['table-size', 'Table size hint: small, medium, large, huge (defaults to config / policy, or medium)'],
  ['table-stats', 'Optional JSON mapping table names to row counts or size hints (no DB required)'],
  ['framework', 'auto, prisma, drizzle, supabase, flyway, rails, or none'],
  ['config / no-config', 'Explicit config JSON path, or true to ignore .locklint.json'],
  ['policy', 'Optional policy JSON overlaid on top of config'],
  ['baseline', 'Optional baseline JSON file to suppress acknowledged findings'],
  ['plugins', 'Custom rule plugin module path(s), newline- or comma-separated'],
  ['format', 'pretty (default), github, json, markdown, sarif, junit, html'],
  ['output', 'Write the report to a file (creates parent dirs; writes empty valid report on 0 matches)'],
  ['annotations', 'Emit inline GitHub annotations on findings (default true)'],
  ['summary', 'Append Markdown report to the GitHub Actions job summary (default true)'],
  ['comment', 'Sticky PR comment mode: false, on-findings, or true/always (default false)'],
  ['suggest-fixes', 'Post 1-click GitHub PR review suggestion blocks for safe single-line fixes (default false)'],
  ['playground-links', 'Include pre-loaded Playground links in PR comments for migrations <= 8 KB (default false)'],
  ['collapsible-rewrites', 'Wrap SQL rewrites in collapsible <details> blocks inside PR comments (default true)'],
  ['no-info / fix', 'Hide info findings / print generated rewrites in pretty output'],
  ['fail-on-empty', 'Fail if 0 migration files match (default false)'],
  ['working-directory', 'Subdirectory to run in for monorepos (default .)'],
  ['github-token', 'Token used for PR comments (default github.token)'],
];

const CONFIG_KEYS: string[][] = [
  ['failOn', 'critical · high · medium · low · info · never (default high)'],
  ['postgresVersion', '9–18 (default 15)'],
  ['tableSizeHint', 'small · medium · large · huge (default medium)'],
  ['tableStats', 'Map of table names to approximate row counts or size hints'],
  ['framework', 'prisma · drizzle · supabase · flyway · rails'],
  ['rules', 'Per-rule off · warn · error, e.g. { "MS024": "off" }'],
  ['baseline', 'Baseline file used by check when present'],
  ['extends', 'Inherit from another config (org-wide policy)'],
  ['exclude', 'Glob patterns to skip, e.g. ["db/legacy/**"]'],
  ['overrides', 'Per-path policy, e.g. [{ "files": ["db/legacy/**"], "rules": { "MS012": "warn" } }]'],
  ['plugins', 'Custom rule plugin module paths, e.g. ["./acme-plugin.mjs"]'],
];

export const FAQS: Array<[string, string]> = [
  [
    'Does my SQL leave my browser?',
    'No. The playground imports the engine and runs it locally. There is no backend, no account, and no SQL upload.',
  ],
  [
    'Does it execute my SQL or connect to my database?',
    'Never. It is a static analyzer over SQL text. It cannot run a migration or open a connection.',
  ],
  [
    'Is it really free?',
    'Yes: MIT licensed, no paid tier. The playground, CLI, GitHub Action and engine are all free to use, modify and self-host.',
  ],
  [
    'How accurate are the lock estimates?',
    'Lock modes are modeled from Postgres behavior. Durations are categories (metadata, scan, rewrite, index build) because real time depends on data size and hardware; the table-size hint escalates severity for slow operations.',
  ],
  [
    'Which Postgres versions are supported?',
    'Rules target Postgres 9–18, with version-specific notes. The analyzer offers 12–18, the currently supported releases. Set any version with --pg or in the config.',
  ],
  [
    'Can I use it in a commercial project?',
    'Yes. The MIT license allows commercial use, modification and redistribution.',
  ],
];

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="mt-4 overflow-x-auto rounded-xl border border-line">
      <table className="w-full min-w-[560px] text-left text-xs">
        <thead className="border-b border-line bg-surface-2/60 text-[10px] uppercase tracking-wider text-faint">
          <tr>
            {head.map((cell) => (
              <th key={cell} className="px-3 py-2.5 font-semibold">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {rows.map((row) => (
            <tr key={row.join('|')}>
              {row.map((cell, index) => (
                <td key={index} className={`px-3 py-2.5 ${index === 0 ? 'font-mono text-fg' : 'text-muted'}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className="text-xl font-bold text-fg">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function DocsPage() {
  useMeta(
    'Documentation — LockLint CLI, GitHub Action, engine and configuration',
    'Install LockLint, run the CLI, wire the GitHub Action with SARIF uploads, configure policy and baselines, suppress findings, and use the engine as a TypeScript library.',
  );
  useJsonLd([docsArticle(siteUrl()), docsFaqPage(FAQS)]);

  return (
    <div className="container-page py-10 lg:grid lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-10">
      <aside className="mb-8 lg:mb-0">
        <div className="lg:sticky lg:top-24">
          <p className="text-[11px] font-bold uppercase tracking-wider text-faint">On this page</p>
          <nav className="mt-3 flex flex-wrap gap-1.5 lg:flex-col lg:gap-0.5" aria-label="Docs sections">
            {NAV.map(([id, label]) => (
              <a
                key={id}
                href={`#${id}`}
                className="rounded-lg px-2.5 py-2 text-xs font-medium text-muted transition hover:bg-surface-2 hover:text-fg"
              >
                {label}
              </a>
            ))}
          </nav>
          <div className="mt-5 hidden rounded-xl border border-line bg-surface/60 p-3 lg:block">
            <p className="text-[11px] leading-5 text-muted">LockLint is MIT licensed and free to self-host.</p>
            <Link to="/analyzer" className="link mt-2 inline-block text-[11px] font-semibold">
              Open the analyzer →
            </Link>
          </div>
        </div>
      </aside>

      <article className="min-w-0 space-y-12">
        <header>
          <p className="eyebrow">Documentation</p>
          <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-fg sm:text-4xl">Everything, in one page.</h1>
          <p className="mt-3 max-w-2xl text-sm leading-7 text-muted">
            The browser analyzer needs no setup. Everything below is for running the same check in a
            terminal, in CI, or inside your own tooling.
          </p>
        </header>

        <Section id="install" title="Install">
          <p className="prose-migra">
            LockLint runs on Node 20+. Use the browser playground, the npm CLI, the GitHub Action, or Docker.
          </p>
          <CodeBlock className="mt-4" language="bash" title="terminal" code={INSTALL} />
          <p className="prose-migra mt-6">Prefer a pre-commit hook?</p>
          <CodeBlock className="mt-3" language="yaml" title="pre-commit" code={PRECOMMIT} />
        </Section>

        <Section id="cli" title="CLI">
          <h3 className="flex items-center gap-2 text-sm font-bold text-fg">
            <Terminal className="h-4 w-4 text-accent" /> Commands
          </h3>
          <Table head={['Command', 'What it does']} rows={CLI_COMMANDS} />
          <h3 className="mt-6 text-sm font-bold text-fg">Flags for check</h3>
          <Table head={['Flag', 'Description']} rows={CLI_FLAGS} />
          <p className="prose-migra mt-3">
            Exit codes: <code>0</code> passed, <code>1</code> policy failure, <code>2</code> usage or IO
            error. Multiple files, directories and globs are accepted; with several files the JSON output wraps
            them in <code>{'{ files: [...] }'}</code> and SARIF merges all results into a single GitHub
            Code Scanning run.
          </p>
        </Section>

        <Section id="github-action" title="GitHub Action">
          <p className="prose-migra">
            Check every migration in a pull request, post a sticky PR comment with safe SQL rewrites, and
            optionally upload SARIF to code scanning.
          </p>
          <CodeBlock className="mt-4" code={MINIMAL_ACTION} language="yaml" title="minimal step" />
          <p className="prose-migra mt-3">
            Want to roll out non-blocking first? Add <code>fail-on: never</code> alongside{' '}
            <code>comment: true</code> so reviewers see lock warnings and safe rewrites before enforcing the
            gate.
          </p>
          <h3 className="mt-6 text-sm font-bold text-fg">Common framework path globs</h3>
          <Table head={['Framework / Tool', 'path input']} rows={FRAMEWORK_PATHS} />
          <h3 className="mt-6 text-sm font-bold text-fg">Full workflow with SARIF &amp; Code Scanning</h3>
          <CodeBlock className="mt-3" code={ACTION} language="yaml" title=".github/workflows/locklint.yml" />
          <p className="prose-migra mt-3">
            Use <code>@v1</code> to track the latest <code>v1.x</code> release, or pin an exact tag (
            <code>RadToMe/LockLint@v{ENGINE_VERSION}</code>) or full commit SHA for immutable workflows. Fork
            PRs get a read-only token, so keep the SARIF upload and comment steps in a{' '}
            <code>pull_request_target</code> workflow if you need them there.
          </p>
          <Table head={['Input', 'Description']} rows={ACTION_INPUTS} />
        </Section>

        <Section id="other-ci" title="Other CI">
          <p className="prose-migra">
            The CLI is the integration point for everything that is not GitHub.
          </p>
          <CodeBlock className="mt-4" code={GITLAB} language="yaml" title="GitLab CI" />
          <CodeBlock className="mt-4" code={AZURE} language="yaml" title="Azure Pipelines" />
          <CodeBlock className="mt-4" code={BITBUCKET} language="yaml" title="Bitbucket Pipelines" />
          <CodeBlock className="mt-4" code={JENKINS} language="groovy" title="Jenkinsfile" />
          <CodeBlock className="mt-4" code={SHELL} language="bash" title="any pipeline" />
        </Section>

        <Section id="config" title="Configuration">
          <p className="prose-migra">
            Put this in <code>.locklint.json</code> at the repository root (or pass{' '}
            <code>--config</code>). Generate a starter with <code>locklint init</code>; editors validate it
            with <code>locklint.schema.json</code>. Flags override the file.
          </p>
          <CodeBlock className="mt-4" code={POLICY} language="json" title=".locklint.json" />
          <Table head={['Key', 'Values']} rows={CONFIG_KEYS} />
        </Section>

        <Section id="suppression" title="Suppressions">
          <p className="prose-migra">
            Silence a false positive on one statement, or acknowledge existing findings with a baseline so
            you can adopt LockLint without fixing everything first.
          </p>
          <CodeBlock className="mt-4" code={INLINE} language="sql" title="inline directives" />
          <CodeBlock
            className="mt-4"
            language="bash"
            title="baseline"
            code={`locklint check db/migrate --write-baseline .locklint-baseline.json
locklint check db/migrate --baseline .locklint-baseline.json`}
          />
          <p className="prose-migra mt-3">
            Suppressed findings do not affect the risk score or the policy gate. Baselines are keyed by
            file, rule and line, so regenerate them after editing a migration.
          </p>
        </Section>

        <Section id="engine" title="Engine library">
          <p className="prose-migra">
            The analyzer is a pure TypeScript function: no clock, network, filesystem or database. Embed it
            in editors, dashboards or your own linter with <code>npm install @locklint/engine</code>.
          </p>
          <CodeBlock className="mt-4" code={ENGINE} language="ts" title="analyze.ts" />
          <p className="prose-migra mt-3">
            Main exports: <code>analyzeSql</code>, <code>parseSql</code>, <code>extractOperations</code>,{' '}
            <code>getLockInfo</code>, <code>RULES</code>, <code>getRule</code>, <code>normalizePolicy</code>,{' '}
            <code>formatMarkdown</code>, <code>formatSarif</code>.
          </p>
          <p className="prose-migra mt-6">
            Custom rules are plugins: a module exporting a rule descriptor and an <code>evaluate</code>{' '}
            function. Load them with <code>--plugin</code> or the <code>plugins</code> config key. Plugin
            findings flow through the same scoring, policy, filtering and output as built-in rules, and a
            crashing plugin is skipped instead of failing the run.
          </p>
          <CodeBlock className="mt-4" code={PLUGIN} language="js" title="acme-plugin.mjs" />
        </Section>

        <Section id="editor" title="Editor (LSP)">
          <p className="prose-migra">
            <code>locklint-lsp</code> speaks the Language Server Protocol over stdio, so any editor with an
            LSP client gets the same findings while you write a migration, including quick fixes that apply
            the safe rewrite. Install it globally with <code>npm install -g @locklint/lsp</code>. A VS Code
            extension wrapper lives in <code>editors/vscode</code>.
          </p>
          <CodeBlock className="mt-4" language="toml" title="Helix (languages.toml)" code={HELIX} />
          <CodeBlock className="mt-4" language="lua" title="Neovim (init.lua)" code={NVIM} />
        </Section>

        <Section id="faq" title="FAQ">
          <div className="space-y-4">
            {FAQS.map(([question, answer]) => (
              <div key={question} className="rounded-xl border border-line bg-surface/50 p-4">
                <h3 className="text-sm font-bold text-fg">{question}</h3>
                <p className="mt-1.5 text-xs leading-6 text-muted">{answer}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section id="contributing" title="Contributing">
          <p className="prose-migra">
            Issues and pull requests are welcome. New rules are the easiest way to contribute: add a catalog
            entry, a detector, and a dangerous + safe SQL test.
          </p>
          <CodeBlock
            className="mt-4"
            language="bash"
            title="terminal"
            code={`npm install
npm run verify   # tests, typecheck, production build and the E2E smoke test`}
          />
          <p className="prose-migra mt-3">
            Read <code>CONTRIBUTING.md</code> in the repository, or open an issue with your migration SQL
            (redacted) and the output you expected.
          </p>
        </Section>
      </article>
    </div>
  );
}
