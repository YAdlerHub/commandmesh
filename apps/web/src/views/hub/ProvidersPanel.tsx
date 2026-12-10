import { PROVIDER_LABELS, type ProviderView } from '@aetheros/shared';
import { useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Badge, Button, inputClass } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { hubApi } from '../../lib/hub/api.ts';

type Check =
  { state: 'checking' } | { state: 'ok'; count: number } | { state: 'failed'; message: string };

/**
 * Providers and their credentials. A key can be saved or removed here but never read back: the
 * daemon's answer has no field for it, so the field is empty again after saving.
 */
export function ProvidersPanel({
  providers,
  onChange,
}: {
  providers: readonly ProviderView[];
  onChange: (next: ProviderView) => void;
}) {
  return (
    <Panel title="Providers">
      <p className="mt-0 mb-3 text-muted">
        Keys are encrypted on this machine and sent only to the provider’s address shown here. They
        are never shown again.
      </p>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {providers.map((p) => (
          <ProviderRow key={p.id} provider={p} onChange={onChange} />
        ))}
      </ul>
    </Panel>
  );
}

function ProviderRow({
  provider,
  onChange,
}: {
  provider: ProviderView;
  onChange: (next: ProviderView) => void;
}) {
  const [key, setKey] = useState('');
  const [url, setUrl] = useState(provider.baseUrl);
  const [editingUrl, setEditingUrl] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<Check | null>(null);

  const run = async (work: () => Promise<ProviderView>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onChange(await work());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const saveKey = (): Promise<void> =>
    run(async () => {
      const next = await hubApi.updateProvider(provider.id, { apiKey: key });
      setKey('');
      setCheck(null);
      return next;
    });

  const saveUrl = (): Promise<void> =>
    run(async () => {
      const next = await hubApi.updateProvider(provider.id, {
        baseUrl: url === provider.defaultBaseUrl ? null : url,
      });
      setEditingUrl(false);
      setCheck(null);
      return next;
    });

  const verify = async (): Promise<void> => {
    setCheck({ state: 'checking' });
    try {
      const { models } = await hubApi.models(provider.id);
      setCheck({ state: 'ok', count: models.length });
    } catch (e) {
      setCheck({ state: 'failed', message: errorMessage(e) });
    }
  };

  const ready = provider.keyState !== 'none';
  const label = PROVIDER_LABELS[provider.id];
  const fieldId = `key-${provider.id}`;

  return (
    <li className="rounded border border-line p-2.5" data-testid={`provider-${provider.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="font-semibold">{label}</strong>
        {provider.keyState === 'saved' && <Badge tone="ok">Key saved</Badge>}
        {provider.keyState === 'none' && <Badge>No key</Badge>}
        {provider.keyState === 'not-needed' && <Badge tone="info">Local, no key</Badge>}
        {provider.vaultProblem && <Badge tone="danger">Vault locked</Badge>}
        <span className="ml-auto flex gap-1.5">
          <Button
            onClick={() => void verify()}
            disabled={!ready || check?.state === 'checking'}
            aria-label={`Check connection, ${label}`}
          >
            {check?.state === 'checking' ? 'Checking…' : 'Check connection'}
          </Button>
          {provider.keyState === 'saved' && (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void run(() => hubApi.clearKey(provider.id))}
              aria-label={`Remove key, ${label}`}
            >
              Remove key
            </Button>
          )}
        </span>
      </div>

      {provider.vaultProblem && <p className="mt-1.5 mb-0 text-danger">{provider.vaultProblem}</p>}

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-muted">
        <span className="shrink-0">Address</span>
        {editingUrl ? (
          <>
            <input
              className={`${inputClass} max-w-[22rem]`}
              aria-label={`${label} address`}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              spellCheck={false}
            />
            <Button onClick={() => void saveUrl()} disabled={busy}>
              Save
            </Button>
            <Button
              onClick={() => {
                setUrl(provider.baseUrl);
                setEditingUrl(false);
              }}
            >
              Cancel
            </Button>
          </>
        ) : (
          <>
            <code
              className="min-w-0 font-mono break-all text-titanium"
              data-testid={`address-${provider.id}`}
            >
              {provider.baseUrl}
            </code>
            <Button
              onClick={() => {
                setUrl(provider.baseUrl);
                setEditingUrl(true);
              }}
              aria-label={`Change ${label} address`}
            >
              Change
            </Button>
          </>
        )}
      </div>

      {provider.needsKey && (
        <form
          className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim().length >= 8) void saveKey();
          }}
        >
          <label htmlFor={fieldId} className="shrink-0 text-muted">
            {provider.keyState === 'saved' ? 'Replace key' : 'API key'}
          </label>
          <input
            id={fieldId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            className={`${inputClass} min-w-[12rem] max-w-[22rem] flex-1`}
            placeholder="Paste a key"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <Button
            type="submit"
            variant="primary"
            className="shrink-0 whitespace-nowrap"
            disabled={busy || key.trim().length < 8}
          >
            Save key
          </Button>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-2 mb-0 text-danger">
          {error}
        </p>
      )}
      {check?.state === 'ok' && (
        <p role="status" className="mt-2 mb-0 text-ok" data-testid={`check-${provider.id}`}>
          Connected: {check.count} model{check.count === 1 ? '' : 's'} available.
        </p>
      )}
      {check?.state === 'failed' && (
        <p role="alert" className="mt-2 mb-0 text-danger" data-testid={`check-${provider.id}`}>
          {check.message}
        </p>
      )}
    </li>
  );
}
