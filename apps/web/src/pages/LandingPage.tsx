import type { ComponentType } from 'react';
import { Link } from 'react-router-dom';
import { ENGINE_VERSION, RULES } from '@locklint/engine';
import { Faq } from '../components/Faq';
import { ArrowRight, Check, FileCode, Gauge, GitBranch, Github, Lock, ShieldCheck, Spark, Terminal } from '../components/Icons';
import { LiveDemo } from '../components/LiveDemo';
import { RuleCard } from '../components/RuleCard';
import { siteUrl, softwareApplication, webSite } from '../lib/structuredData';
import { useJsonLd } from '../lib/useJsonLd';
import { useMeta } from '../lib/useMeta';
import { REPO_URL } from '../lib/site';

interface Feature {
  icon: ComponentType<{ className?: string }>;
  title: string;
  body: string;
}

const FEATURES: Feature[] = [
  {
    icon: Lock,
    title: 'Lock-aware findings',
    body: 'Every operation is mapped to its Postgres lock mode, whether it blocks reads or writes, and how long it can hold on.',
  },
  {
    icon: FileCode,
    title: 'Safe rewrites, not just warnings',
    body: 'Get the expand/backfill/contract SQL for dangerous ALTERs, concurrent index builds, NOT VALID constraints and more.',
  },
  {
    icon: Gauge,
    title: 'Risk score & policy gate',
    body: 'A deterministic 0–100 score and a configurable fail threshold make migration review objective instead of vibes.',
  },
  {
    icon: GitBranch,
    title: 'CI-ready output',
    body: 'Pretty, GitHub annotations, JSON, Markdown for PR comments, SARIF for code scanning, JUnit XML and HTML: 7 formats from one engine. CLI exit codes: 0 pass, 1 policy failure, 2 usage error.',
  },
  {
    icon: ShieldCheck,
    title: 'Private by construction',
    body: 'The analyzer runs entirely in your browser. There is no backend, no account, and no SQL upload.',
  },
  {
    icon: Terminal,
    title: 'Free and open source',
    body: 'MIT licensed. Run the CLI locally, wire it into a GitHub Action, or embed the engine in your own tooling.',
  },
];

const FAQS = [
  {
    q: 'Does my SQL leave my browser?',
    a: 'No. The analyzer on this site imports the engine and runs it locally. There is no hosted API, no account, and no server that receives your SQL.',
  },
  {
    q: 'Is this a replacement for reviewing migrations?',
    a: 'No. LockLint catches lock, rewrite, and data-loss hazards. It cannot know your application semantics, so a human should still review correctness, rollback plans and backups.',
  },
  {
    q: 'Which Postgres versions are supported?',
    a: 'Rules target Postgres 9–18, with version-specific notes (for example, the fast-default behavior introduced in 11, or REINDEX CONCURRENTLY in 12). The analyzer offers 12–18, the currently supported releases; the CLI accepts any version with --pg or the config.',
  },
  {
    q: 'How accurate are the lock estimates?',
    a: 'Lock modes are exact; durations are categorized (metadata, scan, rewrite, index build) because actual time depends on data size and hardware. The table-size hint escalates severity for slow operations.',
  },
  {
    q: 'Is it really free?',
    a: 'Yes. LockLint is MIT licensed with no paid tier: the playground, the CLI, the GitHub Action and the engine are all free to use, modify and self-host.',
  },
  {
    q: 'How do I add it to CI?',
    a: 'Run the CLI on a migration file, or use the GitHub Action from this repository. Set --fail-on (or a policy file) to choose which severity fails the build, and upload the SARIF output to GitHub code scanning.',
  },
];

const FAILURE_MODES = [
  {
    title: 'The lock queue',
    body: 'One ALTER waits behind a long query. Every query after it waits behind the ALTER. The database looks fine, then everything times out.',
    code: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;',
    tag: 'ACCESS EXCLUSIVE',
  },
  {
    title: 'The invisible rewrite',
    body: 'A type change looks like metadata. Postgres copies every row and every index, and the table is unavailable for the whole copy.',
    code: 'ALTER TABLE events ALTER COLUMN id TYPE bigint;',
    tag: 'full rewrite',
  },
  {
    title: 'The index that stops writes',
    body: 'CREATE INDEX allows reads but blocks writes for the entire build. On a busy table, that build is measured in minutes.',
    code: 'CREATE INDEX idx_orders_customer ON orders (customer_id);',
    tag: 'SHARE lock',
  },
];

const PREVIEW_IDS = ['MS001', 'MS003', 'MS005', 'MS006', 'MS007', 'MS019'];
const PREVIEW_RULES = RULES.filter((rule) => PREVIEW_IDS.includes(rule.id));

export function LandingPage() {
  useMeta(
    'LockLint — Catch dangerous Postgres migrations before they lock production',
    'Free, open-source, private Postgres migration analyzer. Detect ACCESS EXCLUSIVE locks, table rewrites, and unsafe DDL, get safe rewrites, and gate CI with the CLI or GitHub Action.',
  );
  useJsonLd([softwareApplication(siteUrl()), webSite(siteUrl())]);

  return (
    <>
      <section className="relative overflow-hidden border-b border-line/60">
        <div className="grid-bg absolute inset-0" aria-hidden="true" />
        <div className="container-page relative grid gap-10 py-14 lg:grid-cols-[1.02fr_1fr] lg:items-center lg:gap-12 lg:py-20">
          <div className="animate-fade-up">
            <span className="chip border-accent/20 bg-accent/5 text-accent">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
              Free & open source · MIT
            </span>
            <h1 className="mt-5 text-balance text-4xl font-bold leading-[1.05] tracking-tight text-fg sm:text-5xl lg:text-[3.35rem]">
              Ship Postgres migrations without the <span className="text-accent">2 a.m. lockup.</span>
            </h1>
            <p className="mt-5 max-w-xl text-[15px] leading-7 text-muted sm:text-base">
              Paste a migration and see exactly which locks it takes, what it rewrites, and how to make it
              safe. {RULES.length} lock-aware rules, safe multi-step rewrites, and zero database connection.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link to="/analyzer" className="btn-primary">
                Scan your migration
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link to="/rules" className="btn-ghost">
                Browse the {RULES.length} rules
              </Link>
            </div>
            <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-faint">
              {['Runs in your browser', 'SQL never uploaded', 'No account required'].map((item) => (
                <li key={item} className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-accent" />
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="animate-fade-up [animation-delay:120ms]">
            <LiveDemo />
          </div>
        </div>
      </section>

      <section className="border-b border-line/60 bg-surface/30">
        <div className="container-page grid grid-cols-2 gap-6 py-7 md:grid-cols-4">
          {[
            [String(RULES.length), 'lock-aware rules'],
            ['0', 'database connections'],
            ['7', 'output formats'],
            ['9–18', 'Postgres versions'],
          ].map(([value, label]) => (
            <div key={label}>
              <p className="text-2xl font-bold tracking-tight text-fg">{value}</p>
              <p className="mt-0.5 text-[11px] uppercase tracking-wider text-faint">{label}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-page py-16 sm:py-20">
        <div className="max-w-2xl">
          <p className="eyebrow">The failure mode</p>
          <h2 className="section-heading mt-2">The dangerous part isn’t the SQL. It’s the lock.</h2>
          <p className="prose-migra mt-4">
            Postgres DDL looks instant and behaves like a maintenance window. LockLint models what each
            statement actually requests, so you find out before your users do.
          </p>
        </div>
        <div className="mt-8 grid gap-5 md:grid-cols-3">
          {FAILURE_MODES.map((mode, index) => (
            <div key={mode.title} className="card p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-faint">0{index + 1}</span>
                <span className="chip !text-[10px] text-high">{mode.tag}</span>
              </div>
              <h3 className="mt-4 text-base font-bold text-fg">{mode.title}</h3>
              <p className="mt-2 text-xs leading-6 text-muted">{mode.body}</p>
              <code className="mt-4 block overflow-x-auto rounded-lg border border-line bg-canvas p-3 text-[11px] leading-5 text-high/90">
                {mode.code}
              </code>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y border-line/60 bg-surface/30">
        <div className="container-page py-16 sm:py-20">
          <div className="max-w-2xl">
            <p className="eyebrow">What you get</p>
            <h2 className="section-heading mt-2">A second pair of eyes that never blinks.</h2>
            <p className="prose-migra mt-4">
              Deterministic analysis, explainable findings, and the actual SQL to fix them.
            </p>
          </div>
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="card card-hover p-5">
                <feature.icon className="h-5 w-5 text-accent" />
                <h3 className="mt-3.5 text-sm font-bold text-fg">{feature.title}</h3>
                <p className="mt-1.5 text-xs leading-6 text-muted">{feature.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="container-page py-16 sm:py-20">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-xl">
            <p className="eyebrow">The rulebook</p>
            <h2 className="section-heading mt-2">{RULES.length} ways a migration can hurt you.</h2>
            <p className="prose-migra mt-4">
              Each rule has a stable ID, a severity, a lock explanation, and a safe pattern. Browse a few:
            </p>
          </div>
          <Link to="/rules" className="btn-ghost">
            All {RULES.length} rules
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {PREVIEW_RULES.map((rule) => (
            <RuleCard key={rule.id} rule={rule} />
          ))}
        </div>
      </section>

      <section className="border-y border-line/60 bg-surface/30">
        <div className="container-page grid gap-10 py-16 sm:py-20 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
          <div>
            <p className="eyebrow">How it works</p>
            <h2 className="section-heading mt-2">From migration to merge, in three steps.</h2>
            <ol className="mt-7 space-y-6">
              {[
                ['Paste or run the SQL', 'The browser workbench analyzes locally. CI runs the same engine through the CLI.'],
                ['Read the lock report', 'Each finding shows the lock mode, the affected table, the risk, and the safe rewrite.'],
                ['Gate the merge', 'Set failOn in your policy, upload SARIF to GitHub, and stop dangerous migrations automatically.'],
              ].map(([title, body], index) => (
                <li key={title} className="flex gap-4">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-accent/30 bg-accent/10 font-mono text-xs font-bold text-accent">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-fg">{title}</h3>
                    <p className="mt-1 text-xs leading-6 text-muted">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <div className="card overflow-hidden">
            <div className="flex items-center gap-2 border-b border-line bg-surface-2/60 px-4 py-2.5">
              <span className="h-2.5 w-2.5 rounded-full bg-critical/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-medium/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-ok/70" />
              <span className="ml-2 font-mono text-[11px] text-faint">ci / migration-check</span>
            </div>
            <div className="space-y-3 p-4 font-mono text-[12px] leading-6">
              <p className="text-faint">$ locklint check db/migrate/042_add_plan.sql</p>
              <p className="text-fg">LockLint {ENGINE_VERSION} · score 37/100 (F) · severe risk</p>
              <p className="text-high">CRITICAL MS001 line 2 · users.plan</p>
              <p className="pl-4 text-muted">ADD COLUMN NOT NULL without a default scans every row under ACCESS EXCLUSIVE.</p>
              <p className="text-medium">MEDIUM MS019 line 2 · users.plan</p>
              <p className="pl-4 text-muted">Missing lock_timeout preamble.</p>
              <p className="text-critical">Policy: FAIL (MS001) · exit code 1</p>
            </div>
          </div>
        </div>
      </section>

      <section className="container-page py-16 sm:py-20">
        <div className="mx-auto max-w-3xl text-center">
          <p className="eyebrow">Open source</p>
          <h2 className="section-heading mt-2">Free as in MIT.</h2>
          <p className="prose-migra mx-auto mt-4 max-w-xl">
            No paid tier, no hosted gate, no account. The engine, CLI, GitHub Action and this playground are
            one MIT-licensed project you can run anywhere.
          </p>
          <div className="mx-auto mt-8 grid max-w-2xl gap-3 text-left sm:grid-cols-3">
            {[
              ['Browser playground', 'No install: the whole engine runs in your tab.'],
              ['GitHub Action', 'Pin a full commit SHA in any workflow.'],
              ['Docker or source', 'Build the image, or npm install and npm run build.'],
            ].map(([title, body]) => (
              <div key={title} className="card p-4">
                <p className="font-mono text-xs font-bold text-accent">{title}</p>
                <p className="mt-1.5 text-xs leading-6 text-muted">{body}</p>
              </div>
            ))}
          </div>
          <pre className="mx-auto mt-6 max-w-md overflow-x-auto rounded-xl border border-line bg-canvas px-4 py-3 text-left font-mono text-xs text-fg/90">
            <span className="text-faint">$ </span>node packages/cli/dist/cli.js check db/migrate
          </pre>
          <p className="mx-auto mt-2 max-w-md text-left text-[11px] text-faint">
            From a source checkout. The npm package is pending the first release.
          </p>
        </div>
      </section>

      <section className="border-t border-line/60 bg-surface/30">
        <div className="container-page grid gap-10 py-16 sm:py-20 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <p className="eyebrow">FAQ</p>
            <h2 className="section-heading mt-2">Questions, answered.</h2>
            <p className="prose-migra mt-4">
              Still stuck? The <Link to="/docs" className="link">docs</Link> cover the CLI, policy, GitHub
              Action and contributing.
            </p>
          </div>
          <Faq items={FAQS} />
        </div>
      </section>

      <section className="container-page py-16 sm:py-20">
        <div className="relative overflow-hidden rounded-3xl border border-accent/25 bg-accent/[0.06] p-8 text-center sm:p-12">
          <div className="grid-bg absolute inset-0 opacity-40" aria-hidden="true" />
          <div className="relative">
            <Spark className="mx-auto h-6 w-6 text-accent" />
            <h2 className="mx-auto mt-4 max-w-2xl text-balance text-2xl font-bold tracking-tight text-fg sm:text-3xl">
              Your next migration is either boring or an incident. Check it first.
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-muted">
              No account, no database connection, no SQL leaves the page. Just paste and see.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link to="/analyzer" className="btn-primary">
                Open the analyzer
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link to="/docs" className="btn-ghost">
                Read the docs
              </Link>
              <a href={REPO_URL} className="btn-ghost">
                <Github className="h-4 w-4" />
                Star on GitHub
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
