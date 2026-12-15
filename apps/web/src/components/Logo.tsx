import { Link } from 'react-router-dom';

export function Logo({ className = '' }: { className?: string }) {
  return (
    <Link
      to="/"
      aria-label="MigraSafe home"
      className={`group inline-flex items-center gap-2.5 ${className}`}
    >
      <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0" aria-hidden="true">
        <path
          d="M16 4.5 25.5 8v7.2c0 5.7-3.9 10.1-9.5 11.8-5.6-1.7-9.5-6.1-9.5-11.8V8L16 4.5Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          className="text-accent"
        />
        <ellipse cx="16" cy="11.5" rx="4.6" ry="1.8" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-accent" />
        <path
          d="M11.4 11.5v5.2c0 1 2.1 1.8 4.6 1.8s4.6-.8 4.6-1.8v-5.2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="text-accent"
        />
        <path
          d="M11.4 16.7v3.4c0 1 2.1 1.8 4.6 1.8 1 0 2-.2 2.7-.4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          className="text-accent"
        />
      </svg>
      <span className="text-[17px] font-bold tracking-tight text-fg">
        Migra<span className="text-accent">Safe</span>
      </span>
    </Link>
  );
}
