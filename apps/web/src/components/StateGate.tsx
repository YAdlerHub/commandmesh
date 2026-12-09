import type { ReactNode } from 'react';
import type { ControlState } from '../lib/contract.ts';
import { useControl } from '../lib/store.tsx';
import { OutageBanner } from './ui.tsx';

/**
 * Renders a view once the first daemon snapshot has arrived. During an outage it keeps showing
 * the last snapshot under a banner, and mutating controls should consult `offline`.
 */
export function StateGate({
  children,
}: {
  children: (state: ControlState, ctx: { offline: boolean }) => ReactNode;
}) {
  const { state, connection, error } = useControl();
  if (!state) {
    if (connection === 'offline') {
      return (
        <div className="p-4">
          <OutageBanner message={error} hasData={false} />
        </div>
      );
    }
    return (
      <p className="m-0 p-4 text-muted" data-testid="state-loading">
        Loading from the local daemon…
      </p>
    );
  }
  const offline = connection === 'offline';
  return (
    <>
      {offline ? (
        <div className="px-4 pt-4">
          <OutageBanner message={error} hasData />
        </div>
      ) : null}
      {children(state, { offline })}
    </>
  );
}
