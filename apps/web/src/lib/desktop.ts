import {
  DesktopStateSchema,
  isSafeAppPath,
  type DesktopBridge,
  type DesktopState,
} from '@aetheros/shared';
import { useEffect, useState } from 'react';

declare global {
  interface Window {
    /** Present only inside the AetherOS desktop app (exposed by its preload script). */
    aetherosDesktop?: DesktopBridge;
  }
}

export function getDesktopBridge(): DesktopBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.aetherosDesktop;
}

/**
 * The desktop shell's state, or `null` outside the desktop app (a plain browser). Every value
 * coming over the bridge is validated against the shared contract before it is used.
 */
export function useDesktopState(): {
  bridge: DesktopBridge | undefined;
  state: DesktopState | null;
  error: string | null;
} {
  const bridge = getDesktopBridge();
  const [state, setState] = useState<DesktopState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let live = true;
    const accept = (value: unknown): void => {
      const parsed = DesktopStateSchema.safeParse(value);
      if (!live) return;
      if (parsed.success) {
        setState(parsed.data);
        setError(null);
      } else {
        setError('The desktop app sent a state this version does not understand.');
      }
    };
    bridge.getState().then(accept, () => live && setError('Could not read the desktop app state.'));
    const off = bridge.onState(accept);
    return () => {
      live = false;
      off();
    };
  }, [bridge]);

  return { bridge, state, error };
}

/** Navigation requests from the shell (the quick bar opening a page) are re-validated here. */
export function acceptShellPath(path: unknown): string | null {
  return isSafeAppPath(path) ? path : null;
}
