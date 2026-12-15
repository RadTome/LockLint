import { useState } from 'react';

interface FaqItem {
  q: string;
  a: string;
}

export function Faq({ items }: { items: FaqItem[] }) {
  return (
    <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface/60">
      {items.map((item) => (
        <details key={item.q} className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-sm font-semibold text-fg marker:hidden hover:bg-surface-2/50">
            {item.q}
            <span className="text-lg font-light text-faint transition group-open:rotate-45" aria-hidden="true">
              +
            </span>
          </summary>
          <p className="px-5 pb-5 text-sm leading-6 text-muted">{item.a}</p>
        </details>
      ))}
    </div>
  );
}
