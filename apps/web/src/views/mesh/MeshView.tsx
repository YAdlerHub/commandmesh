import { MESH_API, type DeviceView } from '@aetheros/shared';
import { useCallback, useMemo, useState } from 'react';
import { Badge, Button, Dot } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { formatRelative } from '../../lib/format.ts';
import { useMesh } from '../../lib/mesh/useMesh.ts';
import { useNow } from '../../lib/useNow.ts';
import type { TabViewProps } from '../registry.ts';
import { DeviceList } from './DeviceList.tsx';
import { HardwarePanel, TelemetryPanel } from './DeviceInfo.tsx';
import { JobsPanel } from './JobsPanel.tsx';
import { PairDialog } from './PairDialog.tsx';
import { RunPanel } from './RunPanel.tsx';
import { ToolsPanel } from './ToolsPanel.tsx';

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-md p-8 text-muted">{children}</div>;
}

/** Mesh & Mobile Control Center. The shell has already proven an owner session; every control calls the real daemon. */
export function MeshView({ tab, onParams }: TabViewProps) {
  return <MeshConsole params={tab.params} onParams={onParams} />;
}

function MeshConsole({
  params,
  onParams,
}: {
  params: Record<string, string>;
  onParams: (params: Record<string, string>) => void;
}) {
  const { state, connection, loadLogs } = useMesh();
  const [pairing, setPairing] = useState(false);
  const [selectedJob, setSelectedJob] = useState<string | null>(null);

  const selectedId = params['node'] ?? null;
  const device = useMemo(
    () => state.devices.find((d) => d.id === selectedId) ?? state.devices[0] ?? null,
    [state.devices, selectedId],
  );
  const select = useCallback(
    (id: string) => {
      setSelectedJob(null);
      onParams({ ...params, node: id });
    },
    [onParams, params],
  );
  const jobs = useMemo(
    () => (device ? state.jobs.filter((j) => j.nodeId === device.id) : []),
    [state.jobs, device],
  );
  const activeJob = selectedJob ?? jobs[0]?.id ?? null;

  return (
    <div className="flex h-full min-h-[32rem] flex-col @2xl:flex-row">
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
            onRevoked={() => onParams({})}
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

      <div className="grid items-start gap-4 @4xl:grid-cols-2">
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
