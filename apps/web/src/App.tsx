import { QUICK_BAR_PATH } from '@aetheros/shared';
import { useLocation } from 'react-router';
import { useAuth } from './lib/useAuth.ts';
import { DaemonDown, Loading, Locked } from './shell/Gate.tsx';
import { Frame } from './shell/Frame.tsx';
import { WorkspaceProvider, useWorkspaceStatus } from './shell/WorkspaceProvider.tsx';
import { QuickBar } from './views/quick/QuickBar.tsx';

/** The quick command bar is its own tiny window in the desktop app, so it has no shell. */
export function App() {
  const location = useLocation();
  return location.pathname === QUICK_BAR_PATH ? <QuickBar /> : <SignedIn />;
}

/**
 * Asks the daemon who this browser is before asking for anything private, so a browser that is
 * simply not signed in sees the lock screen without a failed request in its console.
 */
function SignedIn() {
  const { state, recheck } = useAuth();
  if (state === 'loading') return <Loading />;
  if (state === 'locked') return <Locked />;
  if (state === 'unreachable') {
    return (
      <DaemonDown
        message="The daemon did not answer, so access could not be checked."
        onRetry={recheck}
      />
    );
  }
  return (
    <WorkspaceProvider>
      <Gate />
    </WorkspaceProvider>
  );
}

/** Decides what to show before the workspace can be: loading, locked, unreachable, or the shell. */
function Gate() {
  const view = useWorkspaceStatus();
  if (view.snapshot) return <Frame />;
  switch (view.status) {
    case 'locked':
      return <Locked />;
    case 'error':
      return <DaemonDown message={view.notice} onRetry={view.retry} />;
    default:
      return <Loading />;
  }
}
