import { Suspense, lazy } from 'react';
import type { TabViewProps } from '../registry.ts';
import { StartForm } from './StartForm.tsx';

// The terminal emulator is the heaviest part of the app and most people never open one in a given
// session, so it is fetched when the first terminal tab is shown.
const TerminalScreen = lazy(() => import('./TerminalScreen.tsx'));

/** A terminal tab: a start form until a terminal exists, then the terminal. */
export function TerminalView({ tab }: TabViewProps) {
  const id = tab.params['terminal'];
  if (!id) return <StartForm tabId={tab.id} />;
  return (
    <Suspense fallback={<div className="p-8 text-muted">Loading terminal…</div>}>
      <TerminalScreen key={id} terminalId={id} tabId={tab.id} />
    </Suspense>
  );
}
