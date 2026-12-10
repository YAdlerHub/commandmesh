import { TERMINAL_LIMITS } from '@aetheros/shared';
import { useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Button, inputClass } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { terminalApi } from '../../lib/terminal/api.ts';
import { useResource } from '../../lib/useResource.ts';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';

/** What a new terminal tab shows until a terminal exists: pick the shell and the folder it starts in. */
export function StartForm({ tabId }: { tabId: string }) {
  const { dispatch } = useWorkspace();
  const shells = useResource((signal) => terminalApi.shells(signal));
  const [shell, setShell] = useState<string | null>(null);
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (shells.resource.status !== 'ready') {
    return (
      <div className="p-8 text-muted" data-testid="terminal-start">
        {shells.resource.status === 'error' ? (
          <span role="alert" className="text-danger">
            {shells.resource.message}
          </span>
        ) : (
          'Loading…'
        )}
      </div>
    );
  }
  const list = shells.resource.data;
  const chosenShell = shell ?? list.defaultShell;
  // The folder is the daemon's home directory until the person types another.
  const chosenFolder = folder ?? list.home;

  const start = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const created = await terminalApi.create({
        shell: chosenShell,
        ...(chosenFolder.trim() ? { cwd: chosenFolder.trim() } : {}),
      });
      await dispatch({
        type: 'tab.update',
        id: tabId,
        title: created.title,
        params: { terminal: created.id },
      });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl p-6" data-testid="terminal-start">
      <Panel title="New terminal">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void start();
          }}
          className="flex flex-col gap-3"
        >
          <label className="flex flex-col gap-1 text-muted">
            Shell
            <select
              className={inputClass}
              value={chosenShell}
              onChange={(e) => setShell(e.target.value)}
            >
              {list.shells.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-muted">
            Start in folder
            <input
              className={inputClass}
              value={chosenFolder}
              maxLength={TERMINAL_LIMITS.cwdChars}
              spellCheck={false}
              onChange={(e) => setFolder(e.target.value)}
            />
          </label>
          <p className="m-0 text-muted">
            The terminal runs on the machine the daemon runs on, with your permissions. The folder
            is only where it starts; it does not limit what you can do there. It keeps running when
            you close this tab, until you stop it or the daemon restarts.
          </p>
          {error && (
            <p role="alert" className="m-0 text-danger">
              {error}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" disabled={busy || list.shells.length === 0}>
              Open terminal
            </Button>
            {list.shells.length === 0 && (
              <span className="ml-3 text-muted">The daemon found no shell it can start.</span>
            )}
          </div>
        </form>
      </Panel>
    </div>
  );
}
