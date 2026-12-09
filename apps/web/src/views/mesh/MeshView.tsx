import { MESH_API, type DeviceView } from '@aetheros/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Panel } from '../../components/Panel.tsx';
import { Badge, Button, Dot, inputClass } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { formatRelative } from '../../lib/format.ts';
import { useMesh } from '../../lib/mesh/useMesh.ts';
import { useAuth } from '../../lib/useAuth.ts';
import { useNow } from '../../lib/useNow.ts';
import { DeviceList } from './DeviceList.tsx';
import { HardwarePanel, TelemetryPanel } from './DeviceInfo.tsx';
import { JobsPanel } from './JobsPanel.tsx';
import { PairDialog } from './PairDialog.tsx';
import { RunPanel } from './RunPanel.tsx';
import { ToolsPanel } from './ToolsPanel.tsx';

/** Mesh & Mobile Control Center. Gated on an owner session; every control here calls the real daemon. */
export function MeshView() {
  const { state, recheck } = useAuth();
  if (state === 'loading') return <Centered>Checking access…</Centered>;
  if (state === 'unreachable') {
    return (
      <Centered>
        <p className="m-0 mb-3">The daemon did not answer, so access could not be checked.</p>
        <Button onClick={recheck}>Retry</Button>
      </Centered>
    );
  }
  if (state === 'locked') return <Locked />;
  return <MeshConsole />;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-md p-8 text-muted">{children}</div>;
}

function Locked() {
  const [token, setToken] = useState('');
  // A rejected token arrives as ?token=… on the page we were sent back to. Say so, then clean the URL.
  const [rejected] = useState(() => new URLSearchParams(location.search).has('token'));
  useEffect(() => {
    if (rejected) history.replaceState(null, '', location.pathname);
  }, [rejected]);
  return (
    <div className="mx-auto max-w-xl p-6" data-testid="locked">
      <Panel title="Locked">
        <p className="mt-0">
          This browser is not signed in to the daemon, so device controls are hidden. Open the link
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
    </div>
  );
}

function MeshConsole() {
  const { state, connection, loadLogs } = useMesh();
  const [params, setParams] = useSearchParams();
  const [pairing, setPairing] = useState(false);
  const [selectedJob, setSelectedJob] = useState<string | null>(null);

  const selectedId = params.get('node');
  const device = useMemo(
    () => state.devices.find((d) => d.id === selectedId) ?? state.devices[0] ?? null,
    [state.devices, selectedId],
  );
  const select = useCallback(
    (id: string) => {
      setSelectedJob(null);
      setParams({ node: id }, { replace: true });
    },
    [setParams],
  );
  const jobs = useMemo(
    () => (device ? state.jobs.filter((j) => j.nodeId === device.id) : []),
    [state.jobs, device],
  );
  const activeJob = selectedJob ?? jobs[0]?.id ?? null;

  return (
    <div className="flex h-full min-h-[32rem]">
      <DeviceList
        devices={state.devices}
        selectedId={device?.id ?? null}
        onSelect={select}
        onPair={() => setPairing(true)}
      />
      <div className="min-w-0 flex-1 overflow-y-auto">
        {connection === 'reconnecting' && (
          <div
            role="status"
            data-testid="mesh-reconnecting"
            className="border-b border-line bg-obsidian px-4 py-1.5 text-danger"
          >
            Lost the live connection to the daemon. Reconnecting; what you see may be out of date.
          </div>
        )}
        {!state.loaded ? (
          <Centered>Loading devices…</Centered>
        ) : !device ? (
          <EmptyState onPair={() => setPairing(true)} />
        ) : (
          <DeviceDetail
            key={device.id}
            device={device}
            jobs={jobs}
            logs={state.logs}
            activeJob={activeJob}
            onJob={setSelectedJob}
            loadLogs={loadLogs}
            onRevoked={() => setParams({}, { replace: true })}
          />
        )}
      </div>
      {pairing && <PairDialog devices={state.devices} onClose={() => setPairing(false)} />}
    </div>
  );
}

function EmptyState({ onPair }: { onPair: () => void }) {
  return (
    <div className="mx-auto max-w-lg p-8" data-testid="mesh-empty">
      <h2 className="m-0 text-base font-semibold">No devices paired yet</h2>
      <p className="mt-2 text-muted">
        A node is a computer that runs work for you. Install the node agent on it, generate a
        pairing code here, and it will appear with its hardware, installed tools and live load.
      </p>
      <Button variant="primary" onClick={onPair}>
        Pair a device
      </Button>
    </div>
  );
}

function DeviceDetail({
  device,
  jobs,
  logs,
  activeJob,
  onJob,
  loadLogs,
  onRevoked,
}: {
  device: DeviceView;
  jobs: React.ComponentProps<typeof JobsPanel>['jobs'];
  logs: React.ComponentProps<typeof JobsPanel>['logs'];
  activeJob: string | null;
  onJob: (id: string) => void;
  loadLogs: (id: string) => void;
  onRevoked: () => void;
}) {
  const now = useNow(15_000);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const revoke = async (): Promise<void> => {
    setError(null);
    try {
      await api(`${MESH_API.devices}/${encodeURIComponent(device.id)}`, { method: 'DELETE' });
      onRevoked();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="mx-auto grid max-w-5xl gap-4 p-4" data-testid="device-detail">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="m-0 flex items-center gap-2 text-base font-semibold">
            <Dot tone={device.online ? 'ok' : 'muted'} />
            <span className="truncate">{device.name}</span>
            <Badge tone={device.online ? 'ok' : 'neutral'}>
              {device.online ? 'Online' : 'Offline'}
            </Badge>
          </h2>
          <p className="mt-1 mb-0 text-muted">
            {device.info?.hostname ?? 'Hostname unknown'} · paired{' '}
            {formatRelative(device.createdAt, now)}
            {!device.online && ` · last seen ${formatRelative(device.lastSeenAt, now)}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {confirmRevoke ? (
            <>
              <span className="text-muted">
                Disconnect {device.name} and forget it? It must pair again.
              </span>
              <Button variant="danger" onClick={() => void revoke()} data-testid="revoke-confirm">
                Revoke
              </Button>
              <Button onClick={() => setConfirmRevoke(false)}>Keep</Button>
            </>
          ) : (
            <Button variant="danger" onClick={() => setConfirmRevoke(true)} data-testid="revoke">
              Revoke access
            </Button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert" className="m-0 text-danger">
          {error}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <HardwarePanel device={device} />
        <TelemetryPanel device={device} />
      </div>
      <ToolsPanel device={device} jobs={jobs} onJob={onJob} />
      <RunPanel device={device} onJob={onJob} />
      <JobsPanel
        jobs={jobs}
        logs={logs}
        selectedId={activeJob}
        onSelect={onJob}
        loadLogs={loadLogs}
      />
    </div>
  );
}
