import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { StateGate } from '../components/StateGate.tsx';
import { EmptyState, ErrorNote, Page, Tag, useNow } from '../components/ui.tsx';
import { Panel } from '../components/Panel.tsx';
import { api, describeError } from '../lib/api.ts';
import type { DeviceInfo, NodeInfo, Pairing } from '../lib/contract.ts';
import {
  formatAgo,
  formatBytes,
  formatCountdown,
  formatUptime,
  parseExpiry,
} from '../lib/format.ts';
import { groupFingerprint, isLoopbackUrl, pairingPayload } from '../lib/pairing.ts';
import { useControl } from '../lib/store.tsx';

export function MeshView() {
  return (
    <StateGate>
      {(state, { offline }) => (
        <Page wide>
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-4">
              <Panel title={`Nodes (${state.nodes.length})`}>
                {state.nodes.length === 0 ? (
                  <EmptyState title="No node has reported inventory yet" testId="nodes-empty">
                    The local node reports hardware and installed tools once it starts. Remote
                    machines appear here after they pair.
                  </EmptyState>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-3 p-0">
                    {state.nodes.map((node) => (
                      <li key={node.id}>
                        <NodeCard node={node} offline={offline} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
            <div className="flex min-w-0 flex-col gap-4">
              <PairingPanel offline={offline} />
              <DevicesPanel devices={state.devices} offline={offline} />
            </div>
          </div>
        </Page>
      )}
    </StateGate>
  );
}

function NodeCard({ node, offline }: { node: NodeInfo; offline: boolean }) {
  const { refresh } = useControl();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const used = Math.max(0, node.ramTotal - node.ramFree);
  const pct = node.ramTotal > 0 ? Math.round((used / node.ramTotal) * 100) : undefined;
  const installed = node.tools.filter((t) => t.installed);
  const missing = node.tools.filter((t) => !t.installed);

  async function scan() {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      await api.createTask({
        title: `Inventory scan: ${node.name}`,
        kind: 'inventory',
        nodeId: node.id,
      });
      setNotice('Scan queued. Follow it in Tasks.');
      await refresh();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article
      data-testid={`node-${node.id}`}
      className="rounded border border-line bg-obsidian p-3"
      aria-label={node.name}
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="m-0 text-[13px] font-semibold">{node.name}</h3>
          <Tag>
            {node.platform} / {node.arch}
          </Tag>
          {node.online === false ? <Tag tone="warn">offline</Tag> : <Tag tone="ok">online</Tag>}
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy || offline || node.online === false}
          onClick={() => void scan()}
          data-testid={`button-scan-${node.id}`}
          title="Queues an inventory task that re-detects CLIs, runtimes and hardware"
        >
          {busy ? 'Queuing…' : 'Re-scan inventory'}
        </button>
      </header>
      <dl className="mt-3 grid grid-cols-[7rem_1fr] gap-y-1">
        <dt className="text-muted">CPU</dt>
        <dd className="m-0 font-mono [overflow-wrap:anywhere]">
          {node.cpu || 'unknown'} · {node.cores} cores
        </dd>
        <dt className="text-muted">Memory</dt>
        <dd className="m-0 font-mono">
          {formatBytes(used)} used of {formatBytes(node.ramTotal)}
          {pct !== undefined ? ` (${pct}%)` : ''}
        </dd>
        <dt className="text-muted">Uptime</dt>
        <dd className="m-0 font-mono">{formatUptime(node.uptimeSeconds)}</dd>
        {node.gpus && node.gpus.length > 0 ? (
          <>
            <dt className="text-muted">GPU</dt>
            <dd className="m-0 font-mono [overflow-wrap:anywhere]">
              {node.gpus.map((g) => g.name).join(', ')}
            </dd>
          </>
        ) : null}
        {node.lastSeenAt ? (
          <>
            <dt className="text-muted">Last seen</dt>
            <dd className="m-0">{formatAgo(node.lastSeenAt)}</dd>
          </>
        ) : null}
      </dl>
      <h4 className="mt-3 mb-1 text-[11px] font-medium uppercase tracking-wider text-muted">
        Tools and runtimes
      </h4>
      {node.tools.length === 0 ? (
        <p className="m-0 text-muted">No tools reported.</p>
      ) : (
        <ul
          className="m-0 grid list-none gap-1 p-0 sm:grid-cols-2"
          data-testid={`tools-${node.id}`}
        >
          {[...installed, ...missing].map((tool) => (
            <li
              key={tool.id}
              className="flex items-center justify-between gap-2 rounded border border-line px-2 py-1"
            >
              <span className={tool.installed ? '' : 'text-muted'}>{tool.name}</span>
              {tool.installed ? (
                <span className="font-mono text-[12px] text-ok [overflow-wrap:anywhere]">
                  {tool.version ?? 'installed'}
                </span>
              ) : (
                <span className="text-[12px] text-muted">not found</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {node.models && node.models.length > 0 ? (
        <p className="mt-2 mb-0 text-muted [overflow-wrap:anywhere]">
          Local models: <span className="font-mono text-titanium">{node.models.join(', ')}</span>
        </p>
      ) : null}
      {notice ? <p className="mt-2 mb-0 text-ok">{notice}</p> : null}
      <div className="mt-2">
        <ErrorNote message={error} />
      </div>
    </article>
  );
}

function PairingPanel({ offline }: { offline: boolean }) {
  const [pairing, setPairing] = useState<Pairing | undefined>();
  const [qr, setQr] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const now = useNow(1_000);
  const expiresAt = parseExpiry(pairing?.expiresAt);
  const expired = expiresAt !== undefined && now >= expiresAt;

  useEffect(() => {
    let cancelled = false;
    if (!pairing) return;
    QRCode.toDataURL(pairingPayload(pairing), {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 240,
      color: { dark: '#0b0f14', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(`Could not render the QR code: ${describeError(e)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [pairing]);

  async function generate() {
    setBusy(true);
    setError(undefined);
    try {
      const next = await api.pairing();
      setQr(undefined);
      setPairing(next);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Pair a device">
      <p className="m-0 text-muted">
        Open the AetherOS app on your phone, choose Pair, and scan this code. Each code works once
        and expires.
      </p>
      <div className="mt-3">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void generate()}
          disabled={busy || offline}
          data-testid="button-generate-pairing"
        >
          {busy ? 'Generating…' : pairing ? 'Generate a new code' : 'Generate pairing code'}
        </button>
      </div>
      <div className="mt-3">
        <ErrorNote message={error} testId="pairing-error" />
      </div>
      {pairing ? (
        <div className="mt-3" data-testid="pairing-result">
          {expired ? (
            <p role="status" className="m-0 text-warn" data-testid="pairing-expired">
              This code has expired. Generate a new one.
            </p>
          ) : (
            <>
              {qr ? (
                <img
                  src={qr}
                  alt="Pairing QR code"
                  width={240}
                  height={240}
                  className="block rounded bg-white"
                  data-testid="pairing-qr"
                />
              ) : (
                <p className="m-0 text-muted">Rendering code…</p>
              )}
              {expiresAt !== undefined ? (
                <p className="mt-2 mb-0 text-muted" data-testid="pairing-countdown">
                  Expires in{' '}
                  <span className="font-mono text-titanium">
                    {formatCountdown(expiresAt - now)}
                  </span>
                </p>
              ) : null}
              {isLoopbackUrl(pairing.url) ? (
                <p className="mt-2 mb-0 rounded border border-warn/50 bg-warn/10 px-2 py-1 text-warn">
                  This address points to this computer only, so a phone cannot reach it. Open the
                  desktop app on your LAN or Tailscale address and generate the code again.
                </p>
              ) : null}
            </>
          )}
          <dl className="mt-3 grid grid-cols-[6rem_1fr] gap-y-1.5">
            <dt className="text-muted">Address</dt>
            <dd className="m-0 font-mono [overflow-wrap:anywhere]" data-testid="pairing-url">
              {pairing.url}
            </dd>
            <dt className="text-muted">Code</dt>
            <dd
              className="m-0 font-mono text-[14px] tracking-wider [overflow-wrap:anywhere]"
              data-testid="pairing-code"
            >
              {pairing.code}
            </dd>
            <dt className="text-muted">Fingerprint</dt>
            <dd
              className="m-0 font-mono text-[11px] [overflow-wrap:anywhere]"
              data-testid="pairing-fingerprint"
            >
              {groupFingerprint(pairing.fingerprint)}
            </dd>
          </dl>
          <p className="mt-2 mb-0 text-muted">
            Compare the fingerprint on your phone before confirming. It identifies this computer's
            certificate.
          </p>
        </div>
      ) : null}
    </Panel>
  );
}

function DevicesPanel({ devices, offline }: { devices: readonly DeviceInfo[]; offline: boolean }) {
  const { refresh } = useControl();
  const now = useNow(15_000);
  const [confirming, setConfirming] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();

  async function revoke(id: string) {
    setBusy(id);
    setError(undefined);
    try {
      await api.revokeDevice(id);
      setConfirming(undefined);
      await refresh();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <Panel title={`Connected devices (${devices.length})`}>
      {devices.length === 0 ? (
        <EmptyState title="No paired devices" testId="devices-empty">
          Generate a pairing code and scan it from a phone or another computer.
        </EmptyState>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="device-list">
          {devices.map((d) => (
            <li
              key={d.id}
              data-testid={`device-${d.id}`}
              className="rounded border border-line bg-obsidian p-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium [overflow-wrap:anywhere]">{d.name}</div>
                  <div className="text-muted">
                    {d.kind ? `${d.kind} · ` : ''}paired {formatAgo(d.createdAt, now)} · last seen{' '}
                    {formatAgo(d.lastSeenAt, now)}
                  </div>
                </div>
                {confirming === d.id ? (
                  <span className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={busy === d.id || offline}
                      onClick={() => void revoke(d.id)}
                      data-testid={`button-confirm-revoke-${d.id}`}
                    >
                      {busy === d.id ? 'Revoking…' : 'Confirm revoke'}
                    </button>
                    <button type="button" className="btn" onClick={() => setConfirming(undefined)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    disabled={offline}
                    onClick={() => setConfirming(d.id)}
                    data-testid={`button-revoke-${d.id}`}
                  >
                    Revoke
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2">
        <ErrorNote message={error} testId="devices-error" />
      </div>
    </Panel>
  );
}
