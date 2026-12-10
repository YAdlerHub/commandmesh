import {
  JobSchema,
  MESH_API,
  type DeviceView,
  type InstallMethod,
  type Job,
  type ToolInfo,
} from '@aetheros/shared';
import { useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Badge, Button, inputClass } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { formatBytes } from '../../lib/format.ts';

const CATEGORY: Record<ToolInfo['category'], string> = {
  runtime: 'Runtime',
  'cli-agent': 'AI CLI',
  vcs: 'Version control',
  container: 'Containers',
  'model-runtime': 'Models',
};

const ACTIVE = new Set(['queued', 'running']);

/** Environment scanner: what this node has, and what it can install. Nothing runs without a click on the exact command. */
export function ToolsPanel({
  device,
  jobs,
  onJob,
}: {
  device: DeviceView;
  jobs: readonly Job[];
  onJob: (jobId: string) => void;
}) {
  const [confirming, setConfirming] = useState<{ toolId: string; methodId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState('');
  const info = device.info;

  const dispatch = async (spec: Job['spec']): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const job = await api(MESH_API.jobs, {
        method: 'POST',
        body: { nodeId: device.id, spec, idempotencyKey: crypto.randomUUID() },
        schema: JobSchema,
      });
      setConfirming(null);
      onJob(job.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const rescan = async (): Promise<void> => {
    setError(null);
    try {
      await api(`${MESH_API.devices}/${encodeURIComponent(device.id)}/rescan`, { method: 'POST' });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const installing = (toolId: string): boolean =>
    jobs.some(
      (j) =>
        j.nodeId === device.id &&
        ACTIVE.has(j.status) &&
        j.spec.kind === 'bootstrap.install' &&
        j.spec.toolId === toolId,
    );

  return (
    <Panel
      title="Environment scanner"
      aside={
        <Button onClick={() => void rescan()} disabled={!device.online} data-testid="rescan">
          Rescan
        </Button>
      }
    >
      {!info ? (
        <p className="m-0 text-muted">This node has not reported its environment yet.</p>
      ) : (
        <>
          <table className="w-full border-collapse text-left" data-testid="tools-table">
            <caption className="sr-only">Tools detected on {device.name}</caption>
            <thead>
              <tr className="text-[11px] uppercase tracking-wider text-muted">
                <th scope="col" className="pb-1.5 font-medium">
                  Tool
                </th>
                <th scope="col" className="pb-1.5 font-medium">
                  Category
                </th>
                <th scope="col" className="pb-1.5 font-medium">
                  Status
                </th>
                <th scope="col" className="pb-1.5 font-medium">
                  Version
                </th>
                <th scope="col" className="pb-1.5 text-right font-medium">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {info.tools.map((tool) => {
                const open = confirming?.toolId === tool.id;
                const method = open
                  ? tool.methods.find((m) => m.id === confirming.methodId)
                  : undefined;
                return (
                  <ToolRows
                    key={tool.id}
                    tool={tool}
                    device={device}
                    busyInstall={installing(tool.id)}
                    method={method}
                    busy={busy}
                    onChoose={(methodId) => setConfirming({ toolId: tool.id, methodId })}
                    onCancel={() => setConfirming(null)}
                    onConfirm={(m) =>
                      void dispatch({ kind: 'bootstrap.install', toolId: tool.id, methodId: m.id })
                    }
                  />
                );
              })}
            </tbody>
          </table>

          <div className="mt-4 border-t border-line pt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-medium">Local models (Ollama)</span>
              <Badge tone={info.ollama.reachable ? 'ok' : 'neutral'}>
                {info.ollama.reachable ? 'Reachable' : 'Not reachable'}
              </Badge>
            </div>
            {!info.ollama.reachable ? (
              <p className="m-0 text-muted">
                Ollama is not answering on this node, so models cannot be listed or pulled. Install
                or start Ollama first.
              </p>
            ) : (
              <>
                {info.ollama.models.length === 0 ? (
                  <p className="m-0 mb-2 text-muted">Ollama is running but has no models yet.</p>
                ) : (
                  <ul className="m-0 mb-2 list-none p-0 font-mono" data-testid="ollama-models">
                    {info.ollama.models.map((m) => (
                      <li key={m.name} className="flex justify-between">
                        <span>{m.name}</span>
                        <span className="text-muted">{formatBytes(m.sizeBytes)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (model.trim())
                      void dispatch({ kind: 'bootstrap.pullModel', model: model.trim() }).then(() =>
                        setModel(''),
                      );
                  }}
                >
                  <label className="sr-only" htmlFor="pull-model">
                    Model to pull
                  </label>
                  <input
                    id="pull-model"
                    className={inputClass}
                    placeholder="e.g. llama3.2:3b"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    spellCheck={false}
                  />
                  <Button type="submit" disabled={busy || !model.trim() || !device.online}>
                    Pull model
                  </Button>
                </form>
              </>
            )}
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="mt-3 mb-0 text-danger">
          {error}
        </p>
      )}
    </Panel>
  );
}

function ToolRows({
  tool,
  device,
  busyInstall,
  method,
  busy,
  onChoose,
  onCancel,
  onConfirm,
}: {
  tool: ToolInfo;
  device: DeviceView;
  busyInstall: boolean;
  method: InstallMethod | undefined;
  busy: boolean;
  onChoose: (methodId: string) => void;
  onCancel: () => void;
  onConfirm: (method: InstallMethod) => void;
}) {
  const installed = tool.status === 'installed';
  const first = tool.methods[0];
  return (
    <>
      <tr className="border-t border-line align-top" data-testid={`tool-${tool.id}`}>
        <th scope="row" className="py-1.5 pr-2 text-left font-medium">
          {tool.name}
          {tool.note && <div className="text-[11px] font-normal text-muted">{tool.note}</div>}
        </th>
        <td className="py-1.5 pr-2 text-muted">{CATEGORY[tool.category]}</td>
        <td className="py-1.5 pr-2">
          {busyInstall ? (
            <Badge tone="info">Installing…</Badge>
          ) : installed ? (
            <Badge tone="ok">Installed</Badge>
          ) : (
            <Badge>Missing</Badge>
          )}
        </td>
        <td className="py-1.5 pr-2 font-mono text-[12px]">
          {tool.version ?? (installed ? 'unknown' : '—')}
        </td>
        <td className="py-1.5 text-right">
          {installed ? null : first ? (
            <Button
              onClick={() => onChoose(first.id)}
              disabled={!device.online || busyInstall}
              title={device.online ? undefined : 'The node is offline'}
              aria-label={`Install ${tool.name}`}
            >
              Install…
            </Button>
          ) : (
            <span className="text-[11px] text-muted">Manual install</span>
          )}
        </td>
      </tr>
      {method && (
        <tr data-testid={`confirm-${tool.id}`}>
          <td colSpan={5} className="pb-2">
            <div className="rounded border border-cobalt/40 bg-obsidian p-3">
              <p className="m-0 mb-1.5">
                This will run on <strong>{device.name}</strong>:
              </p>
              <code className="block rounded border border-line bg-gunmetal px-2 py-1 font-mono text-[12px] break-all whitespace-pre-wrap">
                {method.command}
              </code>
              {tool.methods.length > 1 && (
                <div className="mt-2 flex gap-1.5" role="group" aria-label="Install method">
                  {tool.methods.map((m) => (
                    <Button
                      key={m.id}
                      variant={m.id === method.id ? 'primary' : 'secondary'}
                      onClick={() => onChoose(m.id)}
                    >
                      {m.label}
                    </Button>
                  ))}
                </div>
              )}
              {method.requiresElevation && (
                <p className="mt-2 mb-0 text-muted">
                  Needs administrator rights on that machine. It fails, rather than prompting, if it
                  cannot elevate non-interactively.
                </p>
              )}
              <div className="mt-3 flex gap-2">
                <Button variant="primary" disabled={busy} onClick={() => onConfirm(method)}>
                  Run install
                </Button>
                <Button onClick={onCancel}>Cancel</Button>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
