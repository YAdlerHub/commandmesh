import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { api } from './api.ts';

export type AuthState = 'loading' | 'locked' | 'unlocked' | 'unreachable';

const AuthStatus = z.object({ authenticated: z.boolean() });

/** Whether this browser holds a valid owner session (set by opening the daemon's `?token=` link). */
export function useAuth(): { state: AuthState; recheck: () => void } {
  const [state, setState] = useState<AuthState>('loading');
  const recheck = useCallback(() => {
    api('/api/v1/auth/status', { schema: AuthStatus })
      .then((s) => setState(s.authenticated ? 'unlocked' : 'locked'))
      .catch(() => setState('unreachable'));
  }, []);
  useEffect(recheck, [recheck]);
  return { state, recheck };
}
