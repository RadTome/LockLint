import { useState } from 'react';
import { Link } from 'react-router-dom';
import { createCheckout } from '../lib/api';
import type { Interval, Plan } from '../lib/api';

const FEATURES = {
  free: [
    'Unlimited browser scans',
    'All 30 lock-aware rules',
    'Safe multi-step rewrites',
    'JSON, Markdown & SARIF export',
    'Shareable report links',
    'No account required',
  ],
  pro: [
    'Everything in Free',
    'Hosted CI API · 5,000 scans/mo',
    'Policy overrides & fail thresholds',
    'API key rotation',
    'GitHub Action & CLI integration',
    'Documentation-first support',
  ],
  team: [
    'Everything in Pro',
    '50,000 scans/mo',
    'Up to 5 API keys',
    'Org-wide policy templates',
    'Priority rule updates',
    'Billing portal & usage dashboard',
  ],
};

function Check() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <path d="m5 12 4.5 4.5L19 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function PricingCards({ className = '' }: { className?: string }) {
  const [interval, setInterval] = useState<Interval>('month');
  const [busy, setBusy] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function startCheckout(plan: Plan) {
    setBusy(plan);
    setError(null);
    try {
      const { url } = await createCheckout(plan, interval);
      window.location.assign(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Checkout is unavailable right now.');
      setBusy(null);
    }
  }

  const perMonth = interval === 'month' ? { pro: 29, team: 99 } : { pro: 24, team: 83 };
  const annualTotal = { pro: 290, team: 990 };

  return (
    <div className={className}>
      <div className="mb-8 flex justify-center">
        <div className="inline-flex rounded-xl border border-line bg-surface p-1" role="group" aria-label="Billing interval">
          {(['month', 'year'] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setInterval(option)}
              aria-pressed={interval === option}
              className={`rounded-lg px-4 py-2 text-xs font-semibold transition ${
                interval === option ? 'bg-accent text-accent-ink' : 'text-muted hover:text-fg'
              }`}
            >
              {option === 'month' ? 'Monthly' : 'Yearly · 2 months free'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="card flex flex-col p-6">
          <h3 className="text-lg font-bold text-fg">Free</h3>
          <p className="mt-1 text-xs leading-5 text-muted">For every developer who pastes a migration before merging.</p>
          <div className="mt-5 flex items-baseline gap-1">
            <span className="text-4xl font-bold tracking-tight text-fg">$0</span>
            <span className="text-sm text-muted">forever</span>
          </div>
          <p className="mt-1 text-[11px] text-faint">No account. No limit in the browser.</p>
          <Link to="/analyzer" className="btn-ghost mt-5 w-full">
            Start scanning
          </Link>
          <ul className="mt-6 space-y-2.5">
            {FEATURES.free.map((feature) => (
              <li key={feature} className="flex gap-2.5 text-xs leading-5 text-muted">
                <Check />
                {feature}
              </li>
            ))}
          </ul>
        </div>

        <div className="card relative flex flex-col border-accent/40 bg-surface-2/80 p-6">
          <span className="absolute -top-3 left-6 rounded-full bg-accent px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-accent-ink">
            Most popular
          </span>
          <h3 className="text-lg font-bold text-fg">Pro</h3>
          <p className="mt-1 text-xs leading-5 text-muted">For the developer who owns the production database.</p>
          <div className="mt-5 flex items-baseline gap-1">
            <span className="text-4xl font-bold tracking-tight text-fg">${perMonth.pro}</span>
            <span className="text-sm text-muted">/mo</span>
          </div>
          <p className="mt-1 text-[11px] text-faint">
            {interval === 'month' ? 'Billed monthly · cancel anytime' : `$${annualTotal.pro} billed yearly`}
          </p>
          <button
            type="button"
            onClick={() => startCheckout('pro')}
            disabled={busy !== null}
            className="btn-primary mt-5 w-full"
          >
            {busy === 'pro' ? 'Opening checkout…' : 'Start with Pro'}
          </button>
          <ul className="mt-6 space-y-2.5">
            {FEATURES.pro.map((feature) => (
              <li key={feature} className="flex gap-2.5 text-xs leading-5 text-muted">
                <Check />
                {feature}
              </li>
            ))}
          </ul>
        </div>

        <div className="card flex flex-col p-6">
          <h3 className="text-lg font-bold text-fg">Team</h3>
          <p className="mt-1 text-xs leading-5 text-muted">For platform teams standardizing migration policy.</p>
          <div className="mt-5 flex items-baseline gap-1">
            <span className="text-4xl font-bold tracking-tight text-fg">${perMonth.team}</span>
            <span className="text-sm text-muted">/mo</span>
          </div>
          <p className="mt-1 text-[11px] text-faint">
            {interval === 'month' ? 'Billed monthly · cancel anytime' : `$${annualTotal.team} billed yearly`}
          </p>
          <button
            type="button"
            onClick={() => startCheckout('team')}
            disabled={busy !== null}
            className="btn-ghost mt-5 w-full"
          >
            {busy === 'team' ? 'Opening checkout…' : 'Start with Team'}
          </button>
          <ul className="mt-6 space-y-2.5">
            {FEATURES.team.map((feature) => (
              <li key={feature} className="flex gap-2.5 text-xs leading-5 text-muted">
                <Check />
                {feature}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mx-auto mt-5 max-w-2xl rounded-xl border border-high/30 bg-high/10 px-4 py-3 text-center text-xs text-high">
          {error} If you are running locally, Stripe may not be configured yet. See{' '}
          <code className="font-mono">HUMAN_ACTIONS.md</code>.
        </p>
      ) : null}
    </div>
  );
}
