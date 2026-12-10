import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'danger';

const VARIANTS: Record<Variant, string> = {
  // Obsidian text on Cobalt keeps contrast above 4.5:1 (white on #3B82F6 would not).
  primary: 'border-cobalt bg-cobalt text-obsidian font-medium hover:bg-cobalt/85',
  secondary: 'border-line bg-obsidian text-titanium hover:bg-line',
  danger: 'border-danger/60 bg-transparent text-danger hover:bg-danger/10',
};

export function Button({
  variant = 'secondary',
  className = '',
  type = 'button',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type={type}
      {...rest}
      className={`inline-flex h-7 items-center gap-1.5 rounded border px-2.5 text-[12px] whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 ${VARIANTS[variant]} ${className}`}
    />
  );
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'ok' | 'danger' | 'info';
  children: ReactNode;
}) {
  const tones = {
    neutral: 'border-line text-muted',
    ok: 'border-ok/50 text-ok',
    danger: 'border-danger/50 text-danger',
    info: 'border-cobalt/50 text-cobalt',
  } as const;
  return (
    <span className={`inline-block rounded border px-1.5 py-px text-[11px] ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function Dot({ tone }: { tone: 'ok' | 'muted' | 'danger' | 'info' }) {
  const colour = { ok: 'bg-ok', muted: 'bg-muted', danger: 'bg-danger', info: 'bg-cobalt' }[tone];
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${colour}`} />;
}

export const inputClass =
  'h-7 w-full rounded border border-line bg-obsidian px-2 font-mono text-[12px] text-titanium placeholder:text-muted/70 disabled:opacity-50';

/** A bar with its real value printed beside it; the number is the information, the bar is a hint. */
export function Meter({
  label,
  percent,
  detail,
}: {
  label: string;
  percent: number | null;
  detail: string;
}) {
  const clamped = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-muted">{label}</span>
        <span className="font-mono">{detail}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent !== null ? { 'aria-valuenow': Math.round(clamped) } : {})}
        aria-valuetext={detail}
        className="h-1.5 overflow-hidden rounded-sm bg-line"
      >
        <div className="h-full bg-cobalt" style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}
