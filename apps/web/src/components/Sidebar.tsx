import { NavLink } from 'react-router';
import type { NavEntry } from '../lib/nav.ts';

export function Sidebar({ entries }: { entries: readonly NavEntry[] }) {
  return (
    <aside className="flex w-56 shrink-0 flex-col border-r border-line bg-gunmetal">
      <div className="flex h-11 items-center gap-2 border-b border-line px-4">
        <span aria-hidden className="inline-block size-3 rounded-[3px] border-2 border-cobalt" />
        <span className="text-[13px] font-semibold tracking-wide">AetherOS</span>
      </div>
      <nav aria-label="Views" className="flex-1 overflow-y-auto p-2">
        <NavLink
          to="/"
          end
          className={({ isActive }) => itemClass(isActive)}
          data-testid="nav-overview"
        >
          Overview
        </NavLink>
        <p className="mt-4 mb-1 px-2 text-[11px] font-medium uppercase tracking-wider text-muted">
          Views
        </p>
        <ul className="flex flex-col gap-0.5">
          {entries.map((entry) =>
            entry.available ? (
              <li key={entry.id}>
                <NavLink
                  to={entry.path}
                  className={({ isActive }) => itemClass(isActive)}
                  data-testid={`nav-${entry.id}`}
                >
                  {entry.label}
                </NavLink>
              </li>
            ) : (
              <li key={entry.id}>
                <span
                  role="link"
                  aria-disabled="true"
                  tabIndex={0}
                  title={entry.reason}
                  data-testid={`nav-${entry.id}`}
                  className="flex cursor-not-allowed items-center justify-between rounded px-2 py-1.5 text-muted/70"
                >
                  <span>{entry.label}</span>
                  <span className="text-[10px] uppercase tracking-wider">Not built</span>
                </span>
              </li>
            ),
          )}
        </ul>
      </nav>
    </aside>
  );
}

function itemClass(active: boolean): string {
  return [
    'flex items-center rounded px-2 py-1.5',
    active ? 'bg-cobalt-dim text-titanium' : 'text-titanium/90 hover:bg-line',
  ].join(' ');
}
