import { useState } from 'react';
import { copyText } from '../lib/clipboard';

interface CodeBlockProps {
  code: string;
  title?: string;
  language?: string;
  className?: string;
  maxHeight?: string;
  showCopy?: boolean;
}

export function CodeBlock({
  code,
  title,
  language = 'sql',
  className = '',
  maxHeight = 'none',
  showCopy = true,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const ok = await copyText(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div className={`overflow-hidden rounded-xl border border-line bg-canvas ${className}`}>
      {(title || showCopy) && (
        <div className="flex items-center justify-between gap-3 border-b border-line/80 bg-surface/60 px-3 py-2">
          <span className="truncate font-mono text-[11px] font-semibold uppercase tracking-wider text-faint">
            {title ?? language}
          </span>
          {showCopy && (
            <button
              type="button"
              onClick={handleCopy}
              className="rounded-md px-2 py-1 text-[11px] font-semibold text-muted transition hover:bg-surface-2 hover:text-fg"
              aria-label="Copy code"
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          )}
        </div>
      )}
      <pre
        className="scrollbar-thin overflow-auto p-4 font-mono text-[12.5px] leading-6 text-fg/90"
        style={{ maxHeight }}
      >
        <code>
          {code.split('\n').map((line, index) => (
            <span
              key={`${index}-${line.slice(0, 12)}`}
              className={line.trimStart().startsWith('--') ? 'text-faint' : undefined}
            >
              {line}
              {'\n'}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
