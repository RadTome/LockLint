import { useEffect } from 'react';
import type { JsonLdNode } from './structuredData';

const SCRIPT_ID = 'route-jsonld';

/**
 * Keep the current route's JSON-LD in document.head.
 *
 * Prerendered pages ship the same script id, so a client-side navigation
 * replaces that script instead of stacking a second schema graph. Leaving a
 * route (or rendering none) removes it.
 */
export function useJsonLd(nodes: ReadonlyArray<JsonLdNode | null | undefined> | null | undefined): void {
  const payload = JSON.stringify((nodes ?? []).filter(Boolean));

  useEffect(() => {
    const existing = document.getElementById(SCRIPT_ID);
    if (!payload || payload === '[]') {
      existing?.remove();
      return;
    }
    if (existing && !(existing instanceof HTMLScriptElement)) existing.remove();
    const script =
      existing instanceof HTMLScriptElement ? existing : document.createElement('script');
    script.id = SCRIPT_ID;
    script.type = 'application/ld+json';
    script.textContent = payload;
    if (!script.isConnected) document.head.appendChild(script);

    return () => {
      script.remove();
    };
  }, [payload]);
}
