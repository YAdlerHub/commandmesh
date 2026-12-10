import {
  PROVIDER_LABELS,
  ProviderIdSchema,
  type Price,
  type ProviderId,
  type UsageTotals,
} from '@aetheros/shared';
import { useState } from 'react';
import { Panel } from '../../components/Panel.tsx';
import { Button, inputClass } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { formatTokens, formatUsd } from '../../lib/format.ts';
import { hubApi } from '../../lib/hub/api.ts';

/** Totals over stored replies. Only numbers the providers reported are added up. */
export function UsagePanel({ totals }: { totals: UsageTotals }) {
  return (
    <Panel title="Measured usage">
      {totals.rows.length === 0 ? (
        <p className="m-0 text-muted">
          Nothing measured yet. Usage appears here after a model answers.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left" data-testid="usage-table">
            <thead className="text-muted">
              <tr>
                <th className="pr-3 pb-1 font-normal">Provider · model</th>
                <th className="pr-3 pb-1 text-right font-normal">Replies</th>
                <th className="pr-3 pb-1 text-right font-normal">In</th>
                <th className="pr-3 pb-1 text-right font-normal">Out</th>
                <th className="pr-3 pb-1 text-right font-normal">Cached</th>
                <th className="pb-1 text-right font-normal">Cost</th>
              </tr>
            </thead>
            <tbody>
              {totals.rows.map((r) => (
                <tr key={`${r.providerId}/${r.model}`} className="border-t border-line">
                  <td className="py-1 pr-3">
                    {PROVIDER_LABELS[r.providerId]} · <span className="font-mono">{r.model}</span>
                  </td>
                  <td className="py-1 pr-3 text-right font-mono">
                    {r.replies}
                    {r.measuredReplies < r.replies && (
                      <span
                        className="text-muted"
                        title="Replies the provider reported no usage for"
                      >
                        {' '}
                        ({r.measuredReplies} measured)
                      </span>
                    )}
                  </td>
                  <td className="py-1 pr-3 text-right font-mono">{formatTokens(r.inputTokens)}</td>
                  <td className="py-1 pr-3 text-right font-mono">{formatTokens(r.outputTokens)}</td>
                  <td className="py-1 pr-3 text-right font-mono">
                    {formatTokens(r.cacheReadTokens)}
                  </td>
                  <td className="py-1 text-right font-mono">
                    {formatUsd(r.costUsd)}
                    {r.costedReplies > 0 && r.costedReplies < r.replies && (
                      <span className="text-muted"> ({r.costedReplies} priced)</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

const blank = {
  providerId: 'anthropic' as ProviderId,
  model: '',
  input: '',
  output: '',
  cache: '',
};

/** Prices the owner types in. Without one, a reply’s cost is shown as unknown rather than zero. */
export function PricesPanel({
  prices,
  onChange,
}: {
  prices: readonly Price[];
  onChange: (next: Price[]) => void;
}) {
  const [form, setForm] = useState(blank);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const valid =
    form.model.trim() !== '' &&
    form.input !== '' &&
    form.output !== '' &&
    [form.input, form.output, form.cache].every((v) => v === '' || Number(v) >= 0);

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onChange(
        await hubApi.putPrice({
          providerId: form.providerId,
          model: form.model.trim(),
          inputPerMillion: Number(form.input),
          outputPerMillion: Number(form.output),
          cacheReadPerMillion: form.cache === '' ? null : Number(form.cache),
        }),
      );
      setForm({ ...blank, providerId: form.providerId });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Prices">
      <p className="mt-0 mb-3 text-muted">
        Only OpenRouter reports what a reply cost. For other models, enter the price per million
        tokens from your provider to see a cost; leave it empty and the cost stays unknown.
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void save();
        }}
      >
        <label className="flex flex-col gap-1 text-muted">
          Provider
          <select
            className={`${inputClass} w-36`}
            value={form.providerId}
            onChange={(e) =>
              setForm({ ...form, providerId: ProviderIdSchema.parse(e.target.value) })
            }
          >
            {ProviderIdSchema.options.map((id) => (
              <option key={id} value={id}>
                {PROVIDER_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-muted">
          Model
          <input
            className={`${inputClass} w-44`}
            value={form.model}
            onChange={(e) => setForm({ ...form, model: e.target.value })}
            spellCheck={false}
          />
        </label>
        {(
          [
            ['input', 'Input $/M'],
            ['output', 'Output $/M'],
            ['cache', 'Cached $/M'],
          ] as const
        ).map(([field, label]) => (
          <label key={field} className="flex flex-col gap-1 text-muted">
            {label}
            <input
              className={`${inputClass} w-24`}
              inputMode="decimal"
              type="number"
              min="0"
              step="any"
              value={form[field]}
              onChange={(e) => setForm({ ...form, [field]: e.target.value })}
            />
          </label>
        ))}
        <Button type="submit" variant="primary" disabled={!valid || busy}>
          Save price
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-2 mb-0 text-danger">
          {error}
        </p>
      )}
      {prices.length > 0 && (
        <ul className="mt-3 mb-0 flex list-none flex-col gap-1 p-0" data-testid="price-list">
          {prices.map((p) => (
            <li key={`${p.providerId}/${p.model}`} className="flex items-center gap-2">
              <span>
                {PROVIDER_LABELS[p.providerId]} · <span className="font-mono">{p.model}</span>
              </span>
              <span className="font-mono text-muted">
                in {p.inputPerMillion} · out {p.outputPerMillion}
                {p.cacheReadPerMillion !== null && ` · cached ${p.cacheReadPerMillion}`} per M
              </span>
              <Button
                className="ml-auto"
                variant="danger"
                aria-label={`Delete price for ${p.model}`}
                onClick={() =>
                  void hubApi
                    .deletePrice(p.providerId, p.model)
                    .then(onChange)
                    .catch((e: unknown) => setError(errorMessage(e)))
                }
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
