import type { DeviceView } from '@aetheros/shared';
import { KeyValue, Panel } from '../../components/Panel.tsx';
import { Meter } from '../../components/ui.tsx';
import { formatBytes, formatPercent, formatRelative } from '../../lib/format.ts';
import { useNow } from '../../lib/useNow.ts';

export function HardwarePanel({ device }: { device: DeviceView }) {
  const info = device.info;
  if (!info) {
    return (
      <Panel title="Hardware">
        <p className="m-0 text-muted">This node has not reported its hardware yet.</p>
      </Panel>
    );
  }
  const gpus = info.hardware.gpus;
  return (
    <Panel title="Hardware">
      <KeyValue
        rows={[
          ['CPU', `${info.hardware.cpuModel} · ${info.hardware.cpuCores} threads`],
          ['Memory', formatBytes(info.hardware.memoryTotalBytes)],
          [
            'GPU',
            gpus.length === 0
              ? 'None detected'
              : gpus
                  .map((g) => `${g.name}${g.vramBytes ? ` · ${formatBytes(g.vramBytes)}` : ''}`)
                  .join('; '),
          ],
          ['System', `${info.platform} ${info.arch} · ${info.osRelease}`],
          ['Agent', `v${info.agentVersion}`],
        ]}
      />
      <div className="mt-3 border-t border-line pt-3">
        <div className="mb-1 text-muted">Allowed directories</div>
        {info.allowedRoots.length === 0 ? (
          <p className="m-0 text-danger" data-testid="no-roots">
            None. This node refuses every job until you run{' '}
            <code className="font-mono">commandmesh-agent allow &lt;folder&gt;</code> on it.
          </p>
        ) : (
          <ul className="m-0 list-none p-0 font-mono">
            {info.allowedRoots.map((r) => (
              <li key={r} className="truncate" title={r}>
                {r}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}

export function TelemetryPanel({ device }: { device: DeviceView }) {
  const now = useNow(1000);
  const t = device.telemetry;
  const body = (() => {
    if (!device.online) {
      return (
        <p className="m-0 text-muted" data-testid="telemetry-offline">
          Offline, so there is no live data. Last seen {formatRelative(device.lastSeenAt, now)}.
        </p>
      );
    }
    if (!t) return <p className="m-0 text-muted">Waiting for the first sample…</p>;
    const memPercent = (t.memoryUsedBytes / t.memoryTotalBytes) * 100;
    return (
      <div className="flex flex-col gap-3" data-testid="telemetry-live">
        <Meter label="CPU" percent={t.cpuPercent} detail={formatPercent(t.cpuPercent)} />
        <Meter
          label="Memory"
          percent={memPercent}
          detail={`${formatBytes(t.memoryUsedBytes)} / ${formatBytes(t.memoryTotalBytes)}`}
        />
        {t.gpus.map((g) => (
          <Meter
            key={g.name}
            label={`GPU ${g.name}`}
            percent={g.utilizationPercent}
            detail={`${formatPercent(g.utilizationPercent)}${
              g.memoryUsedBytes === null ? '' : ` · ${formatBytes(g.memoryUsedBytes)}`
            }`}
          />
        ))}
        <div className="flex justify-between text-muted">
          <span>
            Load average (1 min):{' '}
            <span className="font-mono text-titanium">
              {t.loadAvg1m === null ? 'n/a on this OS' : t.loadAvg1m.toFixed(2)}
            </span>
          </span>
          <span>updated {formatRelative(t.at, now)}</span>
        </div>
      </div>
    );
  })();
  return <Panel title="Live telemetry">{body}</Panel>;
}
