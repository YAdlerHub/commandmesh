import { APP_NAME, APP_VERSION, ARCHIVE_CHOICES, type ArchiveAfterHours } from '@aetheros/shared';
import { DesktopPanel } from '../../components/DesktopPanel.tsx';
import { KeyValue, Panel } from '../../components/Panel.tsx';
import { Button } from '../../components/ui.tsx';
import { formatUptime } from '../../lib/format.ts';
import { useNow } from '../../lib/useNow.ts';
import { SHORTCUTS, displayKeys, shortcutKeys } from '../../shell/keymap.ts';
import { useShell } from '../../shell/ShellContext.tsx';
import { useWorkspace } from '../../shell/WorkspaceProvider.tsx';

const LABEL = (hours: ArchiveAfterHours): string =>
  hours === null
    ? 'Never'
    : hours < 24
      ? `After ${hours} hours`
      : `After ${hours / 24} day${hours === 24 ? '' : 's'}`;

/** Workspace preferences, daemon status, the desktop app options, and the keyboard map. */
export function SettingsView() {
  return (
    <div
      className="mx-auto grid max-w-5xl items-start gap-4 p-5 @3xl:grid-cols-2"
      data-testid="settings"
    >
      <WorkspacePanel />
      <DaemonPanel />
      <DesktopPanel />
      <ShortcutsPanel />
      <Panel title="About">
        <KeyValue
          rows={[
            ['Product', APP_NAME],
            ['Version', APP_VERSION],
          ]}
        />
        <p className="mt-3 mb-0 text-muted">
          {APP_NAME} is a working name; internal identifiers keep their original names for now.
        </p>
      </Panel>
    </div>
  );
}

function WorkspacePanel() {
  const { state, dispatch } = useWorkspace();
  const current = state.settings.archiveAfterHours;
  return (
    <Panel title="Workspace">
      <fieldset className="m-0 border-0 p-0">
        <legend className="mb-1 p-0">Archive Today tabs you have not used</legend>
        <div role="radiogroup" aria-label="Archive after" className="flex flex-col gap-1">
          {ARCHIVE_CHOICES.map((hours) => (
            <label key={String(hours)} className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="archive-after"
                checked={current === hours}
                onChange={() =>
                  void dispatch({ type: 'settings.update', archiveAfterHours: hours })
                }
                data-testid={`archive-after-${hours ?? 'never'}`}
              />
              {LABEL(hours)}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="mt-3 mb-0 text-muted">
        Pinned tabs and Favorites are never archived. Archived tabs stay in the Archive until you
        delete them.
      </p>
    </Panel>
  );
}

function DaemonPanel() {
  const { health, refreshHealth } = useShell();
  const now = useNow(1_000);

  if (health.status === 'loading') {
    return (
      <Panel title="Daemon">
        <p className="m-0 text-muted">Contacting the local daemon…</p>
      </Panel>
    );
  }
  if (health.status === 'error') {
    return (
      <Panel title="Daemon" aside={<Button onClick={refreshHealth}>Retry</Button>}>
        <p role="alert" className="m-0 text-danger">
          Cannot reach the local daemon.
        </p>
        <p className="mt-1 mb-0 text-muted">{health.message}</p>
      </Panel>
    );
  }
  const { health: h, receivedAt } = health;
  const uptime = h.uptimeSeconds + Math.max(0, (now - receivedAt) / 1000);
  return (
    <Panel title="Daemon">
      <KeyValue
        rows={[
          ['Version', h.version],
          ['Platform', `${h.platform} / ${h.arch}`],
          ['Node.js', h.nodeVersion],
          ['Started', new Date(h.startedAt).toLocaleString()],
          ['Uptime', formatUptime(uptime)],
          ['Capabilities', h.capabilities.join(', ') || 'none'],
        ]}
      />
    </Panel>
  );
}

function ShortcutsPanel() {
  return (
    <Panel title="Keyboard">
      <dl
        className="m-0 grid grid-cols-1 gap-y-0.5 @md:grid-cols-[10rem_1fr] @md:gap-y-1.5"
        data-testid="shortcuts"
      >
        {SHORTCUTS.map((s) => (
          <div key={s.id} className="contents">
            <dt className="font-mono text-muted">{displayKeys(shortcutKeys(s))}</dt>
            <dd className="m-0 mb-1.5 @md:mb-0">
              {displayKeys(s.does)}
              {s.reach === 'desktop' && (
                <span
                  className="ml-2 inline-block whitespace-nowrap rounded border border-line px-1.5 py-px text-[11px] text-muted"
                  title="A web browser keeps this key for itself, so only the desktop app receives it."
                >
                  Desktop app only
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
