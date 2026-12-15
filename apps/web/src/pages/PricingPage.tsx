import { Link } from 'react-router-dom';
import { Faq } from '../components/Faq';
import { Check } from '../components/Icons';
import { PricingCards } from '../components/PricingCards';
import { useMeta } from '../lib/useMeta';

const COMPARISON: Array<{ feature: string; free: string; pro: string; team: string }> = [
  { feature: 'Browser analyzer', free: 'Unlimited', pro: 'Unlimited', team: 'Unlimited' },
  { feature: 'Lock-aware rules', free: 'All 30', pro: 'All 30', team: 'All 30' },
  { feature: 'Safe SQL rewrites', free: 'Yes', pro: 'Yes', team: 'Yes' },
  { feature: 'JSON / Markdown / SARIF', free: 'Yes', pro: 'Yes', team: 'Yes' },
  { feature: 'Hosted CI API', free: 'No', pro: '5,000 scans/mo', team: '50,000 scans/mo' },
  { feature: 'Policy overrides', free: 'Local only', pro: 'Yes', team: 'Org templates' },
  { feature: 'API keys', free: '—', pro: '1', team: 'Up to 5' },
  { feature: 'Key rotation', free: '—', pro: 'Yes', team: 'Yes' },
  { feature: 'Billing portal', free: '—', pro: 'Yes', team: 'Yes' },
  { feature: 'Rule updates', free: 'Included', pro: 'Included', team: 'Priority' },
];

const FAQS = [
  {
    q: 'Is the free analyzer really unlimited?',
    a: 'Yes. It runs in your browser using your own machine, so there is no server cost to meter. No account is required and your SQL is not uploaded.',
  },
  {
    q: 'What counts as a scan in the API?',
    a: 'One successful POST /api/scan request. Failed validation, authentication, or rate-limited requests do not count. Usage resets on the first day of each UTC month.',
  },
  {
    q: 'Can I change plans or cancel?',
    a: 'Yes. Subscriptions are managed by Stripe. Open the billing portal from your account page to upgrade, downgrade, update payment details, or cancel.',
  },
  {
    q: 'Do you offer annual billing?',
    a: 'Yes: two months free. Pro is $290/year and Team is $990/year, billed upfront.',
  },
  {
    q: 'What happens if I lose my API key?',
    a: 'If you still have it stored in the browser, you can rotate it from the account page. Keys are shown once at checkout and stored only as hashes on the server, so lost keys cannot be recovered by us.',
  },
  {
    q: 'Is there an enterprise or self-hosted option?',
    a: 'The engine and CLI are portable and the API is a small Worker. For air-gapped or enterprise deployments, run the CLI in your own CI. Contact us for a commercial license if you need more.',
  },
];

export function PricingPage() {
  useMeta(
    'Pricing — MigraSafe',
    'Free browser migration analyzer forever. Pro $29/mo for the hosted CI gate (5,000 scans). Team $99/mo for 50,000 scans and org policy.',
  );

  return (
    <div className="container-page py-12">
      <div className="mx-auto max-w-2xl text-center">
        <p className="eyebrow">Pricing</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-fg sm:text-4xl">Free to check. Paid to enforce.</h1>
        <p className="mt-3 text-sm leading-7 text-muted">
          The analyzer costs nothing, forever. Pay only when you want the same gate in CI, with a policy
          your team agrees on.
        </p>
      </div>

      <PricingCards className="mt-10" />

      <div className="mt-16">
        <h2 className="text-xl font-bold text-fg">Compare plans</h2>
        <div className="mt-4 overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[620px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-surface-2/60 text-[10px] uppercase tracking-wider text-faint">
                <th className="px-4 py-3 font-semibold">Feature</th>
                <th className="px-4 py-3 font-semibold">Free</th>
                <th className="px-4 py-3 font-semibold text-accent">Pro</th>
                <th className="px-4 py-3 font-semibold">Team</th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON.map((row) => (
                <tr key={row.feature} className="border-b border-line/60 last:border-0">
                  <td className="px-4 py-3 font-medium text-fg">{row.feature}</td>
                  <td className="px-4 py-3 text-muted">{row.free}</td>
                  <td className="px-4 py-3 text-muted">{row.pro}</td>
                  <td className="px-4 py-3 text-muted">{row.team}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mt-16 grid gap-8 lg:grid-cols-[1fr_1.2fr]">
        <div>
          <h2 className="text-xl font-bold text-fg">Good questions</h2>
          <p className="mt-2 text-sm leading-6 text-muted">
            More detail lives in the <Link to="/docs" className="link">docs</Link>. Checkout and billing are
            handled by Stripe.
          </p>
          <div className="mt-5 space-y-2.5">
            {['No setup fees', 'Cancel anytime', 'Usage resets monthly', 'Keys stored as hashes'].map((item) => (
              <p key={item} className="flex items-center gap-2 text-xs text-muted">
                <Check className="h-4 w-4 text-accent" />
                {item}
              </p>
            ))}
          </div>
        </div>
        <Faq items={FAQS} />
      </div>
    </div>
  );
}
