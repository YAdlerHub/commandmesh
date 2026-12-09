import { APP_NAME } from '@aetheros/shared';
import { useEffect, useState } from 'react';
import { Panel } from '../components/Panel.tsx';
import { Button, inputClass } from '../components/ui.tsx';
import { Mark } from './icons.tsx';

function Stage({ children, testId }: { children: React.ReactNode; testId?: string }) {
  return (
    <div className="grid h-full place-items-center bg-obsidian p-6" data-testid={testId}>
      <div className="w-full max-w-xl">
        <div className="mb-4 flex items-center gap-2 text-cobalt">
          <Mark size={20} />
          <span className="text-[14px] font-semibold tracking-wide text-titanium">{APP_NAME}</span>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Loading() {
  return (
    <Stage testId="workspace-loading">
      <p role="status" className="m-0 text-muted">
        Opening your workspace…
      </p>
    </Stage>
  );
}

export function DaemonDown({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  return (
    <Stage>
      <Panel
        title="Daemon"
        aside={
          <Button onClick={onRetry} data-testid="retry">
            Retry
          </Button>
        }
      >
        <p role="alert" className="m-0 text-danger" data-testid="daemon-error">
          Cannot reach the local daemon.
        </p>
        <p className="mt-1 mb-0 text-muted">{message}</p>
        <p className="mt-2 mb-0 text-muted">
          Start it with <code className="font-mono text-titanium">pnpm start</code>, then retry.
        </p>
      </Panel>
    </Stage>
  );
}

/** Shown when this browser holds no owner session. Same wording and test ids as before. */
export function Locked() {
  const [token, setToken] = useState('');
  // A rejected token arrives as ?token=… on the page we were sent back to. Say so, then clean the URL.
  const [rejected] = useState(() => new URLSearchParams(location.search).has('token'));
  useEffect(() => {
    if (rejected) history.replaceState(null, '', location.pathname);
  }, [rejected]);
  return (
    <Stage testId="locked">
      <Panel title="Locked">
        <p className="mt-0">
          This browser is not signed in to the daemon, so your workspace is hidden. Open the link
          the daemon printed when it started (it ends in <code className="font-mono">?token=…</code>
          ), or paste the owner token. The token is stored in{' '}
          <code className="font-mono">owner-token</code> inside the daemon&rsquo;s data folder (
          <code className="font-mono">~/.aetheros</code> by default).
        </p>
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (token.trim())
              location.assign(`${location.pathname}?token=${encodeURIComponent(token.trim())}`);
          }}
        >
          <div className="flex-1">
            <label htmlFor="owner-token" className="mb-1 block text-muted">
              Owner token
            </label>
            <input
              id="owner-token"
              type="password"
              autoComplete="off"
              className={inputClass}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          <Button type="submit" variant="primary" disabled={!token.trim()}>
            Unlock
          </Button>
        </form>
        {rejected && (
          <p role="alert" className="mt-3 mb-0 text-danger" data-testid="token-rejected">
            That token was not accepted. Copy it again from the daemon&rsquo;s output or its
            owner-token file.
          </p>
        )}
      </Panel>
    </Stage>
  );
}
