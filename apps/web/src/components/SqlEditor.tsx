import { useRef } from 'react';

interface SqlEditorProps {
  value: string;
  onChange: (value: string) => void;
  ariaLabel?: string;
  height?: string;
  readOnly?: boolean;
  placeholder?: string;
}

export function SqlEditor({
  value,
  onChange,
  ariaLabel = 'Migration SQL',
  height = '380px',
  readOnly = false,
  placeholder = 'Paste a Postgres migration…',
}: SqlEditorProps) {
  const gutterRef = useRef<HTMLPreElement>(null);
  const lineCount = Math.max(1, value.split('\n').length);

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Tab' || readOnly) return;
    event.preventDefault();
    const target = event.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const next = `${value.slice(0, start)}  ${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      target.selectionStart = start + 2;
      target.selectionEnd = start + 2;
    });
  }

  return (
    <div
      className="flex overflow-hidden rounded-xl border border-line bg-canvas transition focus-within:border-accent/50"
      style={{ height }}
    >
      <pre
        ref={gutterRef}
        aria-hidden="true"
        className="w-11 shrink-0 select-none overflow-hidden border-r border-line/60 bg-surface/40 py-4 pr-2 text-right font-mono text-[11px] leading-6 text-faint"
      >
        {Array.from({ length: lineCount }, (_, index) => (
          <div key={index}>{index + 1}</div>
        ))}
      </pre>
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        onScroll={(event) => {
          if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
        }}
        readOnly={readOnly}
        spellCheck={false}
        wrap="off"
        aria-label={ariaLabel}
        placeholder={placeholder}
        className="scrollbar-thin h-full min-w-0 flex-1 resize-none bg-transparent p-4 font-mono text-[13px] leading-6 text-fg outline-none placeholder:text-faint"
      />
    </div>
  );
}
