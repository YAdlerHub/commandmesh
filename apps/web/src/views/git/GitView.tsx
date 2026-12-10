import { useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Button, inputClass } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { gitApi } from '../../lib/git/api.ts';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';
import type { TabViewProps } from '../registry.ts';
import { GitScreen } from './GitScreen.tsx';

/** A Git tab: ask which folder, then show its changes. */
export function GitView({ tab }: TabViewProps) {
  const cwd = tab.params['cwd'];
  return cwd ? <GitScreen key={cwd} cwd={cwd} /> : <GitStart tabId={tab.id} />;
}

function GitStart({ tabId }: { tabId: string }) {
  const { dispatch } = useWorkspace();
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async (): Promise<void> => {
    const cwd = folder.trim();
    if (!cwd) return;
    setBusy(true);
    setError(null);
    try {
      const status = await gitApi.status(cwd);
      const name = status.root.split(/[\\/]/).filter(Boolean).at(-1) ?? status.root;
      await dispatch({
        type: 'tab.update',
        id: tabId,
        title: `Git · ${name}`,
        params: { cwd: status.root },
      });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6" data-testid="git-start">
      <Panel title="Open a repository">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void open();
          }}
        >
          <label className="flex flex-col gap-1 text-muted">
            Folder (anywhere inside the repository)
            <input
              className={inputClass}
              value={folder}
              placeholder="/home/me/project"
              spellCheck={false}
              onChange={(e) => setFolder(e.target.value)}
            />
          </label>
          <p className="m-0 text-muted">
            Git runs on the machine the daemon runs on, with your permissions, and never asks a
            question: a push that needs a password fails and says so. Pull requests need the GitHub
            CLI (<code>gh</code>) to be installed and signed in. The folder is not a sandbox.
          </p>
          {error && (
            <p role="alert" className="m-0 text-danger">
              {error}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" disabled={busy || !folder.trim()}>
              Open
            </Button>
          </div>
        </form>
      </Panel>
    </div>
  );
}
