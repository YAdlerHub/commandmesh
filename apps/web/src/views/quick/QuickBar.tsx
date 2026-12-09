import { JobSchema, MESH_API, type DeviceView } from '@aetheros/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, errorMessage } from '../../lib/api.ts';
import { getDesktopBridge } from '../../lib/desktop.ts';
import { useMesh } from '../../lib/mesh/useMesh.ts';
import { resolveNav } from '../../lib/nav.ts';
import { buildQuickItems, meshPathFor, type QuickItem } from '../../lib/quick.ts';
import { useAuth } from '../../lib/useAuth.ts';
import { useHealth } from '../../lib/useHealth.ts';
import { IMPLEMENTED_VIEWS } from '../registry.ts';

/**
 * The quick command bar: a launcher for the views that exist and for running one command on an
 * online node. It is shown in its own small window by the desktop app's global shortcut, and also
 * works as a plain page at /quick.
 */
export function QuickBar() {
  const { state } = useAuth();
  if (state === 'unlocked') return <QuickBarBody />;
  return (
    <Shell>
      <p className="m-0 p-4 text-muted" data-testid="quick-locked">
        {state === 'loading'
          ? 'Checking access…'
          : state === 'locked'
            ? 'Not signed in. Open the AetherOS app, or sign in from the Mesh view first.'
            : 'The daemon did not answer.'}
      </p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex h-full flex-col overflow-hidden border border-line bg-gunmetal"
      data-testid="quick-bar"
    >
      {children}
    </div>
  );
}

type Outcome = { tone: 'ok' | 'error'; text: string; device?: DeviceView };

function QuickBarBody() {
  const { state: mesh } = useMesh();
  const { state: health } = useHealth();
  const navigate = useNavigate();
  const bridge = getDesktopBridge();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const nav = useMemo(
    () =>
      resolveNav(
        health.status === 'ok' ? health.health.capabilities : undefined,
        IMPLEMENTED_VIEWS,
      ),
    [health],
  );
  const { items, notice } = useMemo(
    () => buildQuickItems(query, { nav, devices: mesh.devices }),
    [query, nav, mesh.devices],
  );
  const current = Math.min(active, Math.max(0, items.length - 1));

  useEffect(() => {
    inputRef.current?.focus();
    // Each time the shortcut brings the window up, start from a clean, focused input.
    return bridge?.quick.onShown(() => {
      setQuery('');
      setActive(0);
      setOutcome(null);
      inputRef.current?.focus();
    });
  }, [bridge]);

  const openPath = (path: string): void => {
    if (bridge) bridge.quick.openInMain(path);
    else void navigate(path);
  };
  const close = (): void => {
    if (bridge) bridge.quick.hide();
    else if (query) setQuery('');
  };

  const choose = async (item: QuickItem | undefined): Promise<void> => {
    if (!item || busy) return;
    if (item.kind === 'open') {
      openPath(item.path);
      return;
    }
    setBusy(true);
    setOutcome(null);
    try {
      const job = await api(MESH_API.jobs, {
        method: 'POST',
        body: {
          nodeId: item.device.id,
          idempotencyKey: crypto.randomUUID(),
          spec: { kind: 'exec', command: item.command, args: item.args, cwd: item.cwd },
        },
        schema: JobSchema,
      });
      setOutcome({
        tone: 'ok',
        text: `Sent to ${item.device.name} (job ${job.id.slice(0, 8)}).`,
        device: item.device,
      });
      setQuery('');
    } catch (e) {
      setOutcome({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(items.length ? (current + 1) % items.length : 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(items.length ? (current - 1 + items.length) % items.length : 0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void choose(items[current]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  return (
    <Shell>
      <div className="border-b border-line p-3">
        <input
          ref={inputRef}
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-activedescendant={items[current] ? `${listId}-${current}` : undefined}
          aria-label="Quick command"
          data-testid="quick-input"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOutcome(null);
          }}
          onKeyDown={onKeyDown}
          placeholder="Open a view, or type > to run a command on a node"
          className="h-9 w-full rounded border border-line bg-obsidian px-3 font-mono text-[13px] text-titanium placeholder:text-muted/70"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {items.length > 0 ? (
          <ul id={listId} role="listbox" aria-label="Actions" className="m-0 list-none p-0">
            {items.map((item, i) => (
              <li
                key={item.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === current}
                data-testid="quick-item"
                onMouseMove={() => setActive(i)}
                onClick={() => void choose(item)}
                className={`flex cursor-pointer items-baseline justify-between gap-4 rounded px-2.5 py-1.5 ${
                  i === current ? 'bg-cobalt-dim text-titanium' : 'text-titanium/90'
                }`}
              >
                <span className="shrink-0 font-medium">{item.label}</span>
                <span className="min-w-0 truncate font-mono text-[12px] text-titanium/70">
                  {item.detail}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          notice && (
            <p className="m-0 px-2.5 py-2 text-muted" data-testid="quick-notice">
              {notice}
            </p>
          )
        )}
      </div>

      <div
        role="status"
        aria-live="polite"
        className="flex min-h-9 items-center justify-between gap-3 border-t border-line px-3 py-1.5"
      >
        {outcome ? (
          <>
            <span
              data-testid="quick-outcome"
              className={outcome.tone === 'ok' ? 'text-ok' : 'text-danger'}
            >
              {busy ? 'Sending…' : outcome.text}
            </span>
            {outcome.device && (
              <button
                type="button"
                className="rounded border border-line px-2 py-0.5 text-[12px] hover:bg-line"
                onClick={() => outcome.device && openPath(meshPathFor(outcome.device))}
              >
                Show in Mesh
              </button>
            )}
          </>
        ) : (
          <span className="text-muted">
            ↑↓ choose · Enter confirm · Esc close · type <code className="font-mono">&gt;</code> to
            run a command on a node
          </span>
        )}
      </div>
    </Shell>
  );
}
