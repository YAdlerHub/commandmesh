import { Suspense, useMemo } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { Sidebar } from './components/Sidebar.tsx';
import { StatusPill } from './components/StatusPill.tsx';
import { resolveNav } from './lib/nav.ts';
import { ControlProvider } from './lib/store.tsx';
import { useHealth } from './lib/useHealth.ts';
import { NotFound, NotImplemented } from './pages/NotImplemented.tsx';
import { Overview } from './pages/Overview.tsx';
import { IMPLEMENTED_VIEWS, VIEW_COMPONENTS } from './views/registry.ts';

export function App() {
  const { state, refresh } = useHealth();
  const location = useLocation();
  const capabilities = state.status === 'ok' ? state.health.capabilities : undefined;
  const entries = useMemo(() => resolveNav(capabilities, IMPLEMENTED_VIEWS), [capabilities]);
  const current = entries.find((e) => location.pathname.startsWith(e.path));

  return (
    <ControlProvider enabled={state.status === 'ok'}>
      <div className="flex h-full">
        <Sidebar entries={entries} />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-11 shrink-0 items-center justify-between border-b border-line bg-gunmetal px-4">
            <h1 className="m-0 text-[13px] font-semibold">{current?.label ?? 'Overview'}</h1>
            <StatusPill state={state} />
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto">
            <Suspense fallback={<p className="m-0 p-4 text-muted">Loading view…</p>}>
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
            </Suspense>
          </main>
        </div>
      </div>
    </ControlProvider>
  );
}
