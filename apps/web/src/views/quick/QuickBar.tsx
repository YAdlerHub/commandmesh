import { APP_NAME, type DeviceView } from '@aetheros/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { PaletteBox } from '../../components/PaletteBox.tsx';
import { errorMessage } from '../../lib/api.ts';
import { getDesktopBridge } from '../../lib/desktop.ts';
import { useMesh } from '../../lib/mesh/useMesh.ts';
import { resolveKinds } from '../../lib/nav.ts';
import { buildQuickItems, type QuickItem } from '../../lib/quick.ts';
import { runOnNode } from '../../lib/runOnNode.ts';
import { openPath } from '../../shell/paths.ts';
import { useAuth } from '../../lib/useAuth.ts';
import { useHealth } from '../../lib/useHealth.ts';
import { IMPLEMENTED_KINDS } from '../registry.ts';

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
            ? `Not signed in. Open the ${APP_NAME} app, or sign in from the Mesh view first.`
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

  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const kinds = useMemo(
    () =>
      resolveKinds(
        health.status === 'ok' ? health.health.capabilities : undefined,
        IMPLEMENTED_KINDS,
      ),
    [health],
  );
  const { items, notice } = useMemo(
    () =>
      buildQuickItems(query, {
        kinds,
        kindsReady: health.status !== 'loading',
        devices: mesh.devices,
      }),
    [query, kinds, health.status, mesh.devices],
  );

  useEffect(() => {
    inputRef.current?.focus();
    // Each time the shortcut brings the window up, start from a clean, focused input.
    return bridge?.quick.onShown(() => {
      setQuery('');
      setShown((n) => n + 1);
      setOutcome(null);
      inputRef.current?.focus();
    });
  }, [bridge]);

  const openInMain = (path: string): void => {
    if (bridge) bridge.quick.openInMain(path);
    else void navigate(path);
  };
  const close = (): void => {
    if (bridge) bridge.quick.hide();
    else if (query) setQuery('');
  };

  const choose = async (item: QuickItem): Promise<void> => {
    if (busy) return;
    if (item.kind === 'open') {
      openInMain(openPath(item.tabKind));
      return;
    }
    if (item.kind !== 'run') return;
    setBusy(true);
    setOutcome(null);
    try {
      const job = await runOnNode(item);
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

  return (
    <Shell>
      <PaletteBox
        testIdPrefix="quick"
        label="Quick command"
        placeholder="Open a view, or type > to run a command on a node"
        query={query}
        onQuery={(q) => {
          setQuery(q);
          setOutcome(null);
        }}
        items={items}
        notice={notice}
        onChoose={(item) => void choose(item)}
        onEscape={close}
        inputRef={inputRef}
        resetSignal={shown}
        footer={
          outcome ? (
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
                  onClick={() =>
                    outcome.device && openInMain(openPath('mesh', { node: outcome.device.id }))
                  }
                >
                  Show in Mesh
                </button>
              )}
            </>
          ) : (
            <span className="text-muted">
              ↑↓ choose · Enter confirm · Esc close · type <code className="font-mono">&gt;</code>{' '}
              to run a command on a node
            </span>
          )
        }
      />
    </Shell>
  );
}
