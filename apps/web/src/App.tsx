import { QUICK_BAR_PATH } from '@aetheros/shared';
import { useEffect, useMemo } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router';
import { Sidebar } from './components/Sidebar.tsx';
import { StatusPill } from './components/StatusPill.tsx';
import { acceptShellPath, getDesktopBridge } from './lib/desktop.ts';
import { resolveNav } from './lib/nav.ts';
import { useHealth } from './lib/useHealth.ts';
import { NotFound, NotImplemented } from './pages/NotImplemented.tsx';
import { Overview } from './pages/Overview.tsx';
import { QuickBar } from './views/quick/QuickBar.tsx';
import { IMPLEMENTED_VIEWS, VIEW_COMPONENTS } from './views/registry.ts';

/** The quick command bar is its own tiny window in the desktop app, so it has no navigation shell. */
export function App() {
  const location = useLocation();
  return location.pathname === QUICK_BAR_PATH ? <QuickBar /> : <Shell />;
}

function Shell() {
  const { state, refresh } = useHealth();
  const location = useLocation();
  const navigate = useNavigate();

  // The desktop shell can ask this window to show another page (the quick bar does).
  useEffect(
    () =>
      getDesktopBridge()?.onNavigate((requested) => {
        const path = acceptShellPath(requested);
        if (path) void navigate(path);
      }),
    [navigate],
  );
  const capabilities = state.status === 'ok' ? state.health.capabilities : undefined;
  const entries = useMemo(() => resolveNav(capabilities, IMPLEMENTED_VIEWS), [capabilities]);
  const current = entries.find((e) => location.pathname.startsWith(e.path));

  return (
    <div className="flex h-full">
      <Sidebar entries={entries} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-line bg-gunmetal px-4">
          <h1 className="m-0 text-[13px] font-semibold">{current?.label ?? 'Overview'}</h1>
          <StatusPill state={state} />
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">
          <Routes>
            <Route
              path="/"
              element={<Overview state={state} entries={entries} onRetry={refresh} />}
            />
            {entries.map((entry) => {
              const View = entry.available ? VIEW_COMPONENTS[entry.id] : undefined;
              return (
                <Route
                  key={entry.id}
                  path={`${entry.path}/*`}
                  element={View ? <View /> : <NotImplemented entry={entry} />}
                />
              );
            })}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
