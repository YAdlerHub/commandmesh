import {
  CreatePairingResponseSchema,
  MESH_API,
  type CreatePairingResponse,
  type DeviceView,
} from '@aetheros/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, inputClass } from '../../components/ui.tsx';
import { api, errorMessage } from '../../lib/api.ts';
import { formatCountdown } from '../../lib/format.ts';
import { useNow } from '../../lib/useNow.ts';
import { QrCode } from './QrCode.tsx';

/** Mounted only while open. Generates a single-use code and shows how to use it. */
export function PairDialog({
  devices,
  onClose,
}: {
  devices: readonly DeviceView[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pairing, setPairing] = useState<CreatePairingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState(() => location.origin);
  const [copied, setCopied] = useState<string | null>(null);
  const [known] = useState(() => new Set(devices.map((d) => d.id)));
  const now = useNow(1000);

  const [busy, setBusy] = useState(true);

  const request = useCallback(
    (baseUrl: string) =>
      api(MESH_API.pairing, {
        method: 'POST',
        body: { baseUrl },
        schema: CreatePairingResponseSchema,
      })
        .then(setPairing)
        .catch((e: unknown) => setError(errorMessage(e)))
        .finally(() => setBusy(false)),
    [],
  );

  const regenerate = (baseUrl: string): void => {
    setBusy(true);
    setError(null);
    void request(baseUrl);
  };

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
    void request(location.origin);
  }, [request]);

  const joined = devices.filter((d) => !known.has(d.id));
  const expired = pairing !== null && Date.parse(pairing.expiresAt) <= now;
  const server = pairing ? (new URL(pairing.pairUrl).searchParams.get('u') ?? address) : address;
  const localOnly = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$)/.test(server);
  const pairCommand = pairing
    ? `commandmesh-agent pair --url ${server} --code ${pairing.code}`
    : '';

  const copy = (key: string, text: string): void => {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(key);
        setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
      },
      () => setError('Copying is blocked by the browser. Select the text and copy it manually.'),
    );
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby="pair-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current?.close(); // backdrop click
      }}
      className="m-auto w-[min(40rem,calc(100vw-2rem))] rounded border border-line bg-gunmetal p-0 text-titanium backdrop:bg-black/60"
    >
      <div className="flex h-10 items-center justify-between border-b border-line px-4">
        <h2 id="pair-title" className="m-0 text-[13px] font-semibold">
          Pair a device
        </h2>
        <Button onClick={() => dialog.current?.close()} aria-label="Close">
          Close
        </Button>
      </div>

      <div className="grid gap-4 p-4 sm:grid-cols-[11rem_1fr]">
        <div className="flex flex-col items-center gap-2">
          {pairing && !expired ? (
            <QrCode value={pairing.pairUrl} label={`QR code for pairing code ${pairing.code}`} />
          ) : (
            <div className="grid size-44 place-items-center rounded-sm border border-line text-center text-muted">
              {busy ? 'Creating code…' : expired ? 'Code expired' : 'No code'}
            </div>
          )}
          <p className="m-0 text-center text-[11px] text-muted">
            For phones: scan with the companion app. The Android app is not built yet.
          </p>
        </div>

        <div className="min-w-0">
          <div className="text-muted">Pairing code (single use)</div>
          <div className="mt-1 flex items-center gap-3">
            <output
              aria-label="Pairing code"
              data-testid="pairing-code"
              className="font-mono text-2xl tracking-[0.2em]"
            >
              {pairing && !expired ? pairing.code : '— — — —'}
            </output>
            {pairing && !expired && (
              <span className="text-muted" data-testid="pairing-countdown">
                expires in {formatCountdown(pairing.expiresAt, now)}
              </span>
            )}
          </div>

          {error && (
            <p role="alert" className="mt-2 text-danger">
              {error}
            </p>
          )}

          <div className="mt-3">
            <label className="text-muted" htmlFor="pair-address">
              Address other devices use to reach this daemon
            </label>
            <div className="mt-1 flex gap-2">
              <input
                id="pair-address"
                className={inputClass}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                spellCheck={false}
              />
              <Button disabled={busy} onClick={() => regenerate(address.trim())}>
                {expired ? 'New code' : 'Apply'}
              </Button>
            </div>
            {localOnly && (
              <p className="mt-1.5 mb-0 text-[12px] text-muted">
                This address only works on this computer. To pair another machine, start the daemon
                with a reachable address (for example your Tailscale IP) and enter it here.
              </p>
            )}
          </div>

          <ol className="mt-4 mb-0 list-decimal space-y-2.5 pl-4">
            <li>
              On the machine to add, run:
              <CommandLine
                text={pairCommand || '…'}
                copied={copied === 'pair'}
                onCopy={() => pairCommand && copy('pair', pairCommand)}
                disabled={!pairCommand || expired}
              />
            </li>
            <li>
              Allow a folder that jobs may run in:
              <CommandLine
                text="commandmesh-agent allow <folder>"
                copied={copied === 'allow'}
                onCopy={() => copy('allow', 'commandmesh-agent allow ')}
              />
            </li>
            <li>
              Start it:
              <CommandLine
                text="commandmesh-agent run"
                copied={copied === 'run'}
                onCopy={() => copy('run', 'commandmesh-agent run')}
              />
            </li>
          </ol>

          <div aria-live="polite" className="mt-4 min-h-5">
            {joined.map((d) => (
              <p key={d.id} className="m-0 text-ok" data-testid="pair-success">
                Paired: {d.name}. You can close this dialog.
              </p>
            ))}
          </div>
        </div>
      </div>
    </dialog>
  );
}

function CommandLine({
  text,
  onCopy,
  copied,
  disabled,
}: {
  text: string;
  onCopy: () => void;
  copied: boolean;
  disabled?: boolean;
}) {
  return (
    <div className="mt-1 flex items-center gap-2">
      <code className="min-w-0 flex-1 rounded border border-line bg-obsidian px-2 py-1 font-mono text-[12px] break-all whitespace-pre-wrap">
        {text}
      </code>
      <Button onClick={onCopy} disabled={disabled} className="shrink-0">
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}
