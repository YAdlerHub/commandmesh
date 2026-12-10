import { JobSchema, MESH_API, type DeviceView } from '@aetheros/shared';
import { useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Button, inputClass } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { splitArgs } from '../../lib/format.ts';

export function RunPanel({
  device,
  onJob,
}: {
  device: DeviceView;
  onJob: (jobId: string) => void;
}) {
  const roots = device.info?.allowedRoots ?? [];
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [cwd, setCwd] = useState(roots[0] ?? '');
  const [worktree, setWorktree] = useState(false);
  const [timeout, setTimeoutSeconds] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const noRoots = device.info !== null && roots.length === 0;
  const effectiveCwd = cwd || roots[0] || '';

  const submit = async (): Promise<void> => {
    setError(null);
    const parsed = splitArgs(args);
    if (parsed.error) return setError(parsed.error);
    if (!command.trim()) return setError('Enter a command to run.');
    if (!effectiveCwd) return setError('Choose a working directory.');
    setBusy(true);
    try {
      const job = await api(MESH_API.jobs, {
        method: 'POST',
        body: {
          nodeId: device.id,
          idempotencyKey: crypto.randomUUID(),
          spec: {
            kind: 'exec',
            command: command.trim(),
            args: parsed.args,
            cwd: effectiveCwd,
            ...(worktree ? { worktree: { repo: effectiveCwd } } : {}),
            ...(timeout ? { timeoutSeconds: Number(timeout) } : {}),
          },
        },
        schema: JobSchema,
      });
      onJob(job.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Run a command">
      {noRoots ? (
        <p className="m-0 text-muted">
          This node has no allowed directories, so it would refuse the job. Run{' '}
          <code className="font-mono">commandmesh-agent allow &lt;folder&gt;</code> on it first.
        </p>
      ) : (
        <form
          className="grid gap-2.5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-2.5 @3xl:grid-cols-[1fr_2fr]">
            <Field label="Command" htmlFor="run-command">
              <input
                id="run-command"
                className={inputClass}
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="git"
                spellCheck={false}
                autoComplete="off"
              />
            </Field>
            <Field label="Arguments" htmlFor="run-args">
              <input
                id="run-args"
                className={inputClass}
                value={args}
                onChange={(e) => setArgs(e.target.value)}
                placeholder='status --short   ·   quote "arguments with spaces"'
                spellCheck={false}
                autoComplete="off"
              />
            </Field>
          </div>
          <Field label="Working directory (must be inside an allowed directory)" htmlFor="run-cwd">
            <input
              id="run-cwd"
              className={inputClass}
              list="run-roots"
              value={cwd || roots[0] || ''}
              onChange={(e) => setCwd(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <datalist id="run-roots">
              {roots.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </Field>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={worktree}
                onChange={(e) => setWorktree(e.target.checked)}
                className="size-3.5 accent-cobalt"
              />
              Isolate in a throwaway Git worktree
            </label>
            <label className="flex items-center gap-2">
              Time limit (seconds)
              <input
                className={`${inputClass} w-20`}
                inputMode="numeric"
                value={timeout}
                onChange={(e) => setTimeoutSeconds(e.target.value.replace(/\D/g, ''))}
                aria-label="Time limit in seconds"
              />
            </label>
          </div>
          {worktree && (
            <p className="m-0 text-[12px] text-muted">
              The working directory must be a Git repository. The command runs in a detached copy
              under <code className="font-mono">.aetheros-worktrees</code>, so your checkout is
              never touched. The copy is removed if the command leaves it clean.
            </p>
          )}
          {!device.online && (
            <p className="m-0 text-[12px] text-muted">
              This node is offline. The job will be queued and sent when it reconnects.
            </p>
          )}
          {error && (
            <p role="alert" className="m-0 text-danger" data-testid="run-error">
              {error}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" disabled={busy} data-testid="run-submit">
              Run on {device.name}
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-muted">
        {label}
      </label>
      {children}
    </div>
  );
}
