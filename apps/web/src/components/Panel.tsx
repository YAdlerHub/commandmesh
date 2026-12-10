import { useId, type ReactNode } from 'react';

export function Panel({
  title,
  children,
  aside,
}: {
  title: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="rounded border border-line bg-gunmetal">
      <header className="flex h-9 items-center justify-between border-b border-line px-3">
        <h2
          id={headingId}
          className="text-[12px] font-semibold uppercase tracking-wider text-muted"
        >
          {title}
        </h2>
        {aside}
      </header>
      <div className="p-3">{children}</div>
    </section>
  );
}

export function KeyValue({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="grid grid-cols-[9rem_1fr] gap-y-1.5">
      {rows.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="text-muted">{key}</dt>
          <dd className="m-0 font-mono">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
