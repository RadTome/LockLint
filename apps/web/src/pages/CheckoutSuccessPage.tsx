import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CodeBlock } from '../components/CodeBlock';
import { Check, ShieldCheck } from '../components/Icons';
import { claimLicense } from '../lib/api';
import type { ClaimResponse } from '../lib/api';
import { storeKey } from '../lib/license';
import { useMeta } from '../lib/useMeta';

type ClaimState =
  | { status: 'loading' }
  | { status: 'success'; claim: ClaimResponse }
  | { status: 'error'; message: string };

export function CheckoutSuccessPage() {
  useMeta('Checkout complete — MigraSafe', 'Claim your MigraSafe API key after checkout.');
  const [params] = useSearchParams();
  const sessionId = params.get('session_id');
  const [state, setState] = useState<ClaimState>({ status: 'loading' });
  const [saved, setSaved] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (!sessionId) {
      setState({ status: 'error', message: 'Missing checkout session id. Open the link from your Stripe receipt.' });
      return;
    }
    if (started.current) return;
    started.current = true;
    claimLicense(sessionId)
      .then((claim) => setState({ status: 'success', claim }))
      .catch((caught: unknown) =>
        setState({
          status: 'error',
          message: caught instanceof Error ? caught.message : 'Could not claim this checkout.',
        }),
      );
  }, [sessionId]);

  return (
    <div className="container-page py-16">
      <div className="mx-auto max-w-2xl">
        {state.status === 'loading' ? (
          <div className="card p-10 text-center">
            <span className="mx-auto block h-2 w-2 rounded-full bg-accent animate-pulse-dot" />
            <h1 className="mt-4 text-xl font-bold text-fg">Confirming your checkout…</h1>
            <p className="mt-2 text-xs text-muted">This usually takes a second. Do not close the tab.</p>
          </div>
        ) : null}

        {state.status === 'error' ? (
          <div className="card p-8">
            <h1 className="text-xl font-bold text-fg">We couldn’t claim that checkout.</h1>
            <p className="mt-2 text-sm leading-6 text-muted">{state.message}</p>
            <p className="mt-2 text-xs leading-5 text-faint">
              If you already saved your key, you can use it directly. If not, try the link from your Stripe
              receipt or contact support with your Stripe session id.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <Link to="/account" className="btn-primary !py-2 !text-xs">Go to account</Link>
              <Link to="/pricing" className="btn-ghost !py-2 !text-xs">Back to pricing</Link>
            </div>
          </div>
        ) : null}

        {state.status === 'success' ? (
          <div className="card p-8">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ok/10 text-ok">
                <Check className="h-5 w-5" />
              </span>
              <div>
                <h1 className="text-xl font-bold text-fg">You’re in.</h1>
                <p className="text-xs capitalize text-muted">{state.claim.plan} plan · API key ready</p>
              </div>
            </div>

            <div className="mt-6">
              <CodeBlock code={state.claim.licenseKey} title="Your API key · shown once" maxHeight="120px" />
            </div>

            <div className="mt-4 rounded-xl border border-high/30 bg-high/10 p-3 text-[11px] leading-5 text-high">
              Save this key now. It is displayed only on this page, and the server stores only a hash. You can rotate
              it later if you save it in this browser.
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-primary !py-2 !text-xs"
                onClick={() => {
                  storeKey(state.claim.licenseKey);
                  setSaved(true);
                }}
              >
                {saved ? 'Saved to this browser' : 'Save key to this browser'}
              </button>
              <Link to="/account" className="btn-ghost !py-2 !text-xs">Open account</Link>
              <Link to="/docs" className="btn-ghost !py-2 !text-xs">Set up CI</Link>
            </div>

            <div className="mt-8 flex items-start gap-2 border-t border-line pt-5 text-[11px] leading-5 text-faint">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <p>
                Your plan is tied to this key. Quotas reset monthly. Billing, cancellation and invoices are in the
                Stripe portal from your account page.
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
