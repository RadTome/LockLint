import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CodeBlock } from '../components/CodeBlock';
import { createPortal, getLicense, rotateLicense } from '../lib/api';
import type { LicenseInfo } from '../lib/api';
import { formatDate, formatNumber } from '../lib/format';
import { clearKey, getStoredKey, storeKey } from '../lib/license';
import { useMeta } from '../lib/useMeta';

function statusClasses(status: string): string {
  if (status === 'active') return 'border-ok/30 bg-ok/10 text-ok';
  if (status === 'past_due') return 'border-medium/30 bg-medium/10 text-medium';
  return 'border-critical/30 bg-critical/10 text-critical';
}

export function AccountPage() {
  useMeta('Account & API keys — MigraSafe', 'Manage your MigraSafe API key, usage, subscription and billing portal.');
  const [key, setKey] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [license, setLicense] = useState<LicenseInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'portal' | 'rotate' | null>(null);

  async function load(candidate: string) {
    setLoading(true);
    setError(null);
    try {
      const data = await getLicense(candidate);
      setLicense(data.license);
      setKey(candidate);
      storeKey(candidate);
    } catch (caught) {
      setLicense(null);
      setError(caught instanceof Error ? caught.message : 'Could not load this license.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const stored = getStoredKey();
    if (stored) {
      setInput(stored);
      void load(stored);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function openPortal() {
    if (!key) return;
    setBusyAction('portal');
    setError(null);
    try {
      const { url } = await createPortal(key);
      setPortalUrl(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not open the billing portal.');
    } finally {
      setBusyAction(null);
    }
  }

  async function rotate() {
    if (!key) return;
    setBusyAction('rotate');
    setError(null);
    try {
      const result = await rotateLicense(key);
      setNewKey(result.licenseKey);
      setKey(result.licenseKey);
      storeKey(result.licenseKey);
      setLicense((current) => (current ? { ...current, keyPrefix: result.keyPrefix } : current));
      setConfirmRotate(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not rotate the key.');
    } finally {
      setBusyAction(null);
    }
  }

  const usagePercent = license ? Math.min(100, Math.round((license.usage.used / license.usage.limit) * 100)) : 0;

  return (
    <div className="container-page py-10">
      <div className="max-w-2xl">
        <p className="eyebrow">Account</p>
        <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-fg sm:text-4xl">Your API key and usage.</h1>
        <p className="mt-3 text-sm leading-7 text-muted">
          MigraSafe has no passwords or email logins. Your API key is the credential; it is stored in this
          browser only when you choose to save it.
        </p>
      </div>

      {error ? (
        <div role="alert" className="mt-6 rounded-xl border border-critical/30 bg-critical/10 px-4 py-3 text-xs text-critical">
          {error}
        </div>
      ) : null}

      {!license ? (
        <div className="card mt-8 max-w-xl p-6">
          <h2 className="text-sm font-bold text-fg">Load a license</h2>
          <p className="mt-1 text-xs leading-5 text-muted">
            Paste the API key from your checkout success page. It starts with <code className="font-mono">msafe_</code>.
          </p>
          <form
            className="mt-4 flex flex-col gap-2 sm:flex-row"
            onSubmit={(event) => {
              event.preventDefault();
              if (input.trim()) void load(input.trim());
            }}
          >
            <input
              className="input font-mono !text-xs"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="msafe_…"
              aria-label="API key"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="btn-primary shrink-0" disabled={loading || !input.trim()}>
              {loading ? 'Checking…' : 'Load'}
            </button>
          </form>
          <p className="mt-3 text-[11px] text-faint">
            No key yet? <Link to="/pricing" className="link">Choose a plan</Link> or use the free analyzer.
          </p>
        </div>
      ) : (
        <div className="mt-8 grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="card p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-faint">Current plan</p>
                <h2 className="mt-0.5 text-2xl font-bold capitalize text-fg">{license.plan}</h2>
              </div>
              <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${statusClasses(license.status)}`}>
                {license.status.replace('_', ' ')}
              </span>
            </div>

            <div className="mt-6">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-fg">API scans this month</span>
                <span className="font-mono text-muted">
                  {formatNumber(license.usage.used)} / {formatNumber(license.usage.limit)}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2">
                <div
                  className={`h-full rounded-full ${usagePercent >= 90 ? 'bg-critical' : usagePercent >= 70 ? 'bg-medium' : 'bg-accent'}`}
                  style={{ width: `${Math.max(2, usagePercent)}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-faint">Resets {formatDate(license.usage.resetsAt)}</p>
            </div>

            <dl className="mt-6 grid gap-3 text-xs sm:grid-cols-2">
              {[
                ['Key prefix', license.keyPrefix],
                ['Created', formatDate(license.createdAt)],
                ['Current period ends', formatDate(license.currentPeriodEnd)],
                ['Max API keys', String(license.features.maxApiKeys)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-line bg-canvas/50 p-3">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-faint">{label}</dt>
                  <dd className="mt-1 truncate font-mono text-[11px] text-fg">{value}</dd>
                </div>
              ))}
            </dl>

            <div className="mt-6 flex flex-wrap gap-2">
              <button type="button" className="btn-ghost !py-2 !text-xs" onClick={openPortal} disabled={busyAction !== null}>
                {busyAction === 'portal' ? 'Opening…' : 'Manage billing'}
              </button>
              {!confirmRotate ? (
                <button
                  type="button"
                  className="btn-ghost !py-2 !text-xs"
                  onClick={() => setConfirmRotate(true)}
                  disabled={busyAction !== null}
                >
                  Rotate key
                </button>
              ) : (
                <>
                  <button type="button" className="btn-primary !py-2 !text-xs" onClick={rotate} disabled={busyAction !== null}>
                    {busyAction === 'rotate' ? 'Rotating…' : 'Confirm rotation'}
                  </button>
                  <button type="button" className="btn-quiet" onClick={() => setConfirmRotate(false)}>
                    Cancel
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn-quiet ml-auto"
                onClick={() => {
                  clearKey();
                  setKey(null);
                  setLicense(null);
                  setInput('');
                  setNewKey(null);
                  setPortalUrl(null);
                  setConfirmRotate(false);
                }}
              >
                Forget this key
              </button>
            </div>

            {confirmRotate ? (
              <p className="mt-3 rounded-lg border border-high/30 bg-high/10 p-3 text-[11px] leading-5 text-high">
                Rotating invalidates the current key immediately. Anything using it in CI will fail until you update the secret.
              </p>
            ) : null}

            {portalUrl ? (
              <a href={portalUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex text-xs font-semibold text-accent underline-offset-4 hover:underline">
                Open the Stripe billing portal →
              </a>
            ) : null}
          </div>

          <div className="space-y-4">
            <div className="card p-6">
              <h2 className="text-sm font-bold text-fg">Keep the key safe</h2>
              <ul className="mt-3 space-y-2.5 text-xs leading-5 text-muted">
                <li>• Store it as a CI secret (<code className="font-mono text-fg">MIGRASAFE_API_KEY</code>), never in git.</li>
                <li>• The server only stores a hash; it cannot show the key again.</li>
                <li>• Rotate immediately if it leaks. Old keys stop working at once.</li>
              </ul>
            </div>
            <div className="card p-6">
              <h2 className="text-sm font-bold text-fg">Wire it into CI</h2>
              <p className="mt-1.5 text-xs leading-5 text-muted">CLI, API and GitHub Action examples are in the docs.</p>
              <Link to="/docs" className="btn-ghost mt-3 w-full !py-2 !text-xs">
                Integration docs
              </Link>
            </div>
          </div>
        </div>
      )}

      {newKey ? (
        <div className="mt-6 max-w-2xl">
          <p className="mb-2 text-xs font-semibold text-medium">New API key · shown once · old key revoked</p>
          <CodeBlock code={newKey} title="msafe API key" maxHeight="120px" />
          <p className="mt-2 text-[11px] text-faint">Saved to this browser automatically. Update your CI secret now.</p>
        </div>
      ) : null}
    </div>
  );
}
