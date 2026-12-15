import type { Grade } from '@migrasafe/engine';

interface ScoreGaugeProps {
  score: number;
  grade: Grade;
  size?: number;
  strokeWidth?: number;
  caption?: string;
}

export function ScoreGauge({ score, grade, size = 148, strokeWidth = 9, caption = 'risk score' }: ScoreGaugeProps) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.max(0, Math.min(100, score)) / 100);
  const color = score >= 75 ? 'var(--color-accent)' : score >= 50 ? 'var(--color-medium)' : 'var(--color-critical)';

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`Migration risk score ${score} out of 100, grade ${grade}`}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--color-line)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-bold tabular-nums tracking-tight text-fg">{score}</span>
        <span className="text-[10px] font-bold uppercase tracking-[0.16em]" style={{ color }}>
          {grade} · {caption}
        </span>
      </div>
    </div>
  );
}
