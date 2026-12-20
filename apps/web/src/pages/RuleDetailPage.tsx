import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { analyzeSql, RULES } from '@locklint/engine';
import { CodeBlock } from '../components/CodeBlock';
import { FindingCard } from '../components/FindingCard';
import { ArrowRight, Lock } from '../components/Icons';
import { SeverityBadge } from '../components/SeverityBadge';
import { encodeState } from '../lib/share';
import { ruleBreadcrumb, siteUrl } from '../lib/structuredData';
import { useJsonLd } from '../lib/useJsonLd';
import { useMeta } from '../lib/useMeta';

export function RuleDetailPage() {
  const { slug } = useParams();
  const rule = RULES.find((item) => item.slug === slug);
  useMeta(
    rule ? `${rule.id} ${rule.title} — LockLint` : 'Rule not found — LockLint',
    rule?.summary,
  );
  const breadcrumb = rule ? ruleBreadcrumb(siteUrl(), rule.slug) : null;
  useJsonLd(breadcrumb ? [breadcrumb] : []);

  const report = useMemo(
    () => (rule ? analyzeSql(rule.badExample, { policy: { failOn: 'high' } }) : null),
    [rule],
  );

  if (!rule || !report) {
    return (
      <div className="container-page py-20 text-center">
        <p className="font-mono text-xs text-faint">404</p>
        <h1 className="mt-2 text-2xl font-bold text-fg">That rule does not exist.</h1>
        <Link to="/rules" className="btn-ghost mt-5">
          Back to the rule catalog
        </Link>
      </div>
    );
  }

  const related = RULES.filter((item) => item.id !== rule.id && item.category === rule.category).slice(0, 3);
  const analyzerLink = `/analyzer#s=${encodeState({
    v: 1,
    sql: rule.badExample,
    pg: 15,
    size: 'medium',
    failOn: 'high',
    includeInfo: true,
  })}`;

  return (
    <div className="container-page py-9">
      <nav className="flex flex-wrap items-center gap-2 text-[11px] text-faint" aria-label="Breadcrumb">
        <Link to="/rules" className="hover:text-fg">Rules</Link>
        <span aria-hidden="true">/</span>
        <span className="text-muted">{rule.id}</span>
      </nav>

      <div className="mt-5 flex flex-wrap items-start justify-between gap-5">
        <div className="max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={rule.severity} />
            <span className="font-mono text-[11px] font-semibold text-faint">{rule.id}</span>
            <span className="chip">{rule.category}</span>
          </div>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-fg sm:text-4xl">{rule.title}</h1>
          <p className="mt-3 text-sm leading-7 text-muted">{rule.summary}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`${import.meta.env.BASE_URL}guides/${rule.slug}/`} className="btn-ghost !py-2 !text-xs">
            Read the full guide
          </a>
          <Link to={analyzerLink} className="btn-primary !py-2 !text-xs">
            Try it in the analyzer
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      <div className="mt-9 grid gap-6 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-8">
          <section>
            <h2 className="text-lg font-bold text-fg">Why it’s dangerous</h2>
            <p className="prose-migra mt-2">{rule.why}</p>
          </section>

          <section className="rounded-2xl border border-line bg-surface/70 p-5">
            <div className="flex items-center gap-2 text-high">
              <Lock className="h-4 w-4" />
              <h2 className="text-sm font-bold uppercase tracking-wider">Lock behavior</h2>
            </div>
            <p className="mt-2 text-sm leading-6 text-muted">{rule.lock}</p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">The dangerous pattern</h2>
            <p className="prose-migra mt-1 mb-3 text-xs">This SQL triggers {rule.id} in LockLint.</p>
            <CodeBlock code={rule.badExample} title="migration.sql · before" />
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">A safer approach</h2>
            <p className="prose-migra mt-1 mb-3 text-xs">
              Multi-step migrations are usually safer than one clever statement. Always test on a production-like
              copy first.
            </p>
            <CodeBlock code={rule.goodExample} title="migration.sql · after" />
          </section>

          <section>
            <h2 className="text-lg font-bold text-fg">What LockLint reports</h2>
            <div className="mt-3 space-y-2.5">
              {report.findings.filter((finding) => finding.ruleId === rule.id).length === 0 ? (
                <p className="rounded-xl border border-dashed border-line bg-surface/40 p-4 text-xs text-muted">
                  The engine needs more context to trigger this rule on the example. It will still match real
                  migrations with the full statement shape.
                </p>
              ) : (
                report.findings
                  .filter((finding) => finding.ruleId === rule.id)
                  .map((finding, index) => (
                    <FindingCard key={`${finding.ruleId}-${index}`} finding={finding} defaultOpen={index === 0} />
                  ))
              )}
            </div>
          </section>
        </div>

        <aside className="space-y-4">
          <div className="card p-5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-fg">Rule facts</h2>
            <dl className="mt-3 space-y-3 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Rule ID</dt>
                <dd className="font-mono text-fg">{rule.id}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Severity</dt>
                <dd><SeverityBadge severity={rule.severity} /></dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Category</dt>
                <dd className="capitalize text-fg">{rule.category}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-faint">Deterministic</dt>
                <dd className="text-ok">yes</dd>
              </div>
            </dl>
          </div>

          <div className="card p-5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-fg">Related rules</h2>
            <ul className="mt-3 space-y-2.5">
              {related.map((item) => (
                <li key={item.id}>
                  <Link to={`/rules/${item.slug}`} className="group flex items-start gap-2 text-xs leading-5 text-muted hover:text-fg">
                    <span className="mt-0.5 font-mono text-[10px] text-faint">{item.id}</span>
                    <span className="group-hover:underline">{item.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-accent/25 bg-accent/[0.06] p-5">
            <p className="text-sm font-bold text-fg">Check your own migration</p>
            <p className="mt-1 text-xs leading-5 text-muted">Free in the browser. No account, no upload.</p>
            <Link to="/analyzer" className="btn-primary mt-3 w-full !py-2 !text-xs">
              Open analyzer
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
