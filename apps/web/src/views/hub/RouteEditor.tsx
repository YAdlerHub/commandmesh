import {
  HUB_LIMITS,
  PROVIDER_LABELS,
  type ModelInfo,
  type ProviderId,
  type ProviderView,
  type RouteStep,
} from '@aetheros/shared';
import { useEffect, useState } from 'react';
import { Button, inputClass } from '../../components/ui.tsx';
import { errorMessage } from '../../lib/api.ts';
import { hubApi } from '../../lib/hub/api.ts';

type Models =
  | { state: 'loading' }
  | { state: 'ready'; models: ModelInfo[] }
  | { state: 'failed'; message: string };

/** Models a provider reports, loaded when a step names a provider that is ready to use. */
function useModels(providerId: ProviderId, usable: boolean): Models {
  const [result, setResult] = useState<{ key: string; models: Models } | null>(null);
  const key = `${providerId}:${usable}`;
  useEffect(() => {
    if (!usable) return;
    const controller = new AbortController();
    hubApi.models(providerId, controller.signal).then(
      ({ models }) => {
        if (!controller.signal.aborted) setResult({ key, models: { state: 'ready', models } });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setResult({ key, models: { state: 'failed', message: errorMessage(error) } });
      },
    );
    return () => controller.abort();
  }, [providerId, usable, key]);
  if (!usable) return { state: 'failed', message: 'This provider has no key yet.' };
  return result?.key === key ? result.models : { state: 'loading' };
}

/**
 * The places a reply may come from, in order. The first is used; the others are tried only if the
 * one before it fails before any text arrives. Once text has started, the reply stays where it is.
 */
export function RouteEditor({
  route,
  providers,
  onChange,
}: {
  route: RouteStep[];
  providers: readonly ProviderView[];
  onChange: (next: RouteStep[]) => void;
}) {
  const update = (index: number, step: RouteStep): void =>
    onChange(route.map((s, i) => (i === index ? step : s)));

  const firstUsable =
    providers.find((p) => p.keyState !== 'none')?.id ?? providers[0]?.id ?? 'ollama';

  return (
    <div data-testid="route-editor">
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {route.map((step, index) => (
          <StepRow
            key={index}
            index={index}
            step={step}
            providers={providers}
            onChange={(next) => update(index, next)}
            onRemove={route.length > 1 ? () => onChange(route.filter((_, i) => i !== index)) : null}
          />
        ))}
      </ol>
      <div className="mt-2 flex items-center gap-3">
        <Button
          disabled={route.length >= HUB_LIMITS.routeSteps}
          onClick={() => onChange([...route, { providerId: firstUsable, model: '' }])}
        >
          Add a fallback
        </Button>
        <span className="text-muted">
          A fallback is used only if the route before it fails before any text appears. Once a reply
          has started, it stays with the provider that started it.
        </span>
      </div>
    </div>
  );
}

function StepRow({
  index,
  step,
  providers,
  onChange,
  onRemove,
}: {
  index: number;
  step: RouteStep;
  providers: readonly ProviderView[];
  onChange: (step: RouteStep) => void;
  onRemove: (() => void) | null;
}) {
  const provider = providers.find((p) => p.id === step.providerId);
  const usable = provider !== undefined && provider.keyState !== 'none';
  const models = useModels(step.providerId, usable);
  const listId = `models-${index}-${step.providerId}`;
  const name = index === 0 ? 'Use' : `Fallback ${index}`;
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="w-20 text-muted">{name}</span>
      <select
        className={`${inputClass} w-44`}
        aria-label={`${name} provider`}
        value={step.providerId}
        onChange={(e) => {
          const next = providers.find((p) => p.id === e.target.value);
          if (next) onChange({ providerId: next.id, model: '' });
        }}
      >
        {providers.map((p) => (
          <option key={p.id} value={p.id}>
            {PROVIDER_LABELS[p.id]}
            {p.keyState === 'none' ? ' (no key)' : ''}
          </option>
        ))}
      </select>
      <input
        className={`${inputClass} w-56`}
        aria-label={`${name} model`}
        list={listId}
        placeholder="Model"
        value={step.model}
        spellCheck={false}
        onChange={(e) => onChange({ ...step, model: e.target.value })}
      />
      <datalist id={listId}>
        {models.state === 'ready' && models.models.map((m) => <option key={m.id} value={m.id} />)}
      </datalist>
      {onRemove && (
        <Button onClick={onRemove} aria-label={`Remove ${name.toLowerCase()}`}>
          Remove
        </Button>
      )}
      <span className="basis-full pl-[5.5rem] text-muted" aria-live="polite">
        {!usable
          ? `${PROVIDER_LABELS[step.providerId]} has no key yet. Add one in the AI & CLI Hub.`
          : models.state === 'loading'
            ? 'Loading models…'
            : models.state === 'failed'
              ? `Could not list models (${models.message}). You can still type a model name.`
              : `${models.models.length} models available.`}
      </span>
    </li>
  );
}
