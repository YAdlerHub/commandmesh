import { APP_NAME, type DesktopBridge, type DesktopState } from '@aetheros/shared';
import { useState } from 'react';
import { errorMessage } from '../lib/api.ts';
import { useDesktopState } from '../lib/desktop.ts';
import { Panel } from './Panel.tsx';
import { Badge, Button, Dot } from './ui.tsx';

/**
 * Settings that only exist inside the desktop app. In a plain browser there is no desktop shell,
 * so the panel is not rendered at all rather than shown disabled.
 */
export function DesktopPanel() {
  const { bridge, state, error } = useDesktopState();
  if (!bridge) return null;
  return (
    <div className="@3xl:col-span-2" data-testid="desktop-panel">
      <Panel title="Desktop app">
        {state ? (
          <DesktopSettings bridge={bridge} state={state} />
        ) : (
          <p className="m-0 text-muted" role={error ? 'alert' : undefined}>
            {error ?? 'Reading the desktop app state…'}
          </p>
        )}
      </Panel>
    </div>
  );
}

const AGENT_TONE = {
  stopped: 'neutral',
  starting: 'info',
  running: 'ok',
  failed: 'danger',
} as const;
const AGENT_DOT = { stopped: 'muted', starting: 'info', running: 'ok', failed: 'danger' } as const;

function DesktopSettings({ bridge, state }: { bridge: DesktopBridge; state: DesktopState }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A checkbox flips the moment it is clicked; the saved value arrives a moment later, and if saving
  // fails the box goes back to what is really stored.
  const [pending, setPending] = useState<Partial<DesktopState['settings']>>({});
  const { agent, hotkey } = state;
  const settings = { ...state.settings, ...pending };
  const running = agent.state === 'running' || agent.state === 'starting';

  const setSetting = (
    patch: Partial<Pick<DesktopState['settings'], 'autoLaunchAgent' | 'launchAtLogin'>>,
  ): void => {
    setPending(patch);
    void act(() => bridge.updateSettings(patch)).finally(() => setPending({}));
  };

  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4 @3xl:grid-cols-2">
      <section aria-labelledby="desktop-agent-h" className="grid content-start gap-2.5">
        <h3 id="desktop-agent-h" className="m-0 text-[13px] font-semibold">
          Local node agent
        </h3>
        <p className="m-0 text-muted">
          Lets this computer run work dispatched from the Mesh view, inside the folders you allow
          below. It pairs itself with this app and appears as a node named{' '}
          <span className="font-mono text-titanium">{agent.nodeName ?? 'this computer'}</span>.
        </p>
        <div className="flex items-center gap-2" data-testid="agent-status">
          <Dot tone={AGENT_DOT[agent.state]} />
          <Badge tone={AGENT_TONE[agent.state]}>{agent.state}</Badge>
          {agent.detail && <span className="min-w-0 truncate text-muted">{agent.detail}</span>}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant={running ? 'secondary' : 'primary'}
            disabled={busy || agent.state === 'starting'}
            data-testid="agent-toggle"
            onClick={() => void act(() => (running ? bridge.stopAgent() : bridge.startAgent()))}
          >
            {running ? 'Stop agent' : 'Start agent'}
          </Button>
        </div>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 accent-cobalt"
            checked={settings.autoLaunchAgent}
            disabled={busy}
            data-testid="autolaunch-agent"
            onChange={(e) => setSetting({ autoLaunchAgent: e.target.checked })}
          />
          <span>
            Start the agent whenever {APP_NAME} starts
            <span className="block text-muted">
              Off by default: nothing runs code until you say so.
            </span>
          </span>
        </label>
      </section>

      <section aria-labelledby="desktop-folders-h" className="grid content-start gap-2.5">
        <h3 id="desktop-folders-h" className="m-0 text-[13px] font-semibold">
          Allowed folders
        </h3>
        {settings.allowedRoots.length === 0 ? (
          <p className="m-0 text-muted" data-testid="roots-empty">
            None yet, so the agent refuses every job. Add a folder to let it work there.
          </p>
        ) : (
          <ul className="m-0 grid list-none gap-1 p-0" data-testid="roots-list">
            {settings.allowedRoots.map((root) => (
              <li
                key={root}
                className="flex items-center justify-between gap-2 rounded border border-line bg-obsidian px-2 py-1"
              >
                <span className="min-w-0 truncate font-mono text-[12px]" title={root}>
                  {root}
                </span>
                <Button
                  disabled={busy}
                  aria-label={`Remove ${root}`}
                  onClick={() => void act(() => bridge.removeAllowedRoot(root))}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        <div>
          <Button
            disabled={busy}
            data-testid="add-root"
            onClick={() => void act(() => bridge.chooseAllowedRoot())}
          >
            Add folder…
          </Button>
        </div>
      </section>

      <section
        aria-labelledby="desktop-shortcuts-h"
        className="grid content-start gap-2.5 @3xl:col-span-2"
      >
        <h3 id="desktop-shortcuts-h" className="m-0 text-[13px] font-semibold">
          Shortcuts and startup
        </h3>
        <div className="flex flex-wrap items-center gap-2" data-testid="hotkey-status">
          <Badge tone={hotkey.registered ? 'ok' : 'danger'}>{hotkey.label}</Badge>
          <span className="text-muted">
            {hotkey.registered
              ? 'Opens the quick command bar from anywhere.'
              : `Not active: ${hotkey.reason ?? 'unknown reason'}`}
          </span>
        </div>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-0.5 accent-cobalt"
            checked={settings.launchAtLogin}
            disabled={busy || !state.loginItemSupported}
            data-testid="launch-at-login"
            onChange={(e) => setSetting({ launchAtLogin: e.target.checked })}
          />
          <span>
            Start {APP_NAME} when I sign in
            <span className="block text-muted">
              {state.loginItemSupported
                ? 'Starts minimised to the tray.'
                : 'Available in the installed Windows and macOS app, not in this build.'}
            </span>
          </span>
        </label>
      </section>

      {problem && (
        <p role="alert" className="m-0 text-danger @3xl:col-span-2" data-testid="desktop-error">
          {problem}
        </p>
      )}
    </div>
  );
}
